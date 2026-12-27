// The public metrics at /open: numbers and dates only, over every account. A daily job saves them in D1 per UTC day and
// keeps a snapshot of every time range in KV.
import { env } from 'cloudflare:workers'
import { and, asc, gte, lte, sql } from 'drizzle-orm'
import { AUTO_REPLY_ADDON_CENTS, CALL_PLAN_UNIT_CENTS, WEEK_MS } from '#/lib/billing'
import { RANGES, type RangeId } from '#/lib/open-metrics'
import { siteConfig } from '#/lib/site'
import { db } from '#/server/db/client'
import { openMetricsDay } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'

/** Whole UTC days, both included. */
type Period = { from: string; to: string }
/** A number over a range, and over the period before it. `previous` is null when the saved days don't reach that far. */
type Compared<T = number> = { value: T; previous: number | null }

export type OpenMetricsRange = Period & {
  previous: Period | null
  signups: Compared
  carousels: Compared
  posts: Compared
  autoReplies: Compared
  /** Creators who changed a carousel. */
  activeCreators: Compared
  carouselCreators: number
  postCreators: number
  /** Null when no count was saved the day before the range starts. */
  mcpCalls: Compared<number | null>
  /** As of the last day, against the day before the range starts. */
  payingCustomers: Compared
  mrrCents: Compared
  /** Oldest first. A day alone comes with the days before it, so that there is something to see it against. */
  bars: (Period & { signups: number; carousels: number; activeCreators: number; autoReplies: number })[]
  daysPerBar: number
}

export type OpenMetrics = {
  updatedAt: number
  since: string
  /** A range that needs more days than there are says when it opens. */
  ranges: Record<RangeId, OpenMetricsRange | { opensOn: string }>
}

const KEY = 'open-metrics:v2'
const DAY_MS = 86_400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const addDays = (day: string, n: number) => isoDay(Date.parse(day) + n * DAY_MS)
const LENGTH = { day: 1, week: 7, '30d': 30, '90d': 90 }

/** The days a range covers when `last` is the last complete one, and the ones it's compared with. */
function periodOf(id: RangeId, since: string, last: string): (Period & { previous: Period | null }) | { opensOn: string } {
  if (id === 'all') return { from: since, to: last, previous: null }
  let from: string, previous: Period
  if (id === 'month') {
    // The calendar month so far, against as many days of the month before it. A month that has ended meets a whole one.
    from = `${last.slice(0, 7)}-01`
    const end = addDays(from, -1)
    const start = `${end.slice(0, 7)}-01`
    const sameDay = addDays(start, Number(last.slice(8)) - 1)
    previous = { from: start, to: addDays(last, 1).endsWith('-01') || sameDay > end ? end : sameDay }
    if (from < since) from = since
    if (from > last) return { opensOn: addDays(since, 1) }
  } else {
    from = addDays(last, 1 - LENGTH[id])
    previous = { from: addDays(from, -LENGTH[id]), to: addDays(from, -1) }
    if (from < since) return { opensOn: addDays(since, LENGTH[id]) }
  }
  return { from, to: last, previous: previous.from >= since ? previous : null }
}

/** At most 31 bars: a day each, or a week, or four. They end on the last day, so only the first can be short. */
function barsOf({ from, to }: Period) {
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1
  // shortcut: past 868 days the bars get thin, so add a longer step by 2029.
  const daysPerBar = [1, 7].find((step) => days / step <= 31) ?? 28
  const bars: Period[] = []
  for (let end = to; end >= from; end = addDays(end, -daysPerBar)) {
    const start = addDays(end, 1 - daysPerBar)
    bars.unshift({ from: start < from ? from : start, to: end })
  }
  return { bars, daysPerBar }
}

