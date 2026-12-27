import { beforeEach, describe, expect, it, vi } from 'vitest'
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

import type { RangeId } from '#/lib/open-metrics'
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
/** One range that must be open. */
async function read(id: RangeId, now = NOW) {
  const range = (await metrics(now)).ranges[id]
  if ('opensOn' in range) throw new Error(`${id} opens on ${range.opensOn}`)
  return range
}
const value = (n: number | null) => ({ value: n, previous: null })

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  sqlite.exec('PRAGMA foreign_keys = OFF')
  kv.clear()
  put.mockClear()
  captureServerException.mockClear()
  config.openMetricsSince = '2027-01-01'
  testEnv.KV = { get: async (key: string) => JSON.parse(kv.get(key) ?? 'null'), put }
})

describe('refreshOpenMetrics', () => {
  it('counts every account, whatever its address', async () => {
    for (const [id, email] of [['team', 'me@glendy.example'], ['test', 'verify@example.com'], ['creator', 'a@real.example']] as const) {
      creator(id, email)
      revision(id, 2, '2027-01-02T10:00:00Z')
      job(id, 'published', '2027-01-02T10:00:00Z')
      reply(id, '2027-01-02T10:00:00Z')
      subscription(id, 'active')
      usage(id, '2026-12-28T00:00:00Z', 10)
    }
    expect(await read('all')).toMatchObject({
      signups: value(3),
      carousels: value(3),
      carouselCreators: 3,
      posts: value(3),
      postCreators: 3,
      activeCreators: value(3),
      autoReplies: value(3),
      payingCustomers: value(3),
      mrrCents: value(6000),
      mcpCalls: value(30),
    })
  })

  it('counts a carousel at its first design, a post once published, and a reply that sent either way', async () => {
    creator('u', 'a@real.example')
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

    const all = await read('all')
    expect(all).toMatchObject({ carousels: value(1), carouselCreators: 1, posts: value(2), postCreators: 1, activeCreators: value(1), autoReplies: value(2) })
    expect(all.bars).toEqual([
      { from: '2027-01-01', to: '2027-01-01', signups: 1, carousels: 0, activeCreators: 0, autoReplies: 0 },
      { from: '2027-01-02', to: '2027-01-02', signups: 0, carousels: 1, activeCreators: 1, autoReplies: 2 },
      { from: '2027-01-03', to: '2027-01-03', signups: 0, carousels: 0, activeCreators: 1, autoReplies: 0 },
    ])
  })

  it('counts whole UTC days from the launch day through yesterday', async () => {
    creator('before', 'a@real.example', '2026-12-31T23:59:59.999Z')
    creator('first', 'b@real.example', '2027-01-01T00:00:00Z')
    creator('last', 'c@real.example', '2027-01-03T23:59:59.999Z')
    creator('today', 'd@real.example', '2027-01-04T00:00:00Z')
    revision('before', 2, '2026-12-31T23:59:59Z')
    revision('today', 2, '2027-01-04T00:00:00Z')
    const all = await read('all', new Date('2027-01-04T12:00:00Z'))
    expect(all).toMatchObject({ signups: value(2), carousels: value(0), carouselCreators: 0, activeCreators: value(0) })
    expect(all.bars.map((bar) => [bar.from, bar.signups])).toEqual([['2027-01-01', 1], ['2027-01-02', 0], ['2027-01-03', 1]])
  })

  it('keeps a saved day when its rows are pruned or deleted, and picks up a late one', async () => {
    creator('u', 'a@real.example')
    for (const id of ['u', 'v']) revision(id, 2, '2027-01-02T10:00:00Z')
    reply('u', '2027-01-02T10:00:00Z')
    reply('u', '2027-01-02T10:00:00Z')
    await metrics()
    sqlite.exec('DELETE FROM reply_event; DELETE FROM carousel_revision')
    reply('u', '2027-01-03T10:00:00Z')
    expect(await read('all')).toMatchObject({ autoReplies: value(3), carousels: value(2), activeCreators: value(2) })
  })

  it('raises a day that an older version saved without some accounts', async () => {
    creator('u', 'a@real.example')
    creator('team', 'me@glendy.example')
    insert('open_metrics_day', { day: '2027-01-01', signups: 1 })
    expect((await read('all')).signups).toEqual(value(2))
  })

  it('reads the levels as they stand', async () => {
    creator('a', 'a@real.example')
    subscription('a', 'active', 2, 1)
    subscription('a', 'active')
    subscription('b', 'canceled')
    usage('a', '2026-12-21T00:00:00Z', 1000) // the week before the launch week
    usage('a', '2026-12-28T00:00:00Z', 5) // the week that holds the launch day
    usage('a', '2027-01-04T00:00:00Z', 7)
    usage('deleted-brand', '2026-12-28T00:00:00Z', 3)
    expect(await read('all')).toMatchObject({ payingCustomers: value(1), mrrCents: value(8000), mcpCalls: value(15) })
  })

  it('fails when the snapshot can’t be written', async () => {
    put.mockRejectedValueOnce(new Error('KV 429'))
    await expect(refreshOpenMetrics(NOW)).rejects.toThrow('KV 429')
  })
})

