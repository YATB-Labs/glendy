// The public metrics at /open: numbers and dates only. A daily job saves them in D1 per UTC day and keeps a snapshot in KV.
import { env } from 'cloudflare:workers'
import { and, countDistinct, desc, eq, gte, lt, lte, notInArray, sql, type SQL } from 'drizzle-orm'
import { AUTO_REPLY_ADDON_CENTS, CALL_PLAN_UNIT_CENTS, WEEK_MS } from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { db } from '#/server/db/client'
import { carouselRevision, openMetricsDay, publishJob } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'

export type OpenMetrics = {
  updatedAt: number
  since: string
  signups: number
  payingCustomers: number
  mrrCents: number
  mcpCalls: number
  posts: number
  postCreators: number
  carousels: number
  carouselCreators: number
  weeklyActiveCreators: number
  autoReplies: number
  autoRepliesInternal: number
  /** The last 30 complete days, oldest first. */
  days: { day: string; signups: number; carousels: number; activeCreators: number; autoReplies: number }[]
}

const KEY = 'open-metrics:v1'
const DAY_MS = 86_400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** The ids of the accounts OPEN_METRICS_EXCLUDE names, as a subquery. One JSON parameter, since D1 allows only 100. */
function internalIds(): SQL {
  const entries = String(env.OPEN_METRICS_EXCLUDE ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean)
  const list = JSON.stringify(entries)
  return sql`(SELECT user.id FROM user, json_each(${list}) AS excluded_entry WHERE lower(user.email) = excluded_entry.value OR substr(lower(user.email), instr(user.email, '@') + 1) = excluded_entry.value)`
}

