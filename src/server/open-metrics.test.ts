import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']
let dbUsed = 0

vi.mock('#/server/db/client', () => ({
  get db() {
    dbUsed++
    return mockDb
  },
}))
const config = vi.hoisted(() => ({ openMetricsSince: '2027-01-01' as string | null }))
vi.mock('#/lib/site', () => ({ siteConfig: config }))
const captureServerException = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ captureServerException }))

const { getOpenMetrics, refreshOpenMetrics } = await import('./open-metrics')

const testEnv = env as unknown as Record<string, unknown>
const NOW = new Date('2027-01-04T00:00:00Z')
const at = (iso: string) => Date.parse(iso)
const kv = new Map<string, string>()
const put = vi.fn(async (key: string, value: string) => void kv.set(key, value))

const insert = (table: string, row: Record<string, string | number>) =>
  sqlite.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row))

/** A creator with a brand of their own, both named `id`. */
function creator(id: string, email: string, createdAt = '2027-01-01T12:00:00Z') {
  insert('user', { id, name: id, email, created_at: at(createdAt) })
  insert('brand', { id, owner_user_id: id, name: id })
}

// The rows these need in other tables (conversion, account, rule) say nothing the metrics read, so foreign keys go off.
let n = 0
function revision(userId: string, rev: number, createdAt: string, carouselId = `c${++n}`) {
  insert('carousel_revision', { carousel_id: carouselId, revision: rev, batch_id: `b${++n}`, actor_via: 'web', actor_user_id: userId, ops: '[]', inverse: '[]', created_at: at(createdAt) })
}
function job(userId: string, status: string, updatedAt: string) {
  insert('publish_job', { id: `j${++n}`, brand_id: userId, social_account_id: 's', platform: 'tiktok', created_by_user_id: userId, caption: '', settings: '{}', status, updated_at: at(updatedAt) })
}
function reply(brandId: string, receivedAt: string, states: { reply_state: string; dm_state?: string } = { reply_state: 'sent' }) {
  const id = `r${++n}`
  insert('reply_event', { id, brand_id: brandId, connection_id: 'x', rule_id: 'x', comment_id: id, media_id: 'm', commenter_id: id, comment_text: 'hi', received_at: at(receivedAt), ...states })
}
function subscription(userId: string, status: string, quantity = 1, addon = 0) {
  insert('agent_call_subscription', { stripe_subscription_id: `sub${++n}`, brand_id: userId, user_id: userId, stripe_customer_id: 'cus', status, quantity, auto_reply_addon: addon, stripe_synced_at: 0 })
}
const usage = (brandId: string, week: string, calls: number) => insert('agent_call_weekly_usage', { brand_id: brandId, week_start_ms: at(week), call_count: calls })

const metrics = async (now = NOW) => (await refreshOpenMetrics(now))!

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  sqlite.exec('PRAGMA foreign_keys = OFF')
  kv.clear()
  put.mockClear()
  captureServerException.mockClear()
  config.openMetricsSince = '2027-01-01'
  testEnv.KV = { get: async (key: string) => JSON.parse(kv.get(key) ?? 'null'), put }
  testEnv.OPEN_METRICS_EXCLUDE = ' Boss@Other.example, example.com ,, '
})

afterEach(() => {
  delete testEnv.OPEN_METRICS_EXCLUDE
})

