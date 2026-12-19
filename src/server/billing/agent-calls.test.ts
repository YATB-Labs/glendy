import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { centsToAgentCalls, formatCalls, formatCallsCompact, STARTER_GRANT_CALLS } from '#/lib/billing'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/styles/starters', () => ({
  addStarterStyles: async () => [],
}))

const {
  consumeBrandAgentCall,
  creditBrandAgentCalls,
  ensureStarterGrant,
  getBrandCallBalance,
  getBrandCallsOverview,
  listBrandCallBalances,
} = await import('./agent-calls')
const { createBrand, saveBrand } = await import('#/server/brands')

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  testEnv.AI_WALLET_ENABLED = 'false'
  testEnv.BYOM_ENABLED = 'false'
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Dana', 'dana@example.com', 1),
      ('u2', 'Eli', 'eli@example.com', 1);
  `)
})

describe('external agent calls formatting', () => {
  it('formats full and compact counts and converts cents to calls at 1,000 per dollar', () => {
    expect(centsToAgentCalls(500)).toBe(5_000)
    expect(centsToAgentCalls(1000)).toBe(10_000)
    expect(formatCalls(0)).toBe('0')
    expect(formatCalls(1_000)).toBe('1,000')
    expect(formatCalls(25_400)).toBe('25,400')
    expect(formatCallsCompact(0)).toBe('0')
    expect(formatCallsCompact(999)).toBe('999')
    expect(formatCallsCompact(1_000)).toBe('1k')
    expect(formatCallsCompact(1_250)).toBe('1.3k')
    expect(formatCallsCompact(5_000)).toBe('5k')
  })
})

describe('starter grant once-per-user anti-abuse', () => {
  it('credits 1,000 calls to the first created brand, starts a second brand at 0, and never re-grants after brand deletion', async () => {
    const first = await createBrand({ userId: 'u1' }, { name: 'Studio One' })
    expect(first.ok).toBe(true)
    if (!first.ok) return

    expect(await getBrandCallBalance(first.brandId)).toBe(STARTER_GRANT_CALLS)
    const userRow = sqlite
      .prepare(`SELECT starter_grant_claimed_at, starter_grant_brand_id FROM user WHERE id = 'u1'`)
      .get() as { starter_grant_claimed_at: number | null; starter_grant_brand_id: string | null }
    expect(userRow.starter_grant_claimed_at).toBeTypeOf('number')
    expect(userRow.starter_grant_brand_id).toBe(first.brandId)

    // Second brand by the same user starts at 0.
    const second = await createBrand({ userId: 'u1' }, { name: 'Studio Two' })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(await getBrandCallBalance(second.brandId)).toBe(0)

    // Deleting the first brand preserves the user's claim and ledger history; recreating a brand still starts at 0.
    sqlite.prepare(`DELETE FROM brand WHERE id = ?`).run(first.brandId)
    const afterDelete = sqlite
      .prepare(`SELECT starter_grant_claimed_at, starter_grant_brand_id FROM user WHERE id = 'u1'`)
      .get() as { starter_grant_claimed_at: number | null; starter_grant_brand_id: string | null }
    expect(afterDelete.starter_grant_claimed_at).toBe(userRow.starter_grant_claimed_at)
    expect(afterDelete.starter_grant_brand_id).toBe(first.brandId)

    const third = await createBrand({ userId: 'u1' }, { name: 'Studio One' })
    expect(third.ok).toBe(true)
    if (!third.ok) return
    expect(await getBrandCallBalance(third.brandId)).toBe(0)

    // Exactly one starter_grant row exists for u1 across all brand creations/deletions.
    const grants = sqlite.prepare(`SELECT count(*) AS n FROM agent_call_ledger WHERE kind = 'starter_grant' AND user_id = 'u1'`).get() as { n: number }
    expect(grants.n).toBe(1)
  })

  it('grants once on saveBrand first creation, ignores rename, and deduplicates concurrent ensureStarterGrant calls', async () => {
    expect(await saveBrand({ userId: 'u1' }, { name: 'First Name' })).toEqual({ ok: true })
    expect(await saveBrand({ userId: 'u1' }, { name: 'Renamed' })).toEqual({ ok: true })

    const b1 = (sqlite.prepare(`SELECT id FROM brand WHERE owner_user_id = 'u1'`).get() as { id: string }).id
    expect(await getBrandCallBalance(b1)).toBe(STARTER_GRANT_CALLS)

    // Concurrent calls for u2 with a pre-existing brand credit 1,000 exactly once.
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b2_old', 'u2', 'Old', 1000), ('b2_new', 'u2', 'New', 2000)`)
    const results = await Promise.all([ensureStarterGrant('u2'), ensureStarterGrant('u2'), ensureStarterGrant('u2')])
    expect(results.filter((r) => r.granted)).toHaveLength(1)
    expect(await getBrandCallBalance('b2_old')).toBe(STARTER_GRANT_CALLS)
    expect(await getBrandCallBalance('b2_new')).toBe(0)
  })
})