/** Counts the complete UTC days from `since` through yesterday into D1, then reads the numbers back. */
async function compute(since: string, now: Date): Promise<OpenMetrics> {
  const sinceMs = Date.parse(since)
  const todayMs = Date.parse(isoDay(now.getTime()))
  const yesterday = isoDay(todayMs - DAY_MS)
  const weekStartMs = Math.max(sinceMs, todayMs - 7 * DAY_MS)
  const internal = internalIds()

  // Every day is recounted, so the first run backfills and a missed run heals. max() keeps what was saved when rows are
  // later pruned or deleted.
  await db.run(sql`
    INSERT INTO open_metrics_day (day, signups, carousels, posts, active_creators, auto_replies, auto_replies_internal)
    WITH RECURSIVE days(day) AS (
      SELECT ${since} WHERE ${since} <= ${yesterday}
      UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < ${yesterday}
    )
    SELECT days.day, coalesce(s.n, 0), coalesce(c.n, 0), coalesce(p.n, 0), coalesce(a.n, 0), coalesce(r.n, 0), coalesce(r.internal, 0)
    FROM days
    LEFT JOIN (SELECT date(created_at / 1000, 'unixepoch') AS day, count(*) AS n FROM user WHERE id NOT IN ${internal} GROUP BY 1) s ON s.day = days.day
    -- Revision 1 is the blank board or a copy, so 2 is the first design on it.
    LEFT JOIN (SELECT date(created_at / 1000, 'unixepoch') AS day, count(*) AS n FROM carousel_revision WHERE revision = 2 AND actor_user_id NOT IN ${internal} GROUP BY 1) c ON c.day = days.day
    -- published is final, so updated_at is when it went out.
    LEFT JOIN (SELECT date(updated_at / 1000, 'unixepoch') AS day, count(*) AS n FROM publish_job WHERE status = 'published' AND created_by_user_id NOT IN ${internal} GROUP BY 1) p ON p.day = days.day
    LEFT JOIN (SELECT date(created_at / 1000, 'unixepoch') AS day, count(DISTINCT actor_user_id) AS n FROM carousel_revision WHERE actor_user_id NOT IN ${internal} GROUP BY 1) a ON a.day = days.day
    LEFT JOIN (
      SELECT date(e.received_at / 1000, 'unixepoch') AS day, count(*) AS n, count(*) FILTER (WHERE b.owner_user_id IN ${internal}) AS internal
      FROM reply_event e JOIN brand b ON b.id = e.brand_id WHERE e.reply_state = 'sent' OR e.dm_state = 'sent' GROUP BY 1
    ) r ON r.day = days.day
    WHERE true
    ON CONFLICT(day) DO UPDATE SET
      signups = max(signups, excluded.signups),
      carousels = max(carousels, excluded.carousels),
      posts = max(posts, excluded.posts),
      active_creators = max(active_creators, excluded.active_creators),
      auto_replies = max(auto_replies, excluded.auto_replies),
      auto_replies_internal = max(auto_replies_internal, excluded.auto_replies_internal)
  `)

  // Levels are what is true now, kept on yesterday's row. A deleted brand has no owner, and its calls still count.
  await db.run(sql`
    UPDATE open_metrics_day SET
      paying_customers = (SELECT count(DISTINCT user_id) FROM agent_call_subscription WHERE status = 'active' AND user_id NOT IN ${internal}),
      mrr_cents = (SELECT coalesce(sum(quantity * ${CALL_PLAN_UNIT_CENTS} + auto_reply_addon * ${AUTO_REPLY_ADDON_CENTS}), 0) FROM agent_call_subscription WHERE status = 'active' AND user_id NOT IN ${internal}),
      mcp_calls = (SELECT coalesce(sum(u.call_count), 0) FROM agent_call_weekly_usage u LEFT JOIN brand b ON b.id = u.brand_id WHERE u.week_start_ms > ${sinceMs - WEEK_MS} AND (b.owner_user_id IS NULL OR b.owner_user_id NOT IN ${internal})),
      weekly_active_creators = (SELECT count(DISTINCT actor_user_id) FROM carousel_revision WHERE created_at >= ${weekStartMs} AND created_at < ${todayMs} AND actor_user_id NOT IN ${internal})
    WHERE day = ${yesterday}
  `)

  const rows = await db.select().from(openMetricsDay).where(and(gte(openMetricsDay.day, since), lte(openMetricsDay.day, yesterday))).orderBy(desc(openMetricsDay.day))
  const total = (column: 'signups' | 'carousels' | 'posts' | 'autoReplies' | 'autoRepliesInternal') => rows.reduce((sum, row) => sum + row[column], 0)
  const latest = rows[0]?.day === yesterday ? rows[0] : undefined
  const [posted] = await db
    .select({ n: countDistinct(publishJob.createdByUserId) })
    .from(publishJob)
    .where(and(eq(publishJob.status, 'published'), gte(publishJob.updatedAt, new Date(sinceMs)), lt(publishJob.updatedAt, new Date(todayMs)), notInArray(publishJob.createdByUserId, internal)))
  const [designed] = await db
    .select({ n: countDistinct(carouselRevision.actorUserId) })
    .from(carouselRevision)
    .where(and(eq(carouselRevision.revision, 2), gte(carouselRevision.createdAt, new Date(sinceMs)), lt(carouselRevision.createdAt, new Date(todayMs)), notInArray(carouselRevision.actorUserId, internal)))

  return {
    updatedAt: now.getTime(),
    since,
    signups: total('signups'),
    payingCustomers: latest?.payingCustomers ?? 0,
    mrrCents: latest?.mrrCents ?? 0,
    mcpCalls: latest?.mcpCalls ?? 0,
    posts: total('posts'),
    postCreators: posted!.n,
    carousels: total('carousels'),
    carouselCreators: designed!.n,
    weeklyActiveCreators: latest?.weeklyActiveCreators ?? 0,
    autoReplies: total('autoReplies'),
    autoRepliesInternal: total('autoRepliesInternal'),
    days: rows
      .slice(0, 30)
      .reverse()
      .map(({ day, signups, carousels, activeCreators, autoReplies }) => ({ day, signups, carousels, activeCreators, autoReplies })),
  }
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
