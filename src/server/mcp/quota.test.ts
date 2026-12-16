import { beforeEach, describe, expect, it, vi } from 'vitest'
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

const { consumeMcpCall, getMcpUsage, mcpWeekWindow, pruneOldMcpUsage } = await import('./quota')

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Ada', 'ada@example.com', 1),
      ('u2', 'Ben', 'ben@example.com', 1);
  `)
})

describe('mcpWeekWindow', () => {
  it('anchors ISO weeks at Monday 00:00 UTC across mid-week, Sunday end, and year rollover', () => {
    // Wednesday 2026-12-16 -> Monday 2026-12-14 .. Monday 2026-12-21
    const wed = mcpWeekWindow(new Date('2026-12-16T15:30:00.000Z'))
    expect(new Date(wed.startMs).toISOString()).toBe('2026-12-14T00:00:00.000Z')
    expect(wed.resetsAt).toBe('2026-12-21T00:00:00.000Z')

    // Sunday 2026-12-20 23:59:59.999Z stays in the same week
    const sun = mcpWeekWindow(new Date('2026-12-20T23:59:59.999Z'))
    expect(sun.startMs).toBe(wed.startMs)
    expect(sun.resetsAt).toBe('2026-12-21T00:00:00.000Z')

    // Monday 2026-12-21 00:00:00.000Z opens the next week
    const mon = mcpWeekWindow(new Date('2026-12-21T00:00:00.000Z'))
    expect(new Date(mon.startMs).toISOString()).toBe('2026-12-21T00:00:00.000Z')
    expect(mon.resetsAt).toBe('2026-12-28T00:00:00.000Z')

    // Year rollover: Thursday 2027-01-01 -> Monday 2026-12-28 .. Monday 2027-01-04
    const newYear = mcpWeekWindow(new Date('2027-01-01T00:00:00.000Z'))
    expect(new Date(newYear.startMs).toISOString()).toBe('2026-12-28T00:00:00.000Z')
    expect(newYear.resetsAt).toBe('2027-01-04T00:00:00.000Z')
  })
})

describe('consumeMcpCall & getMcpUsage', () => {
  it('admits exactly 100 calls per week, rejects 101+, isolates users, and resets on Monday UTC', async () => {
    const wed = new Date('2026-12-16T12:00:00.000Z')
    const initial = await getMcpUsage({ userId: 'u1' }, wed)
    expect(initial).toEqual({
      unlimited: false,
      used: 0,
      limit: FREE_WEEKLY_MCP_LIMIT,
      resetsAt: '2026-12-21T00:00:00.000Z',
    })

    for (let i = 1; i <= FREE_WEEKLY_MCP_LIMIT; i++) {
      const res = await consumeMcpCall({ userId: 'u1' }, wed)
      expect(res).toEqual({ ok: true, used: i, limit: FREE_WEEKLY_MCP_LIMIT })
    }

    // Calls 101..103 are denied and never increment past 100.
    for (let i = 0; i < 3; i++) {
      const blocked = await consumeMcpCall({ userId: 'u1' }, wed)
      expect(blocked).toEqual({
        ok: false,
        error: 'mcp_quota_exceeded',
        limit: FREE_WEEKLY_MCP_LIMIT,
        used: FREE_WEEKLY_MCP_LIMIT,
        resetsAt: '2026-12-21T00:00:00.000Z',
      })
    }

    const row = sqlite.prepare(`SELECT call_count FROM mcp_weekly_usage WHERE user_id = 'u1'`).get() as { call_count: number }
    expect(row.call_count).toBe(FREE_WEEKLY_MCP_LIMIT)

    // Another user has their own independent 100/week bucket.
    const u2First = await consumeMcpCall({ userId: 'u2' }, wed)
    expect(u2First).toEqual({ ok: true, used: 1, limit: FREE_WEEKLY_MCP_LIMIT })

    // Next Monday 00:00 UTC starts a fresh week for u1.
    const nextMonday = new Date('2026-12-21T00:00:00.000Z')
    const afterReset = await consumeMcpCall({ userId: 'u1' }, nextMonday)
    expect(afterReset).toEqual({ ok: true, used: 1, limit: FREE_WEEKLY_MCP_LIMIT })
  })

  it('admits at most one call when two concurrent requests race at 99/100', async () => {
    const wed = new Date('2026-12-16T12:00:00.000Z')
    const { startMs } = mcpWeekWindow(wed)
    sqlite.prepare(`INSERT INTO mcp_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, 99)`).run(startMs)

    const [a, b] = await Promise.all([consumeMcpCall({ userId: 'u1' }, wed), consumeMcpCall({ userId: 'u1' }, wed)])
    const okCount = [a, b].filter((r) => r.ok).length
    const deniedCount = [a, b].filter((r) => !r.ok).length
    expect(okCount).toBe(1)
    expect(deniedCount).toBe(1)

    const row = sqlite
      .prepare(`SELECT call_count FROM mcp_weekly_usage WHERE user_id = 'u1' AND week_start_ms = ?`)
      .get(startMs) as { call_count: number }
    expect(row.call_count).toBe(100)
  })

  it('bypasses completely and writes zero rows when BILLING_ENABLED is false (self-hosted)', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    const wed = new Date('2026-12-16T12:00:00.000Z')
    expect(await getMcpUsage({ userId: 'u1' }, wed)).toBeNull()

    for (let i = 0; i < 120; i++) {
      const res = await consumeMcpCall({ userId: 'u1' }, wed)
      expect(res).toEqual({ ok: true, used: null, limit: null })
    }

    const count = sqlite.prepare(`SELECT count(*) AS n FROM mcp_weekly_usage`).get() as { n: number }
    expect(count.n).toBe(0)
  })

  it('prunes weekly rows older than 4 weeks while retaining recent rows', async () => {
    const now = new Date('2026-12-16T12:00:00.000Z')
    const currentWeek = mcpWeekWindow(now).startMs
    const weekMs = 7 * 86_400_000
    sqlite
      .prepare(`INSERT INTO mcp_weekly_usage (user_id, week_start_ms, call_count) VALUES ('u1', ?, 10), ('u1', ?, 20), ('u1', ?, 30)`)
      .run(currentWeek - 5 * weekMs, currentWeek - 3 * weekMs, currentWeek)

    await pruneOldMcpUsage(now)
    const remaining = sqlite.prepare(`SELECT week_start_ms FROM mcp_weekly_usage ORDER BY week_start_ms`).all() as { week_start_ms: number }[]
    expect(remaining.map((r) => r.week_start_ms)).toEqual([currentWeek - 3 * weekMs, currentWeek])
  })
})