describe('atomic decrement, ledger immutability, and idempotent credits', () => {
  it('decrements atomically, admits at most one concurrent call at balance 1, and shares balance across users on the brand', async () => {
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Team Brand')`)
    await creditBrandAgentCalls({
      brandId: 'b1',
      userId: 'u1',
      kind: 'adjustment',
      calls: 2,
      idempotencyKey: 'seed:b1:2',
    })
    // Mark u1 claimed so lazy starter grant does not kick in when balance hits 0.
    sqlite.exec(`UPDATE user SET starter_grant_claimed_at = 1, starter_grant_brand_id = 'b1' WHERE id = 'u1'`)

    // Another user (u2) calling on the same brand debits the same brand balance.
    const first = await consumeBrandAgentCall({ userId: 'u2' }, { brandId: 'b1', tool: 'get_carousel' })
    expect(first).toEqual({ ok: true, remaining: 1 })

    // Two concurrent calls at remaining=1 admit exactly one.
    const [a, b] = await Promise.all([
      consumeBrandAgentCall({ userId: 'u1' }, { brandId: 'b1', tool: 'create_frame' }),
      consumeBrandAgentCall({ userId: 'u2' }, { brandId: 'b1', tool: 'update_frame' }),
    ])
    const successes = [a, b].filter((r) => r.ok)
    const failures = [a, b].filter((r) => !r.ok)
    expect(successes).toHaveLength(1)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toEqual({ ok: false, error: 'out_of_calls', brandId: 'b1', remaining: 0 })
    expect(await getBrandCallBalance('b1')).toBe(0)

    const ledgerSum = sqlite.prepare(`SELECT sum(calls) AS total FROM agent_call_ledger WHERE brand_id = 'b1'`).get() as { total: number }
    expect(ledgerSum.total).toBe(0)
  })

  it('enforces append-only triggers, sign invariants, idempotent credits, and deleted-brand credits', async () => {
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio')`)
    const first = await creditBrandAgentCalls({
      brandId: 'b1',
      userId: 'u1',
      kind: 'purchase',
      calls: 5_000,
      idempotencyKey: 'purchase:p1',
      referenceId: 'p1',
    })
    expect(first).toEqual({ ok: true, applied: true, balance: 5_000, brandExists: true })

    // Duplicate idempotencyKey must NOT fire the AFTER INSERT trigger or move the balance.
    const dup = await creditBrandAgentCalls({
      brandId: 'b1',
      userId: 'u1',
      kind: 'purchase',
      calls: 5_000,
      idempotencyKey: 'purchase:p1',
      referenceId: 'p1',
    })
    expect(dup).toEqual({ ok: true, applied: false, balance: 5_000, brandExists: true })

    // UPDATE and DELETE abort via immutable triggers.
    expect(() => sqlite.exec(`UPDATE agent_call_ledger SET calls = 9999 WHERE brand_id = 'b1'`)).toThrow(/agent_call_ledger_immutable/)
    expect(() => sqlite.exec(`DELETE FROM agent_call_ledger WHERE brand_id = 'b1'`)).toThrow(/agent_call_ledger_immutable/)

    // Sign invariants abort invalid rows.
    expect(() =>
      sqlite.exec(`INSERT INTO agent_call_ledger (id, brand_id, kind, calls, idempotency_key) VALUES ('bad1', 'b1', 'starter_grant', 500, 'bad1')`),
    ).toThrow(/agent_call_amount_sign/)
    expect(() =>
      sqlite.exec(`INSERT INTO agent_call_ledger (id, brand_id, kind, calls, idempotency_key) VALUES ('bad2', 'b1', 'purchase', -100, 'bad2')`),
    ).toThrow(/agent_call_amount_sign/)
    expect(() =>
      sqlite.exec(`INSERT INTO agent_call_ledger (id, brand_id, kind, calls, idempotency_key) VALUES ('bad3', 'b1', 'call', 1, 'bad3')`),
    ).toThrow(/agent_call_amount_sign/)

    // Crediting a brand that was already deleted still writes the immutable ledger row without throwing FK errors.
    const gone = await creditBrandAgentCalls({
      brandId: 'deleted_brand',
      userId: 'u1',
      kind: 'purchase',
      calls: 5_000,
      idempotencyKey: 'purchase:deleted',
      referenceId: 'p_del',
    })
    expect(gone).toEqual({ ok: true, applied: true, balance: 0, brandExists: false })
  })

  it('groups daily call usage in getBrandCallsOverview and respects BILLING_ENABLED=false', async () => {
    const first = await createBrand({ userId: 'u1' }, { name: 'Alpha' })
    const second = await createBrand({ userId: 'u1' }, { name: 'Beta' })
    if (!first.ok || !second.ok) throw new Error('brand create failed')

    const day1 = new Date('2026-12-18T12:00:00.000Z')
    await consumeBrandAgentCall({ userId: 'u1' }, { brandId: first.brandId, tool: 'create_carousel', now: day1 })
    await consumeBrandAgentCall({ userId: 'u1' }, { brandId: first.brandId, tool: 'create_frame', now: day1 })

    const overview = await getBrandCallsOverview({ userId: 'u1' }, { brandId: first.brandId })
    expect(overview.ok).toBe(true)
    if (!overview.ok) return
    expect(overview.balance).toBe(998)
    expect(overview.brands).toHaveLength(2)
    expect(overview.brands).toEqual(
      expect.arrayContaining([
        { brandId: first.brandId, brandName: 'Alpha', calls: 998 },
        { brandId: second.brandId, brandName: 'Beta', calls: 0 },
      ]),
    )
    expect(overview.activity.find((a) => a.kind === 'daily_usage')).toMatchObject({ kind: 'daily_usage', day: '2026-12-18', calls: -2 })
    expect(overview.activity.find((a) => a.kind === 'starter_grant')).toMatchObject({ kind: 'starter_grant', calls: 1000 })

    // Self-hosted (BILLING_ENABLED=false) bypasses everything and writes zero rows.
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    expect(await listBrandCallBalances({ userId: 'u1' })).toBeNull()
    expect(await getBrandCallsOverview({ userId: 'u1' })).toEqual({ ok: false, error: 'billing_off' })
    expect(await consumeBrandAgentCall({ userId: 'u1' }, { brandId: second.brandId, tool: 'create_carousel' })).toEqual({
      ok: true,
      remaining: null,
    })
    expect(await getBrandCallBalance(second.brandId)).toBe(0)
  })
})