/** Different creators in each period, which daily counts can't be added up to. One query for them all. */
async function countCreators(periods: Period[]) {
  const rows = await db.values<[from: string, to: string, active: number, designed: number, posted: number]>(sql`
    WITH seen(kind, user_id, day) AS MATERIALIZED (
      SELECT DISTINCT 'active', actor_user_id, date(created_at / 1000, 'unixepoch') FROM carousel_revision
      UNION ALL SELECT DISTINCT 'designed', actor_user_id, date(created_at / 1000, 'unixepoch') FROM carousel_revision WHERE revision = 2
      UNION ALL SELECT DISTINCT 'posted', created_by_user_id, date(updated_at / 1000, 'unixepoch') FROM publish_job WHERE status = 'published'
    )
    SELECT p.value ->> 'from', p.value ->> 'to',
      count(DISTINCT user_id) FILTER (WHERE kind = 'active'),
      count(DISTINCT user_id) FILTER (WHERE kind = 'designed'),
      count(DISTINCT user_id) FILTER (WHERE kind = 'posted')
    FROM json_each(${JSON.stringify(periods)}) p JOIN seen ON day BETWEEN p.value ->> 'from' AND p.value ->> 'to'
    GROUP BY 1, 2
  `)
  const found = new Map(rows.map(([from, to, active, designed, posted]) => [from + to, { active, designed, posted }]))
  return ({ from, to }: Period) => found.get(from + to) ?? { active: 0, designed: 0, posted: 0 }
}