// Two hundred days from January 1, 2027, so the last complete one is July 19. What happens on a day follows from its number.
const FIRST = at('2027-01-01')
const dayAt = (i: number) => new Date(FIRST + i * 86_400_000).toISOString().slice(0, 10)
const HISTORY = Array.from({ length: 200 }, (_, i) => ({
  day: dayAt(i),
  signups: 1 + ((i * 7) % 5),
  // Who designs that day: a few of thirteen people, so most come back within a week.
  designers: Array.from({ length: (i * 5) % 4 }, (_, k) => `p${(i * 3 + k) % 13}`),
  posters: i % 3 === 0 ? [`p${i % 5}`] : [],
  replies: (i * 11) % 6,
  // As of the end of the day.
  customers: Math.floor(i / 20),
  calls: i * i,
}))
type Day = (typeof HISTORY)[number]

function seedHistory(days: Day[]) {
  sqlite.exec('BEGIN')
  for (const { day, signups, designers, posters, replies } of days) {
    for (let k = 0; k < signups; k++) insert('user', { id: `${day}-${k}`, name: 'x', email: `${day}-${k}@real.example`, created_at: at(day) + k })
    for (const who of designers) revision(who, 2, `${day}T12:00:00Z`)
    for (const who of posters) job(who, 'published', `${day}T12:00:00Z`)
    for (let k = 0; k < replies; k++) reply('x', `${day}T12:00:00Z`)
  }
  sqlite.exec('COMMIT')
}
/** The levels each night's run would have left. */
function saveLevels(days: Day[]) {
  for (const { day, customers, calls } of days) insert('open_metrics_day', { day, paying_customers: customers, mrr_cents: customers * 2000, mcp_calls: calls })
}

/** What a range must say, added up from the history by hand. */
function expected(from: string, to: string, before: { from: string; to: string } | null) {
  const days = (p: { from: string; to: string }) => HISTORY.filter((d) => d.day >= p.from && d.day <= p.to)
  const now = days({ from, to })
  const then = before && days(before)
  const compare = (count: (days: Day[]) => number) => ({ value: count(now), previous: then && count(then) })
  const total = (count: (d: Day) => number) => compare((list) => list.reduce((n, d) => n + count(d), 0))
  const different = (pick: (d: Day) => string[]) => (list: Day[]) => new Set(list.flatMap(pick)).size
  const callsBefore = (day: string) => HISTORY[HISTORY.findIndex((d) => d.day === day) - 1]?.calls ?? 0
  return {
    from,
    to,
    previous: before,
    signups: total((d) => d.signups),
    carousels: total((d) => d.designers.length),
    posts: total((d) => d.posters.length),
    autoReplies: total((d) => d.replies),
    activeCreators: compare(different((d) => d.designers)),
    carouselCreators: different((d) => d.designers)(now),
    postCreators: different((d) => d.posters)(now),
    mcpCalls: compare((list) => list.at(-1)!.calls - callsBefore(list[0]!.day)),
    payingCustomers: compare((list) => list.at(-1)!.customers),
    mrrCents: compare((list) => list.at(-1)!.customers * 2000),
  }
}