describe('refreshOpenMetrics', () => {
  it('leaves out accounts named by address or by exact domain, and no lookalike', async () => {
    creator('domain', 'me@Example.com')
    creator('address', 'boss@other.example')
    creator('lookalike', 'a@notexample.com')
    creator('sub', 'a@sub.example.com')
    creator('neighbour', 'staff@other.example')
    for (const id of ['domain', 'address', 'lookalike']) {
      revision(id, 2, '2027-01-02T10:00:00Z')
      job(id, 'published', '2027-01-02T10:00:00Z')
    }
    expect(await metrics()).toMatchObject({ signups: 3, carousels: 1, carouselCreators: 1, posts: 1, postCreators: 1, weeklyActiveCreators: 1 })
  })

  it('counts a carousel at its first design, a post once published, and a reply that sent either way', async () => {
    creator('u', 'a@real.example')
    creator('own', 'me@example.com')
    revision('u', 1, '2027-01-02T10:00:00Z', 'blank')
    revision('u', 1, '2027-01-02T10:00:00Z', 'designed')
    revision('u', 2, '2027-01-02T11:00:00Z', 'designed')
    revision('u', 3, '2027-01-03T11:00:00Z', 'designed')
    job('u', 'published', '2027-01-02T10:00:00Z')
    job('u', 'published', '2027-01-02T10:00:00Z')
    job('u', 'failed', '2027-01-02T10:00:00Z')
    reply('u', '2027-01-02T10:00:00Z')
    reply('u', '2027-01-02T10:00:00Z', { reply_state: 'failed', dm_state: 'sent' })
    reply('u', '2027-01-02T10:00:00Z', { reply_state: 'failed' })
    reply('own', '2027-01-03T10:00:00Z')

    const result = await metrics()
    expect(result).toMatchObject({ carousels: 1, carouselCreators: 1, posts: 2, postCreators: 1, autoReplies: 3, autoRepliesInternal: 1 })
    expect(result.days).toEqual([
      { day: '2027-01-01', signups: 1, carousels: 0, activeCreators: 0, autoReplies: 0 },
      { day: '2027-01-02', signups: 0, carousels: 1, activeCreators: 1, autoReplies: 2 },
      { day: '2027-01-03', signups: 0, carousels: 0, activeCreators: 1, autoReplies: 1 },
    ])
  })

  it('counts whole UTC days from the launch day through yesterday', async () => {
    creator('before', 'a@real.example', '2026-12-31T23:59:59.999Z')
    creator('first', 'b@real.example', '2027-01-01T00:00:00Z')
    creator('last', 'c@real.example', '2027-01-03T23:59:59.999Z')
    creator('today', 'd@real.example', '2027-01-04T00:00:00Z')
    revision('before', 2, '2026-12-31T23:59:59Z')
    revision('today', 2, '2027-01-04T00:00:00Z')
    const result = await metrics(new Date('2027-01-04T12:00:00Z'))
    expect(result).toMatchObject({ signups: 2, carousels: 0, carouselCreators: 0, weeklyActiveCreators: 0 })
    expect(result.days.map((d) => [d.day, d.signups])).toEqual([['2027-01-01', 1], ['2027-01-02', 0], ['2027-01-03', 1]])
  })

  it('keeps a saved day when its rows are pruned, and picks up a late one', async () => {
    creator('u', 'a@real.example')
    reply('u', '2027-01-02T10:00:00Z')
    reply('u', '2027-01-02T10:00:00Z')
    await metrics()
    sqlite.exec('DELETE FROM reply_event')
    reply('u', '2027-01-03T10:00:00Z')
    expect((await metrics()).autoReplies).toBe(3)
  })

  it('shows the last 30 days and totals every saved one', async () => {
    creator('u', 'a@real.example')
    const result = await metrics(new Date('2027-03-01T00:00:00Z'))
    expect(result.days).toHaveLength(30)
    expect([result.days[0]!.day, result.days.at(-1)!.day]).toEqual(['2027-01-30', '2027-02-28'])
    expect(result.signups).toBe(1)
  })

  it('reads the levels as they stand', async () => {
    creator('a', 'a@real.example')
    creator('b', 'b@real.example')
    creator('own', 'me@example.com')
    subscription('a', 'active', 2, 1)
    subscription('a', 'active')
    subscription('b', 'canceled')
    subscription('own', 'active')
    usage('a', '2026-12-21T00:00:00Z', 1000) // the week before the launch week
    usage('a', '2026-12-28T00:00:00Z', 5) // the week that holds the launch day
    usage('b', '2027-01-04T00:00:00Z', 7)
    usage('own', '2026-12-28T00:00:00Z', 100)
    usage('deleted-brand', '2026-12-28T00:00:00Z', 3)
    revision('a', 3, '2027-01-03T10:00:00Z')
    revision('a', 4, '2027-01-02T10:00:00Z')
    revision('b', 3, '2027-01-01T10:00:00Z')
    expect(await metrics()).toMatchObject({ payingCustomers: 1, mrrCents: 8000, mcpCalls: 15, weeklyActiveCreators: 2 })
    // Seven days: January 4 to 10, so the earlier designs drop out.
    expect((await metrics(new Date('2027-01-11T00:00:00Z'))).weeklyActiveCreators).toBe(0)
  })

  it('has nothing to show before the launch day has ended', async () => {
    config.openMetricsSince = '2027-02-01'
    creator('u', 'a@real.example')
    subscription('u', 'active')
    expect(await metrics()).toMatchObject({ signups: 0, payingCustomers: 0, mrrCents: 0, mcpCalls: 0, days: [] })
  })

  it('fails when the snapshot can’t be written', async () => {
    put.mockRejectedValueOnce(new Error('KV 429'))
    await expect(refreshOpenMetrics(NOW)).rejects.toThrow('KV 429')
  })
})

describe('getOpenMetrics', () => {
  it('computes and saves the first read, then reads KV alone', async () => {
    creator('u', 'a@real.example')
    const first = await getOpenMetrics(NOW)
    expect(first).toMatchObject({ ok: true, metrics: { updatedAt: NOW.getTime(), since: '2027-01-01', signups: 1 } })
    dbUsed = 0
    expect(await getOpenMetrics(new Date('2027-01-09T00:00:00Z'))).toEqual(first)
    expect(dbUsed).toBe(0)
  })

  it('counts again when the launch day has moved', async () => {
    creator('u', 'a@real.example', '2027-01-01T12:00:00Z')
    await getOpenMetrics(NOW)
    config.openMetricsSince = '2027-01-02'
    expect(await getOpenMetrics(NOW)).toMatchObject({ ok: true, metrics: { since: '2027-01-02', signups: 0 } })
  })

  it('still answers when the first write is refused, and reports it', async () => {
    const error = new Error('KV 429')
    put.mockRejectedValueOnce(error)
    creator('u', 'a@real.example')
    expect(await getOpenMetrics(NOW)).toMatchObject({ ok: true, metrics: { signups: 1 } })
    expect(captureServerException).toHaveBeenCalledWith(error, 'worker')
  })

  it('is off without a launch day: no answer, and the job does nothing', async () => {
    config.openMetricsSince = null
    dbUsed = 0
    expect(await getOpenMetrics(NOW)).toEqual({ ok: false, error: 'disabled' })
    await refreshOpenMetrics(NOW)
    expect(dbUsed).toBe(0)
    expect(put).not.toHaveBeenCalled()
  })
})
