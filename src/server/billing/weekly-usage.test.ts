import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const { agentCallWeek, recordAgentCall, weeklyAlertsCrossed } = await import('./weekly-usage')

const TOKEN = 'xoxb-weekly-secret-token'
const CHANNEL = 'C0CU8GFTRV4'
const testEnv = env as unknown as Record<string, unknown>
const WEDNESDAY = new Date('2026-12-16T12:00:00Z')
const WEEK_START = Date.UTC(2026, 11, 14)
const SUB = { kind: 'subscription', units: 1 } as const
const PAYG = { kind: 'payg' } as const

const usage = (brandId = 'b1', weekStartMs = WEEK_START) =>
  (sqlite.prepare(`SELECT call_count AS n FROM agent_call_weekly_usage WHERE brand_id = ? AND week_start_ms = ?`).get(brandId, weekStartMs) as
    | { n: number }
    | undefined)?.n ?? 0
const seed = (n: number, brandId = 'b1') =>
  sqlite.prepare(`INSERT INTO agent_call_weekly_usage (brand_id, week_start_ms, call_count) VALUES (?, ?, ?)`).run(brandId, WEEK_START, n)
const alerts = () =>
  sqlite.prepare(`SELECT threshold, kind, sent_at FROM agent_call_weekly_alert ORDER BY threshold`).all() as { threshold: number; kind: string; sent_at: number | null }[]

