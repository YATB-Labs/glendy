// The five-minute sweep for comment auto-replies (docs/design/auto-replies.md, "Recovery"), run by the Cron Trigger in
// src/server.ts: prune what's past retention, settle sends lost mid-call, and restart sends whose Workflow never ran.
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { REPLY_RETENTION_MS } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, socialConnection } from '#/server/db/schema'
import { commentAutoReplyEnabled } from './flag'
import { pruneReplyRates } from './limits'

const MINUTE = 60_000
/** A send still `calling` after this long lost its Workflow mid-call: it may have gone out. */
const STALE_CALL = 5 * MINUTE
/** A send still `none` this long after its last change, with no wait pending, lost its Workflow start. */
const LOST_START = 2 * MINUTE
const MAX_RESTARTS = 3
const BATCH = 50

/** The instance ids a send may run under: the event id, then a few restarts. */
const instanceIds = (eventId: string) => [eventId, ...Array.from({ length: MAX_RESTARTS }, (_, i) => `${eventId}-r${i + 1}`)]

async function instanceStatus(id: string) {
  try {
    return (await (await env.REPLY.get(id)).status()).status
  } catch (error) {
    if (/not.?found/i.test(String(error))) return null
    throw error
  }
}

/** Starts the event's send again under the first instance id not yet used: `created`, or `active` when one is still
 *  running, or `exhausted` once every restart is used up. */
async function restart(eventId: string): Promise<'created' | 'active' | 'exhausted'> {
  for (const id of instanceIds(eventId)) {
    const status = await instanceStatus(id)
    if (status === null) {
      await env.REPLY.create({ id, params: { eventId } })
      return 'created'
    }
    if (status !== 'errored' && status !== 'terminated' && status !== 'complete') return 'active'
  }
  return 'exhausted'
}

export async function recoverReplies(now = Date.now()) {
  // Retention runs whatever the flag says: it only ever deletes.
  await db.delete(replyEvent).where(lt(replyEvent.receivedAt, new Date(now - REPLY_RETENTION_MS)))
  // A comment queued while its account was being disconnected can land after the disconnect's cleanup.
  const disconnected = db.select({ id: socialConnection.id }).from(socialConnection).where(eq(socialConnection.status, 'disconnected'))
  await db.delete(replyEvent).where(inArray(replyEvent.connectionId, disconnected))
  await pruneReplyRates(now)
  if (!commentAutoReplyEnabled()) return { restarted: 0 }

  const stale = lt(replyEvent.updatedAt, new Date(now - STALE_CALL))
  // One statement for both sends: updating the row moves updated_at, which would hide the other from a second one.
  const calling = (state: typeof replyEvent.replyState | typeof replyEvent.dmState) => sql`${state} = 'calling'`
  const settle = <T>(state: typeof replyEvent.replyState | typeof replyEvent.dmState, column: T, to: string) =>
    sql`CASE WHEN ${calling(state)} THEN ${to} ELSE ${column} END`
  await db
    .update(replyEvent)
    .set({
      replyState: settle(replyEvent.replyState, replyEvent.replyState, 'uncertain'),
      failureCode: settle(replyEvent.replyState, replyEvent.failureCode, 'uncertain'),
      dmState: settle(replyEvent.dmState, replyEvent.dmState, 'uncertain'),
      dmFailureCode: settle(replyEvent.dmState, replyEvent.dmFailureCode, 'uncertain'),
      updatedAt: new Date(now),
    })
    .where(and(or(eq(replyEvent.replyState, 'calling'), eq(replyEvent.dmState, 'calling')), stale))

  // A wait that ended LOST_START ago, so a Workflow waking on time gets there first. Never while either send is
  // `calling`: touching the row would keep pushing back the settle above, and a restart would race the call.
  const due = and(
    or(isNull(replyEvent.waitUntil), lt(replyEvent.waitUntil, new Date(now - LOST_START))),
    lt(replyEvent.updatedAt, new Date(now - LOST_START)),
    ne(replyEvent.replyState, 'calling'),
    or(isNull(replyEvent.dmState), ne(replyEvent.dmState, 'calling')),
    or(eq(replyEvent.replyState, 'none'), eq(replyEvent.dmState, 'none')),
  )
  const lost = await db.select({ id: replyEvent.id }).from(replyEvent).where(due).orderBy(asc(replyEvent.updatedAt)).limit(BATCH)
  let restarted = 0
  for (const { id } of lost) {
    // Touch it first, so a slow instance or an overlapping sweep can't starve newer ones.
    const [claimed] = await db.update(replyEvent).set({ updatedAt: new Date(now) }).where(and(eq(replyEvent.id, id), due)).returning({ id: replyEvent.id })
    if (!claimed) continue
    try {
      const outcome = await restart(id)
      if (outcome === 'created') restarted++
      if (outcome !== 'exhausted') continue
      // Every restart ended without sending: give up on what never started.
      await db.batch([
        db
          .update(replyEvent)
          .set({ replyState: 'failed', failureCode: 'recovery_exhausted', waitUntil: null, updatedAt: new Date(now) })
          .where(and(eq(replyEvent.id, id), eq(replyEvent.replyState, 'none'))),
        db
          .update(replyEvent)
          .set({ dmState: 'failed', dmFailureCode: 'recovery_exhausted', waitUntil: null, updatedAt: new Date(now) })
          .where(and(eq(replyEvent.id, id), eq(replyEvent.dmState, 'none'))),
      ])
    } catch {
      console.error('Could not restart a reply')
    }
  }
  return { restarted }
}
