import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const { admitFreeCall, getBrandCallsOverview, getFreeWeeklyUsage, pruneOldFreeCallUsage } = await import('./agent-calls')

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
  testEnv.AI_WALLET_ENABLED = 'false'
  testEnv.BYOM_ENABLED = 'false'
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
  it('admits 100 calls, then refuses the 101st with the reset time', async () => {
    for (let i = 1; i <= 100; i++) expect(await admitFreeCall('u1', SUNDAY_END)).toEqual({ ok: true, used: i })
    expect(await admitFreeCall('u1', SUNDAY_END)).toEqual({ ok: false, used: 100, limit: 100, resetsAt: NEXT_MONDAY })
    expect(rows()).toHaveLength(1)
    expect(rows()[0].call_count).toBe(100)
  })

  it('admits exactly one of several concurrent calls at 99', async () => {
    for (let i = 0; i < 99; i++) await admitFreeCall('u1', SUNDAY_END)
    const results = await Promise.all(Array.from({ length: 5 }, () => admitFreeCall('u1', SUNDAY_END)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(rows()[0].call_count).toBe(100)
  })

  it('starts a new UTC week at zero on Monday 00:00 and keeps users separate', async () => {
    for (let i = 0; i < 100; i++) await admitFreeCall('u1', SUNDAY_END)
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
      free: { used: 7, limit: 100 },
    })
    expect((await getFreeWeeklyUsage({ userId: 'u2' })).used).toBe(0)
  })

  it('refuses a brand the actor does not own and reports billing off', async () => {
    expect(await getBrandCallsOverview({ userId: 'u1' }, { brandId: 'b3' })).toEqual({ ok: false, error: 'not_found' })
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    expect(await getBrandCallsOverview({ userId: 'u1' })).toEqual({ ok: false, error: 'billing_off' })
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