/** Stands in for chat.postMessage: records each message text and answers with `body`. */
function stubSlack(body: Record<string, unknown> = { ok: true }, status = 200) {
  const posts: string[] = []
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const sent = JSON.parse(String(init?.body))
    expect(String(url)).toBe('https://slack.com/api/chat.postMessage')
    expect(sent.channel).toBe(CHANNEL)
    expect(sent.blocks[0].text.text).toBe(sent.text)
    posts.push(sent.text)
    return new Response(JSON.stringify(body), { status })
  })
  return { posts, spy }
}

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  testEnv.BILLING_ENABLED = 'true'
  testEnv.BYOM_ENABLED = 'false'
  testEnv.SLACK_BOT_TOKEN = TOKEN
  testEnv.SLACK_ALERTS_CHANNEL_ID = CHANNEL
  testEnv.SLACK_API_BASE_URL = ''
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio'), ('b2', 'u1', 'Side Project');
  `)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Monday–Sunday UTC week', () => {
  it.each([
    ['2026-12-14T00:00:00.000Z', '2026-12-14'], // Monday midnight starts the week
    ['2026-12-16T12:00:00.000Z', '2026-12-14'],
    ['2026-12-20T23:59:59.999Z', '2026-12-14'], // Sunday's last millisecond is still the same week
    ['2026-12-21T00:00:00.000Z', '2026-12-21'], // Monday midnight starts the next
    ['2026-12-31T23:30:00.000Z', '2026-12-28'], // across a year boundary
  ])('%s is in the week of %s', (at, monday) => {
    const { startMs, endMs } = agentCallWeek(new Date(at))
    expect(new Date(startMs).toISOString()).toBe(`${monday}T00:00:00.000Z`)
    expect(endMs - startMs).toBe(7 * 86_400_000 - 1)
    expect(new Date(endMs).getUTCDay()).toBe(0)
  })

  it('counts Sunday 23:59:59 and Monday 00:00 into different weeks', async () => {
    await recordAgentCall('b1', PAYG, new Date('2026-12-20T23:59:59.999Z'))
    await recordAgentCall('b1', PAYG, new Date('2026-12-21T00:00:00.000Z'))
    expect(usage('b1', WEEK_START)).toBe(1)
    expect(usage('b1', Date.UTC(2026, 11, 21))).toBe(1)
  })
})

describe('weeklyAlertsCrossed', () => {
  it.each([
    [0, 1, []],
    [99_998, 99_999, []],
    [99_999, 100_000, [[100_000, 'milestone']]],
    [100_000, 100_001, []],
    [999_999, 1_000_000, [[1_000_000, 'milestone']]],
    [1_000_000, 1_000_001, [[1_000_001, 'exceeded_1m']]],
    [1_000_001, 1_000_002, []],
    [1_099_999, 1_100_000, [[1_100_000, 'milestone']]],
    [
      99_999,
      1_000_001,
      [...Array.from({ length: 10 }, (_, i) => [(i + 1) * 100_000, 'milestone']), [1_000_001, 'exceeded_1m']],
    ],
  ])('%i -> %i', (before, after, expected) => {
    expect(weeklyAlertsCrossed(before, after).map((a) => [a.threshold, a.kind])).toEqual(expected)
  })
})

describe('recordAgentCall', () => {
  it('counts each brand separately on both plans', async () => {
    stubSlack()
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    await recordAgentCall('b1', SUB, WEDNESDAY)
    await recordAgentCall('b2', SUB, WEDNESDAY)
    expect(usage('b1')).toBe(2)
    expect(usage('b2')).toBe(1)
  })

  it('sends one 100k milestone alert under concurrent calls, with the brand, week, count, plan and type', async () => {
    const { posts } = stubSlack()
    seed(99_995)
    await Promise.all(Array.from({ length: 10 }, () => recordAgentCall('b1', SUB, WEDNESDAY)))
    expect(usage()).toBe(100_005)
    expect(posts).toHaveLength(1)
    expect(posts[0]).toContain('Reached 100,000 external agent calls this week')
    expect(posts[0]).toContain('Brand: Dana Studio (b1)')
    expect(posts[0]).toContain('Week (UTC): Mon 2026-12-14 – Sun 2026-12-20')
    expect(posts[0]).toContain('Calls this week: 100,000')
    expect(posts[0]).toContain('Plan: subscription (1 × 1M/mo)')
    expect(posts[0]).toContain('Alert: milestone')
    expect(alerts()).toEqual([{ threshold: 100_000, kind: 'milestone', sent_at: expect.any(Number) }])
  })

  it('counts calls admitted by prepaid spillover under a subscription, and tags them in the alert', async () => {
    const { posts } = stubSlack()
    seed(99_999)
    await recordAgentCall('b1', { kind: 'spillover', units: 2 }, WEDNESDAY)
    expect(usage()).toBe(100_000)
    expect(posts).toHaveLength(1)
    expect(posts[0]).toContain('Plan: subscription (2 × 1M/mo), pay-as-you-go spillover')
  })

  it('sends the 1M milestone, then one escalation past 1M, then normal milestones', async () => {
    const { posts } = stubSlack()
    seed(999_999)
    await Promise.all(Array.from({ length: 5 }, () => recordAgentCall('b1', PAYG, WEDNESDAY)))
    expect(posts).toHaveLength(2)
    expect(posts[0]).toContain('Reached 1,000,000')
    expect(posts[1]).toContain('Exceeded 1,000,000 external agent calls this week')
    expect(posts[1]).toContain('Calls this week: 1,000,001')
    expect(posts[1]).toContain('Alert: exceeded_1m (over 1M/week)')
    expect(posts[1]).toContain('Plan: payg')

    sqlite.exec(`UPDATE agent_call_weekly_usage SET call_count = 1099999`)
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    expect(posts).toHaveLength(3)
    expect(posts[2]).toContain('Reached 1,100,000')
    expect(alerts().map((a) => [a.threshold, a.kind])).toEqual([
      [1_000_000, 'milestone'],
      [1_000_001, 'exceeded_1m'],
      [1_100_000, 'milestone'],
    ])
  })

  it('never sends an alert that was already claimed', async () => {
    const { posts } = stubSlack()
    seed(99_999)
    sqlite.prepare(`INSERT INTO agent_call_weekly_alert (brand_id, week_start_ms, threshold, kind) VALUES ('b1', ?, 100000, 'milestone')`).run(WEEK_START)
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    expect(usage()).toBe(100_000)
    expect(posts).toHaveLength(0)
  })

  it.each([
    ['SLACK_BOT_TOKEN', 'SLACK_BOT_TOKEN', undefined],
    ['SLACK_ALERTS_CHANNEL_ID', 'SLACK_ALERTS_CHANNEL_ID', ''],
  ])('is a no-op for alerts while %s is unset', async (_name, key, value) => {
    testEnv[key] = value
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    seed(99_999)
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    expect(usage()).toBe(100_000)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(alerts()).toEqual([])
  })

  it.each([
    ['ok:false', { ok: false, error: 'not_in_channel' }, 200],
    ['an HTTP error', { ok: false, error: 'ratelimited' }, 429],
  ])('swallows a Slack %s, keeps the claim unsent, and never logs the token', async (_name, body, status) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubSlack(body, status)
    seed(99_999)
    await expect(recordAgentCall('b1', PAYG, WEDNESDAY)).resolves.toBeUndefined()
    expect(alerts()).toEqual([{ threshold: 100_000, kind: 'milestone', sent_at: null }])
    expect(JSON.stringify(errors.mock.calls)).toContain(body.error)
    expect(JSON.stringify(errors.mock.calls)).not.toContain(TOKEN)

    // Later calls neither throw nor resend.
    const { posts } = stubSlack()
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    expect(posts).toHaveLength(0)
  })

  it('swallows a database failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    sqlite.exec(`DROP TABLE agent_call_weekly_usage`)
    await expect(recordAgentCall('b1', PAYG, WEDNESDAY)).resolves.toBeUndefined()
  })

  it('writes nothing while billing is off or legacy BYOM mode is on', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    testEnv.BILLING_ENABLED = 'false'
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    testEnv.BILLING_ENABLED = 'true'
    testEnv.BYOM_ENABLED = 'true'
    await recordAgentCall('b1', PAYG, WEDNESDAY)
    expect(usage()).toBe(0)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
