// Instagram's limits per account, and the queue behind them (docs/design/auto-replies.md, "Limits"). Each kind of send
// is a lane of its own on each account. A send takes a slot first; without one it waits in its lane, which the queue
// (workflow.ts) sends oldest first. The queue is the reply_event rows themselves: `none` with a waiting code.
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { ReplyFailure } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, replyLane, replyRate, socialAccount, socialConnection } from '#/server/db/schema'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/**
 * `cap`: Meta's documented calls per account (developers.facebook.com/docs/graph-api/overview/rate-limiting), counted in
 * windows of `window` ms. A window counts until `per` after it ends, so no rolling period passes the cap, whichever way
 * Meta counts. Meta documents no number for public replies, so only its refusals hold those back.
 */
const LANES = {
  reply: { name: 'public_reply', prefix: 'public', cap: null, columns: { state: 'replyState', code: 'failureCode', since: 'receivedAt', aside: 'replyWaitUntil' } },
  dm: { name: 'private_message', prefix: 'private', cap: { calls: 750, per: HOUR, window: MINUTE }, columns: { state: 'dmState', code: 'dmFailureCode', since: 'receivedAt', aside: 'dmWaitUntil' } },
  // Meta gives 100 a second in one section and 300 in another.
  link: { name: 'link_message', prefix: 'link', cap: { calls: 100, per: SECOND, window: SECOND }, columns: { state: 'linkState', code: 'linkFailureCode', since: 'tappedAt', aside: 'linkWaitUntil' } },
} as const
export type Channel = keyof typeof LANES
export const CHANNELS = Object.keys(LANES) as Channel[]
/** What the logs call a lane. */
export const channelName = (channel: Channel) => LANES[channel].name
export const laneKey = (channel: Channel, igId: string) => `${LANES[channel].prefix}:${igId}`

const WAITING: ReplyFailure[] = ['waiting_limit', 'waiting_provider_limit']
type Events = typeof replyEvent
const columns = (channel: Channel, e: Events) => {
  const { state, code, since, aside } = LANES[channel].columns
  return { state: e[state], code: e[code], since: e[since], aside: e[aside] }
}

/** A send that waits, in line or stepped aside. */
function waits(channel: Channel, e: Events = replyEvent) {
  const { state, code, since } = columns(channel, e)
  // `since` narrows the link's index to people who tapped.
  return and(eq(state, 'none'), isNotNull(since), inArray(code, WAITING))
}
/** A send in line, and not stepped aside. */
function inLine(channel: Channel, now: number, e: Events = replyEvent) {
  const { aside } = columns(channel, e)
  return and(waits(channel, e), or(isNull(aside), lte(aside, new Date(now))))
}
/** The events on an Instagram account, through any brand's connection. */
const onAccount = (igId: string, e: Events = replyEvent) =>
  inArray(
    e.connectionId,
    db
      .select({ id: socialConnection.id })
      .from(socialConnection)
      .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
      .where(and(eq(socialAccount.platform, 'instagram'), eq(socialAccount.platformAccountId, igId))),
  )

/**
 * Takes one call from the lane, or says when the lane has room again. One statement decides and counts, so concurrent
 * sends can't pass the cap; a send that then fails still counts. The oldest goes first: `event` waits while any older one
 * is in line, and leaves room for older ones about to be sent. A `queued` one is the lane's next (nextInLine), sent by its queue.
 */
export async function takeReplySlot(channel: Channel, igId: string, now: number, event: { id: string; since: Date; queued: boolean }) {
  const { cap } = LANES[channel]
  const key = laneKey(channel, igId)
  const window = cap?.window ?? MINUTE
  const windowStart = Math.floor(now / window) * window
  const { state, code, since } = columns(channel, replyEvent)
  const older = and(onAccount(igId), lte(since, event.since), or(lt(since, event.since), and(eq(since, event.since), lt(replyEvent.id, event.id))))
  const counted = cap ? and(eq(replyRate.key, key), gt(replyRate.windowStart, new Date(now - cap.per - cap.window))) : undefined
  const about = sql`(SELECT count(*) FROM ${replyEvent} WHERE ${and(older, eq(state, 'none'), isNull(code))})`
  const open = and(
    sql`NOT EXISTS (SELECT 1 FROM ${replyLane} WHERE ${and(eq(replyLane.key, key), gt(replyLane.retryAt, new Date(now)))})`,
    event.queued ? undefined : sql`NOT EXISTS (SELECT 1 FROM ${replyEvent} WHERE ${and(older, inLine(channel, now))})`,
    cap ? sql`(SELECT coalesce(sum(${replyRate.count}), 0) FROM ${replyRate} WHERE ${counted!}) + ${about} < ${cap.calls}` : undefined,
  )
  const taken = await db.all(sql`INSERT INTO reply_rate (key, window_start, count) SELECT ${key}, ${windowStart}, 1 WHERE ${open!}
    ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1 RETURNING count`)
  if (taken.length) return { ok: true } as const
  // At the cap: open when the oldest window stops counting. At the cap only with the older sends on their way: open in a
  // moment, for the queue to send in order. Otherwise the lane's time stands.
  let until = 0
  if (cap) {
    const [used] = await db
      .select({ calls: sql<number>`coalesce(sum(${replyRate.count}), 0)`, about: sql<number>`${about}`, oldest: sql<number | null>`min(${replyRate.windowStart})` })
      .from(replyRate)
      .where(counted!)
    if (used.oldest !== null && used.calls >= cap.calls) until = used.oldest + cap.per + cap.window
    else if (used.calls + used.about >= cap.calls) until = now + 5 * SECOND
  }
  return { ok: false, retryAt: await holdLane(channel, igId, until) } as const
}