/** Counts the complete UTC days from `since` through yesterday into D1, then reads every range back. */
async function compute(since: string, now: Date): Promise<OpenMetrics> {
  const yesterday = isoDay(now.getTime() - DAY_MS)

  // Every day is recounted, so the first run backfills and a missed run heals. max() keeps what was saved when rows are
  // later pruned or deleted.
  await db.run(sql`
    INSERT INTO open_metrics_day (day, signups, carousels, posts, active_creators, auto_replies)
    WITH RECURSIVE days(day) AS (
      SELECT ${since} WHERE ${since} <= ${yesterday}
      UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < ${yesterday}
    )
    SELECT days.day, coalesce(s.n, 0), coalesce(c.n, 0), coalesce(p.n, 0), coalesce(a.n, 0), coalesce(r.n, 0)
    FROM days
    LEFT JOIN (SELECT date(created_at / 1000, 'unixepoch') AS day, count(*) AS n FROM user GROUP BY 1) s ON s.day = days.day
    -- Revision 1 is the blank board or a copy, so 2 is the first design on it.
    LEFT JOIN (SELECT date(created_at / 1000, 'unixepoch') AS day, count(*) AS n FROM carousel_revision WHERE revision = 2 GROUP BY 1) c ON c.day = days.day
    -- published is final, so updated_at is when it went out.
    LEFT JOIN (SELECT date(updated_at / 1000, 'unixepoch') AS day, count(*) AS n FROM publish_job WHERE status = 'published' GROUP BY 1) p ON p.day = days.day
    LEFT JOIN (SELECT date(created_at / 1000, 'unixepoch') AS day, count(DISTINCT actor_user_id) AS n FROM carousel_revision GROUP BY 1) a ON a.day = days.day
    LEFT JOIN (SELECT date(received_at / 1000, 'unixepoch') AS day, count(*) AS n FROM reply_event WHERE reply_state = 'sent' OR dm_state = 'sent' GROUP BY 1) r ON r.day = days.day
    WHERE true
    ON CONFLICT(day) DO UPDATE SET
      signups = max(signups, excluded.signups),
      carousels = max(carousels, excluded.carousels),
      posts = max(posts, excluded.posts),
      active_creators = max(active_creators, excluded.active_creators),
      auto_replies = max(auto_replies, excluded.auto_replies)
  `)

  // Levels are what is true now, kept on yesterday's row. MCP calls are a running total, because D1 has them by week.
  await db.run(sql`
    UPDATE open_metrics_day SET
      paying_customers = (SELECT count(DISTINCT user_id) FROM agent_call_subscription WHERE status = 'active'),
      mrr_cents = (SELECT coalesce(sum(quantity * ${CALL_PLAN_UNIT_CENTS} + auto_reply_addon * ${AUTO_REPLY_ADDON_CENTS}), 0) FROM agent_call_subscription WHERE status = 'active'),
      mcp_calls = (SELECT coalesce(sum(call_count), 0) FROM agent_call_weekly_usage WHERE week_start_ms > ${Date.parse(since) - WEEK_MS})
    WHERE day = ${yesterday}
  `)

  const rows = await db.select().from(openMetricsDay).where(and(gte(openMetricsDay.day, since), lte(openMetricsDay.day, yesterday))).orderBy(asc(openMetricsDay.day))
  const last = rows.at(-1)?.day ?? addDays(since, -1)
  const within = ({ from, to }: Period) => rows.filter((row) => row.day >= from && row.day <= to)
  const sum = (key: 'signups' | 'carousels' | 'posts' | 'autoReplies', period: Period) => within(period).reduce((total, row) => total + row[key], 0)
  /** At the end of a day. Null when the job didn't run that night. */
  const level = (key: 'payingCustomers' | 'mrrCents' | 'mcpCalls', day: string) => (day < since ? 0 : (rows.find((row) => row.day === day)?.[key] ?? null))
  const calls = ({ from, to }: Period) => {
    const [start, end] = [level('mcpCalls', addDays(from, -1)), level('mcpCalls', to)]
    return start === null || end === null ? null : Math.max(0, end - start)
  }

  const plans = RANGES.map((id) => {
    const period = periodOf(id, since, last)
    if ('opensOn' in period) return [id, period] as const
    const weekAgo = addDays(last, -6)
    return [id, { ...period, ...barsOf(id === 'day' ? { from: weekAgo < since ? since : weekAgo, to: last } : period) }] as const
  })
  const creators = await countCreators(plans.flatMap(([, p]) => ('opensOn' in p ? [] : [p, ...(p.previous ? [p.previous] : []), ...p.bars].map(({ from, to }) => ({ from, to })))))
  // Never below a day that was saved, so that a deleted carousel doesn't lower it.
  const active = (period: Period) => Math.max(creators(period).active, ...within(period).map((row) => row.activeCreators))

  const ranges = plans.map(([id, p]): [RangeId, OpenMetricsRange | { opensOn: string }] => {
    if ('opensOn' in p) return [id, p]
    const { from, to, previous, daysPerBar } = p
    const compare = <T>(count: (period: Period) => T) => ({ value: count(p), previous: previous && count(previous) })
    const total = (key: Parameters<typeof sum>[0]) => compare((period) => sum(key, period))
    const latest = (key: 'payingCustomers' | 'mrrCents') => ({ value: level(key, to) ?? 0, previous: previous && level(key, previous.to) })
    return [
      id,
      {
        from,
        to,
        previous,
        signups: total('signups'),
        carousels: total('carousels'),
        posts: total('posts'),
        autoReplies: total('autoReplies'),
        activeCreators: compare(active),
        carouselCreators: creators(p).designed,
        postCreators: creators(p).posted,
        mcpCalls: compare(calls),
        payingCustomers: latest('payingCustomers'),
        mrrCents: latest('mrrCents'),
        bars: p.bars.map((bar) => ({ ...bar, signups: sum('signups', bar), carousels: sum('carousels', bar), activeCreators: active(bar), autoReplies: sum('autoReplies', bar) })),
        daysPerBar,
      },
    ]
  })
  return { updatedAt: now.getTime(), since, ranges: Object.fromEntries(ranges) as OpenMetrics['ranges'] }
}

const save = (metrics: OpenMetrics) => env.KV.put(KEY, JSON.stringify(metrics))

/** The daily cron job. A failed write fails it. */
export async function refreshOpenMetrics(now = new Date()) {
  const since = siteConfig.openMetricsSince
  if (!since) return
  const metrics = await compute(since, now)
  await save(metrics)
  return metrics
}

/** The last snapshot, from KV alone. Public, so it takes no actor. */
export async function getOpenMetrics(now = new Date()): Promise<{ ok: true; metrics: OpenMetrics } | { ok: false; error: 'disabled' }> {
  const since = siteConfig.openMetricsSince
  if (!since) return { ok: false, error: 'disabled' }
  const saved = await env.KV.get<OpenMetrics>(KEY, 'json')
  // A snapshot from another launch day counted other days.
  if (saved?.since === since) return { ok: true, metrics: saved }
  const metrics = await compute(since, now)
  // KV takes one write per second per key, so first reads that arrive together can be refused.
  await save(metrics).catch((error) => captureServerException(error, 'worker'))
  return { ok: true, metrics }
}
