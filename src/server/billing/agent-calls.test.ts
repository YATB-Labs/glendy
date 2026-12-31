import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { FREE_WEEKLY_MCP_LIMIT } from '#/lib/billing'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const { admitFreeCall, getBrandCallsOverview, getFreeWeeklyUsage, getMcpCallsStatus, pruneOldFreeCallUsage, reportFreeCallsReset } = await import('./agent-calls')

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
  it('shows the picked brand with the actor’s own free weekly usage', async () => {
    for (let i = 0; i < 7; i++) await admitFreeCall('u1')
    const overview = await getBrandCallsOverview({ userId: 'u1' }, { brandId: 'b2' })
    expect(overview).toMatchObject({
      ok: true,
      selectedBrandId: 'b2',
      selectedBrandName: 'Studio Two',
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

describe('reportFreeCallsReset', () => {
  const testEnv = env as unknown as Record<string, unknown>
  const MONDAY = new Date('2026-12-21T15:00:00.000Z')
  const TUESDAY = new Date('2026-12-22T15:00:00.000Z')
  const LAST_WEEK = Date.parse('2026-12-14T00:00:00.000Z')
  const THIS_WEEK = Date.parse(NEXT_MONDAY)
  const DAY_MS = 86_400_000
  const used = (userId: string, weekStartMs: number, calls: number) =>
    sqlite.prepare('INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES (?, ?, ?)').run(userId, weekStartMs, calls)
  const plan = (brandId: string, status = 'active') =>
    sqlite
      .prepare(
        `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, current_period_start, current_period_end, stripe_synced_at)
         VALUES (?, ?, 'u1', 'cus_1', ?, ?, ?, 0)`,
      )
      .run(`sub_${brandId}`, brandId, status, LAST_WEEK, MONDAY.getTime() + 20 * DAY_MS)
  /** Loops, with everyone subscribed but `contacts`, recording each event it gets as [name, user, brands]. */
  function loops({ status = 200, contacts = {} }: { status?: number; contacts?: Record<string, object[]> } = {}) {
    const events: [string, string, string][] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (init!.method === 'GET') return Response.json(contacts[new URL(String(url)).searchParams.get('userId')!] ?? [{ subscribed: true }])
      const { eventName, userId, eventProperties, ...rest } = JSON.parse(init!.body as string)
      expect(rest).toEqual({})
      events.push([eventName, userId, eventProperties.brandNames])
      return Response.json({}, { status })
    })
    return events
  }

  beforeEach(() => {
    testEnv.LOOPS_API_KEY = 'key'
    sqlite.exec(`INSERT INTO profile (user_id, display_name, use_case, product_updates) VALUES ('u1', 'Dana', 'creator', 1), ('u2', 'Eli', 'creator', 1)`)
  })
  afterEach(() => {
    delete testEnv.LOOPS_API_KEY
    vi.restoreAllMocks()
  })

  it('tells Loops once a week about someone who used calls last week, however often it runs', async () => {
    used('u1', LAST_WEEK, 3)
    const events = loops()
    await Promise.all([reportFreeCallsReset(MONDAY), reportFreeCallsReset(MONDAY)])
    await reportFreeCallsReset(TUESDAY)
    expect(events).toEqual([['free_calls_reset', 'u1', 'Studio One, Studio Two']])
    used('u1', THIS_WEEK, 1)
    await reportFreeCallsReset(new Date(MONDAY.getTime() + 7 * DAY_MS))
    expect(events).toHaveLength(2)
  })

  it('leaves out who used none last week, opted out, or has already spent this week’s', async () => {
    used('u1', LAST_WEEK - 7 * DAY_MS, 3)
    used('u2', LAST_WEEK, 3)
    sqlite.exec(`UPDATE profile SET product_updates = 0 WHERE user_id = 'u2'`)
    const events = loops()
    await reportFreeCallsReset(MONDAY)
    used('u1', LAST_WEEK, 3)
    used('u1', THIS_WEEK, FREE_WEEKLY_MCP_LIMIT)
    await reportFreeCallsReset(MONDAY)
    expect(events).toEqual([])
  })

  it('skips who is not in Loops or unsubscribed there, and tells them once they are', async () => {
    used('u1', LAST_WEEK, 3)
    used('u2', LAST_WEEK, 3)
    const contacts: Record<string, object[]> = { u1: [], u2: [{ subscribed: false }] }
    const events = loops({ contacts })
    await reportFreeCallsReset(MONDAY)
    expect(events).toEqual([])
    contacts.u1 = [{ subscribed: true }]
    await reportFreeCallsReset(TUESDAY)
    expect(events).toEqual([['free_calls_reset', 'u1', 'Studio One, Studio Two']])
  })

  it('leaves out who moved to a plan with every brand, and names only the brand without one', async () => {
    used('u1', LAST_WEEK, 3)
    plan('b1')
    plan('b2')
    const events = loops()
    await reportFreeCallsReset(MONDAY)
    expect(events).toEqual([])
    sqlite.exec(`UPDATE agent_call_subscription SET status = 'past_due' WHERE brand_id = 'b2'`)
    await reportFreeCallsReset(MONDAY)
    expect(events).toEqual([['free_calls_reset', 'u1', 'Studio Two']])
  })

  it('tries everyone when Loops fails, fails the run, and does not send again', async () => {
    used('u1', LAST_WEEK, 3)
    used('u2', LAST_WEEK, 3)
    const events = loops({ status: 500 })
    await expect(reportFreeCallsReset(MONDAY)).rejects.toThrow('Loops event free_calls_reset failed for 2 of 2')
    await reportFreeCallsReset(TUESDAY)
    expect(events).toHaveLength(2)
  })

  it('does nothing without a Loops key or with billing off', async () => {
    used('u1', LAST_WEEK, 3)
    const events = loops()
    testEnv.BILLING_ENABLED = 'false'
    await reportFreeCallsReset(MONDAY)
    testEnv.BILLING_ENABLED = 'true'
    delete testEnv.LOOPS_API_KEY
    await reportFreeCallsReset(MONDAY)
    expect(events).toEqual([])
    expect(sqlite.prepare('SELECT * FROM billing_analytics_event').all()).toEqual([])
  })
})

describe('pruneOldFreeCallUsage', () => {
  it('deletes the claims of the same weeks, and no other billing event', async () => {
    const claim = (day: string) => `loops:free_calls_reset:${Date.parse(day)}:u1`
    const keys = [claim('2026-11-16'), claim('2026-11-23'), 'checkout_completed:cs_1', 'slack:ended:sub_1']
    for (const key of keys) sqlite.prepare('INSERT INTO billing_analytics_event (event_key) VALUES (?)').run(key)
    await pruneOldFreeCallUsage(MONDAY_START)
    expect(sqlite.prepare('SELECT event_key FROM billing_analytics_event ORDER BY event_key').all()).toEqual(keys.slice(1).sort().map((event_key) => ({ event_key })))
  })

  it('deletes weeks older than four weeks and keeps the rest', async () => {
    const weeksAgo = (n: number) => new Date(MONDAY_START.getTime() - n * 7 * 86_400_000)
    for (const n of [0, 4, 5]) await admitFreeCall('u1', weeksAgo(n))
    await pruneOldFreeCallUsage(MONDAY_START)
    expect(rows().map((r) => r.week_start_ms).sort()).toEqual([weeksAgo(4).getTime(), weeksAgo(0).getTime()])
  })
})