/** Counts a call made without asking for a slot, so the next ones leave room for it. */
export const countReplyCall = (channel: Channel, igId: string, now: number) => {
  const window = LANES[channel].cap?.window ?? MINUTE
  return db
    .insert(replyRate)
    .values({ key: laneKey(channel, igId), windowStart: new Date(Math.floor(now / window) * window), count: 1 })
    .onConflictDoUpdate({ target: [replyRate.key, replyRate.windowStart], set: { count: sql`${replyRate.count} + 1` } })
}

/** Keeps the lane closed at least until `until`, and returns when it opens. */
export async function holdLane(channel: Channel, igId: string, until: number) {
  const [lane] = await db
    .insert(replyLane)
    .values({ key: laneKey(channel, igId), retryAt: new Date(until) })
    .onConflictDoUpdate({ target: replyLane.key, set: { retryAt: sql`max(${replyLane.retryAt}, ${until})` } })
    .returning({ retryAt: replyLane.retryAt })
  return lane.retryAt.getTime()
}

/** Gives an open lane a new time, for a new queue run. Of several callers that saw the time `from`, one sets it and all
 *  get the same, so they start one run. */
export async function renewLane(channel: Channel, igId: string, from: number) {
  await db
    .update(replyLane)
    .set({ retryAt: new Date(Math.max(Date.now(), from + 1)) })
    .where(and(eq(replyLane.key, laneKey(channel, igId)), eq(replyLane.retryAt, new Date(from))))
  return holdLane(channel, igId, 0)
}

/** The oldest send in line on the account's lane. One that stepped aside rejoins the line at the time it comes back:
 *  in its old place, a few that Instagram always refuses would hold up all the others. */
export const nextInLine = (channel: Channel, igId: string, now: number) => {
  const { since, aside } = columns(channel, replyEvent)
  return db
    .select({ id: replyEvent.id })
    .from(replyEvent)
    .where(and(onAccount(igId), inLine(channel, now)))
    .orderBy(sql`coalesce(${aside}, ${since})`, asc(since), asc(replyEvent.id))
    .limit(1)
    .get()
}

/** The open lanes with a send in line, for the recovery sweep: each should have a queue run sending it.
 *  shortcut: all of them at once, about 300 within D1's 1,000 queries; page them when that many accounts wait at a time. */
export const lanesInLine = (channel: Channel, openedBefore: number, now: number) =>
  db
    .selectDistinct({ igId: socialAccount.platformAccountId })
    .from(replyEvent)
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .leftJoin(replyLane, eq(replyLane.key, sql`${laneKey(channel, '')} || ${socialAccount.platformAccountId}`))
    .where(and(inLine(channel, now), or(isNull(replyLane.retryAt), lt(replyLane.retryAt, new Date(openedBefore)))))

/** How long each account's line is, for the sweep's log. */
export const lineLengths = (channel: Channel) => {
  const { since } = columns(channel, replyEvent)
  return db
    .select({
      igId: socialAccount.platformAccountId,
      waiting: sql<number>`count(*)`,
      oldest: sql<number>`min(${since})`,
      refusals: replyLane.refusals,
      opensAt: replyLane.retryAt,
    })
    .from(replyEvent)
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .leftJoin(replyLane, eq(replyLane.key, sql`${laneKey(channel, '')} || ${socialAccount.platformAccountId}`))
    .where(waits(channel))
    .groupBy(socialAccount.platformAccountId)
}

const others = alias(replyEvent, 'others')
/** SQL: `at`, when another send waits behind this one on its account; otherwise null, and it keeps its place. */
export const stepAside = (channel: Channel, igId: string, at: number, now: number) =>
  sql`CASE WHEN EXISTS (SELECT 1 FROM ${replyEvent} ${sql.identifier('others')} WHERE ${and(onAccount(igId, others as unknown as Events), inLine(channel, now, others as unknown as Events), sql`${others.id} <> ${sql.raw('"reply_event"."id"')}`)}) THEN ${at} END`

/** From this many refusals in a row, the send refused steps aside until STEP_ASIDE after the lane opens, if others wait.
 *  Instagram doesn't say whether it refuses the account or one send, so the next one tries. */
export const STEP_ASIDE_AFTER = 3
export const STEP_ASIDE = 10 * MINUTE

/** When to try the lane again after Instagram's own rate limit: 2, 4, 8, then 15 minutes. Meta counts calls made meanwhile,
 *  so the whole lane waits and one send tries first. */
export const providerRetryAt = (now: number, refusals: number) => now + MINUTE * Math.min(15, 2 ** Math.min(refusals + 1, 4))

/** Closes the lane after a refusal that `event` still waits to record. `seen`: the lane's refusals before the call, so calls
 *  refused together count once. */
export const refuseLane = (channel: Channel, igId: string, until: number, seen: number, event: SQL | undefined) =>
  db
    .insert(replyLane)
    .values({ key: laneKey(channel, igId), retryAt: new Date(until), refusals: 1 })
    .onConflictDoUpdate({
      target: replyLane.key,
      set: {
        retryAt: sql`max(${replyLane.retryAt}, ${until})`,
        refusals: sql`${replyLane.refusals} + (${replyLane.refusals} = ${seen})`,
      },
      setWhere: exists(db.select({ id: replyEvent.id }).from(replyEvent).where(event)),
    })

/** Once Instagram answers a send again: the next refusal starts the backoff over. */
export const clearRefusals = (channel: Channel, igId: string) =>
  db.update(replyLane).set({ refusals: 0 }).where(and(eq(replyLane.key, laneKey(channel, igId)), gt(replyLane.refusals, 0)))

export const pruneReplyRates = (now: number) => db.delete(replyRate).where(lt(replyRate.windowStart, new Date(now - 2 * HOUR)))