describe('time ranges over 200 days', () => {
  beforeEach(() => {
    seedHistory(HISTORY)
    saveLevels(HISTORY.slice(0, -1))
    // The last day's levels are what the tables say now.
    for (let i = 0; i < HISTORY.at(-1)!.customers; i++) subscription(`s${i}`, 'active')
    usage('b', '2027-07-12T00:00:00Z', HISTORY.at(-1)!.calls)
  })
  const JULY_20 = new Date('2027-07-20T00:00:00Z')

  it.each([
    ['day', '2027-07-19', '2027-07-19', { from: '2027-07-18', to: '2027-07-18' }, 7, 1],
    ['week', '2027-07-13', '2027-07-19', { from: '2027-07-06', to: '2027-07-12' }, 7, 1],
    ['month', '2027-07-01', '2027-07-19', { from: '2027-06-01', to: '2027-06-19' }, 19, 1],
    ['30d', '2027-06-20', '2027-07-19', { from: '2027-05-21', to: '2027-06-19' }, 30, 1],
    ['90d', '2027-04-21', '2027-07-19', { from: '2027-01-21', to: '2027-04-20' }, 13, 7],
    ['all', '2027-01-01', '2027-07-19', null, 29, 7],
  ] as const)('%s: %s to %s', async (id, from, to, previous, bars, daysPerBar) => {
    const range = await read(id, JULY_20)
    expect(range).toMatchObject({ ...expected(from, to, previous), daysPerBar })
    expect(range.bars).toHaveLength(bars)
    expect(range.bars.at(-1)!.to).toBe(to)
    for (const bar of range.bars) {
      const { signups, carousels, activeCreators, autoReplies } = expected(bar.from, bar.to, null)
      expect(bar).toEqual({ from: bar.from, to: bar.to, signups: signups.value, carousels: carousels.value, activeCreators: activeCreators.value, autoReplies: autoReplies.value })
    }
    // Together the bars are the range, without a gap or a day twice. A day alone shows the week it ends.
    if (id !== 'day') expect(range.bars.reduce((n, bar) => n + bar.signups, 0)).toBe(range.signups.value)
  })

  it.each([
    ['a month that has ended meets the whole month before', '2027-05-01', '2027-04-01', '2027-04-30', '2027-03-01', '2027-03-31'],
    ['a long month so far stops at the end of a short one', '2027-03-31', '2027-03-01', '2027-03-30', '2027-02-01', '2027-02-28'],
    ['the first day of a month meets one day', '2027-06-02', '2027-06-01', '2027-06-01', '2027-05-01', '2027-05-01'],
  ])('%s', async (_, now, from, to, previousFrom, previousTo) => {
    expect(await read('month', new Date(`${now}T00:00:00Z`))).toMatchObject({ from, to, previous: { from: previousFrom, to: previousTo } })
  })

  it('leaves the level comparison out when that night’s run was missed', async () => {
    sqlite.exec("UPDATE open_metrics_day SET paying_customers = NULL, mrr_cents = NULL, mcp_calls = NULL WHERE day = '2027-07-12'")
    const week = await read('week', JULY_20)
    expect(week).toMatchObject({ mcpCalls: { value: null, previous: null }, payingCustomers: { value: 9, previous: null }, mrrCents: { value: 18_000, previous: null } })
    expect(week.signups.previous).toBeGreaterThan(0)
  })
})

