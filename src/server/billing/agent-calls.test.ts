import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { FREE_WEEKLY_MCP_LIMIT, mcpWeekWindow } from '#/lib/billing'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const { admitFreeCall, getBrandCallsOverview, getFreeWeeklyUsage, getMcpCallsStatus, pruneOldFreeCallUsage } = await import('./agent-calls')

const SUNDAY_END = new Date('2026-12-20T23:59:59.999Z')
const MONDAY_START = new Date('2026-12-21T00:00:00.000Z')
const NEXT_MONDAY = '2026-12-21T00:00:00.000Z'

const rows = () => sqlite.prepare('SELECT user_id, week_start_ms, call_count FROM agent_call_free_weekly_usage').all() as {
  user_id: string
  week_start_ms: number
  call_count: number
}[]

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Dana', 'dana@example.com', 1),
      ('u2', 'Eli', 'eli@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES
      ('b1', 'u1', 'Studio One'),
      ('b2', 'u1', 'Studio Two'),
      ('b3', 'u2', 'Eli Co');
  `)
})

describe('admitFreeCall', () => {
  it('admits calls up to the limit, then refuses the next with the reset time', async () => {
    for (let i = 1; i <= FREE_WEEKLY_MCP_LIMIT; i++) expect(await admitFreeCall('u1', SUNDAY_END)).toEqual({ ok: true, used: i })
    expect(await admitFreeCall('u1', SUNDAY_END)).toEqual({ ok: false, used: FREE_WEEKLY_MCP_LIMIT, limit: FREE_WEEKLY_MCP_LIMIT, resetsAt: NEXT_MONDAY })
    expect(rows()).toHaveLength(1)
    expect(rows()[0].call_count).toBe(FREE_WEEKLY_MCP_LIMIT)
  })

  it('admits exactly one of several concurrent calls one below the limit', async () => {
    for (let i = 0; i < FREE_WEEKLY_MCP_LIMIT - 1; i++) await admitFreeCall('u1', SUNDAY_END)
    const results = await Promise.all(Array.from({ length: 5 }, () => admitFreeCall('u1', SUNDAY_END)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(rows()[0].call_count).toBe(FREE_WEEKLY_MCP_LIMIT)
  })

  it('admits a user whose count this week stopped at the old limit of 100', async () => {
    sqlite.prepare(`INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, 100)`).run(mcpWeekWindow(SUNDAY_END).startMs)
    expect(await admitFreeCall('u1', SUNDAY_END)).toEqual({ ok: true, used: 101 })
  })

  it('starts a new UTC week at zero on Monday 00:00 and keeps users separate', async () => {
    for (let i = 0; i < FREE_WEEKLY_MCP_LIMIT; i++) await admitFreeCall('u1', SUNDAY_END)
    expect((await admitFreeCall('u1', SUNDAY_END)).ok).toBe(false)
    expect(await admitFreeCall('u1', MONDAY_START)).toEqual({ ok: true, used: 1 })
    expect(await admitFreeCall('u2', SUNDAY_END)).toEqual({ ok: true, used: 1 })
  })

  it('writes nothing while billing is off', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    expect((await admitFreeCall('u1')).ok).toBe(true)
    expect(rows()).toHaveLength(0)
  })
})

describe('getBrandCallsOverview', () => {
  it('lists the actor brands with their shared free weekly usage', async () => {
    for (let i = 0; i < 7; i++) await admitFreeCall('u1')
    const overview = await getBrandCallsOverview({ userId: 'u1' }, { brandId: 'b2' })
    expect(overview).toMatchObject({
      ok: true,
      selectedBrandId: 'b2',
      selectedBrandName: 'Studio Two',
      brands: [
        { brandId: 'b1', brandName: 'Studio One' },
        { brandId: 'b2', brandName: 'Studio Two' },
      ],
      free: { used: 7, limit: FREE_WEEKLY_MCP_LIMIT },
    })
    expect((await getFreeWeeklyUsage({ userId: 'u2' })).used).toBe(0)
  })

  it('refuses a brand the actor does not own and reports billing off', async () => {
    expect(await getBrandCallsOverview({ userId: 'u1' }, { brandId: 'b3' })).toEqual({ ok: false, error: 'not_found' })
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    expect(await getBrandCallsOverview({ userId: 'u1' })).toEqual({ ok: false, error: 'billing_off' })
  })
})

describe('getMcpCallsStatus', () => {
  let updatedAt = Date.now() - 60_000
  const subscribe = (id: string, brandId: string, status = 'active', periodStartMs: number | null = Date.now() - 86_400_000) =>
    sqlite
      .prepare(
        `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, current_period_start, current_period_end, stripe_synced_at, updated_at)
         VALUES (?, ?, 'u1', 'cus_dana', ?, ?, ?, ?, ?)`,
      )
      .run(id, brandId, status, periodStartMs, Date.now() + 20 * 86_400_000, Date.now(), ++updatedAt)

  it('says whether none, some, or all of the actor brands are on a monthly plan', async () => {
    for (let i = 0; i < FREE_WEEKLY_MCP_LIMIT; i++) await admitFreeCall('u1')
    expect(await getMcpCallsStatus({ userId: 'u1' })).toMatchObject({ used: FREE_WEEKLY_MCP_LIMIT, limit: FREE_WEEKLY_MCP_LIMIT, planBrands: 'none' })
    subscribe('sub_b1', 'b1')
    subscribe('sub_b2_unpaid', 'b2', 'past_due')
    subscribe('sub_b2_no_period', 'b2', 'active', null)
    expect((await getMcpCallsStatus({ userId: 'u1' })).planBrands).toBe('some')
    subscribe('sub_b2', 'b2')
    expect((await getMcpCallsStatus({ userId: 'u1' })).planBrands).toBe('all')
    expect((await getMcpCallsStatus({ userId: 'u2' })).planBrands).toBe('none')
  })
})

describe('pruneOldFreeCallUsage', () => {
  it('deletes weeks older than four weeks and keeps the rest', async () => {
    const weeksAgo = (n: number) => new Date(MONDAY_START.getTime() - n * 7 * 86_400_000)
    for (const n of [0, 4, 5]) await admitFreeCall('u1', weeksAgo(n))
    await pruneOldFreeCallUsage(MONDAY_START)
    expect(rows().map((r) => r.week_start_ms).sort()).toEqual([weeksAgo(4).getTime(), weeksAgo(0).getTime()])
  })
})