describe('time ranges in the first days', () => {
  const after = (days: number) => new Date(`${dayAt(days)}T00:00:00Z`)

  it('opens each range, and then its comparison, on the night there are enough days', async () => {
    seedHistory(HISTORY.slice(0, 181))
    const opened: Record<string, number> = {}
    const compared: Record<string, number> = {}
    for (let days = 0; days <= 181; days++) {
      const { ranges } = await metrics(after(days))
      for (const [id, range] of Object.entries(ranges)) {
        if ('opensOn' in range) {
          // Locked again after it opened would be a bug.
          expect(opened[id]).toBeUndefined()
          expect(range.opensOn).toBe(dayAt({ day: 1, week: 7, month: 1, '30d': 30, '90d': 90 }[id]!))
          continue
        }
        opened[id] ??= days
        if (range.previous) compared[id] ??= days
        else for (const metric of ['signups', 'carousels', 'posts', 'autoReplies', 'activeCreators', 'mcpCalls', 'payingCustomers', 'mrrCents'] as const) expect(range[metric].previous).toBeNull()
      }
    }
    expect(opened).toEqual({ all: 0, day: 1, month: 1, week: 7, '30d': 30, '90d': 90 })
    // The month has one to compare with on February 2, over February 1 and January 1.
    expect(compared).toEqual({ day: 2, week: 14, month: 32, '30d': 60, '90d': 180 })
  }, 30_000)

  it('has a launch at the end of December wait for February to compare months', async () => {
    config.openMetricsSince = '2026-12-22'
    const month = async (now: string) => read('month', new Date(`${now}T00:00:00Z`))
    expect(await month('2026-12-28')).toMatchObject({ from: '2026-12-22', to: '2026-12-27', previous: null })
    expect(await month('2027-01-10')).toMatchObject({ from: '2027-01-01', to: '2027-01-09', previous: null })
    expect(await month('2027-02-10')).toMatchObject({ previous: { from: '2027-01-01', to: '2027-01-09' } })
    expect((await metrics(new Date('2026-12-28T00:00:00Z'))).ranges).toMatchObject({ week: { opensOn: '2026-12-29' }, '30d': { opensOn: '2027-01-21' }, '90d': { opensOn: '2027-03-22' } })
  })

  it('shows zeros, and only for all time, before the launch day has ended', async () => {
    config.openMetricsSince = '2027-02-01'
    creator('u', 'a@real.example')
    subscription('u', 'active')
    const { ranges } = await metrics()
    expect(ranges.all).toMatchObject({ signups: value(0), activeCreators: value(0), payingCustomers: value(0), mrrCents: value(0), mcpCalls: value(0), bars: [] })
    expect(Object.values(ranges).filter((range) => 'opensOn' in range)).toHaveLength(5)
  })
})

describe('getOpenMetrics', () => {
  it('computes and saves the first read, then reads KV alone', async () => {
    creator('u', 'a@real.example')
    const first = await getOpenMetrics(NOW)
    expect(first).toMatchObject({ ok: true, metrics: { updatedAt: NOW.getTime(), since: '2027-01-01', ranges: { all: { signups: value(1) } } } })
    dbUsed = 0
    expect(await getOpenMetrics(new Date('2027-01-09T00:00:00Z'))).toEqual(first)
    expect(dbUsed).toBe(0)
  })

  it('counts again when the launch day has moved', async () => {
    creator('u', 'a@real.example', '2027-01-01T12:00:00Z')
    await getOpenMetrics(NOW)
    config.openMetricsSince = '2027-01-02'
    expect(await getOpenMetrics(NOW)).toMatchObject({ ok: true, metrics: { since: '2027-01-02', ranges: { all: { signups: value(0) } } } })
  })

  it('still answers when the first write is refused, and reports it', async () => {
    const error = new Error('KV 429')
    put.mockRejectedValueOnce(error)
    creator('u', 'a@real.example')
    expect(await getOpenMetrics(NOW)).toMatchObject({ ok: true, metrics: { ranges: { all: { signups: value(1) } } } })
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
