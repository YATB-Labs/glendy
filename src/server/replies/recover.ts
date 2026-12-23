// The five-minute sweep for comment auto-replies (docs/design/auto-replies.md, "Recovery"), run by the Cron Trigger in
// src/server.ts: prune what's past retention, settle sends lost mid-call, and restart sends whose Workflow never ran.
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import { REPLY_RETENTION_MS } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyAnswered, replyEvent, socialConnection } from '#/server/db/schema'
import { errorCode, log } from '#/server/log'
import { captureProblem, captureServerException } from '#/server/posthog'
import { commentAutoReplyEnabled } from './flag'
import { channelName, CHANNELS, lanesInLine, lineLengths, pruneReplyRates } from './limits'
import { captureSends, sendOwners } from './send'
import { instanceState, linkInstanceId, startQueue, type ReplyParams } from './workflow'

const MINUTE = 60_000
/** A send still `calling` after this long lost its Workflow mid-call: it may have gone out. */
const STALE_CALL = 5 * MINUTE
/** A send still `none` this long after its last change, and not in line, lost its Workflow start. */
const LOST_START = 2 * MINUTE
/** A wait this long means the line isn't moving: half of the shortest window, the link's 24 hours. It only alerts. */
const STUCK_LINE = 12 * 60 * MINUTE
const MAX_RESTARTS = 3
const BATCH = 50

/** What the sweep logs about an event: its ids and where each of its sends stands. */
const LOGGED = {
  id: replyEvent.id,
  ruleId: replyEvent.ruleId,
  connectionId: replyEvent.connectionId,
  replyState: replyEvent.replyState,
  dmState: replyEvent.dmState,
  linkState: replyEvent.linkState,
}
const fields = (row: { id: string; ruleId: string; connectionId: string; replyState: string; dmState: string | null; linkState: string | null }) => ({
  reply_event_id: row.id,
  rule_id: row.ruleId,
  connection_id: row.connectionId,
  public_reply_state: row.replyState,
  private_message_state: row.dmState,
  link_message_state: row.linkState,
})

/** The instance ids a send may run under: its first id, then a few restarts. */
const instanceIds = (first: string) => [first, ...Array.from({ length: MAX_RESTARTS }, (_, i) => `${first}-r${i + 1}`)]

/** Starts a send again under the first instance id not yet used: `created`, or `active` when one is still running, or
 *  `exhausted` once every restart is used up. */
async function restart(first: string, params: ReplyParams): Promise<'created' | 'active' | 'exhausted'> {
  for (const id of instanceIds(first)) {
    const state = await instanceState(id)
    if (state === null) {
      await env.REPLY.create({ id, params })
      return 'created'
    }
    if (state === 'active') return 'active'
  }
  return 'exhausted'
}

export async function recoverReplies(now = Date.now()) {
  // With the flag off the sweep does nothing at all, so production runs no new queries until auto replies go on.
  // Turning the flag off after it was on leaves activity unpruned until it is on again.
  if (!commentAutoReplyEnabled()) return { restarted: 0 }
  await db.delete(replyEvent).where(lt(replyEvent.receivedAt, new Date(now - REPLY_RETENTION_MS)))
  await db.delete(replyAnswered).where(lt(replyAnswered.receivedAt, new Date(now - REPLY_RETENTION_MS)))
  // A comment queued while its account was being disconnected can land after the disconnect's cleanup.
  const disconnected = db.select({ id: socialConnection.id }).from(socialConnection).where(eq(socialConnection.status, 'disconnected'))
  await db.delete(replyEvent).where(inArray(replyEvent.connectionId, disconnected))
  await pruneReplyRates(now)

  const stale = lt(replyEvent.updatedAt, new Date(now - STALE_CALL))
  // One statement for every send: updating the row moves updated_at, which would hide the others from a second one.
  type State = typeof replyEvent.replyState | typeof replyEvent.dmState | typeof replyEvent.linkState
  type Code = typeof replyEvent.failureCode | typeof replyEvent.dmFailureCode | typeof replyEvent.linkFailureCode
  const settle = <T>(state: State, column: T) => sql`CASE WHEN ${state} = 'calling' THEN 'uncertain' ELSE ${column} END`
  const [replies, dms, links, settled] = await db.batch([
    sendOwners(and(eq(replyEvent.replyState, 'calling'), stale)),
    sendOwners(and(eq(replyEvent.dmState, 'calling'), stale)),
    sendOwners(and(eq(replyEvent.linkState, 'calling'), stale)),
    db
      .update(replyEvent)
      .set({
        replyState: settle(replyEvent.replyState, replyEvent.replyState),
        failureCode: settle(replyEvent.replyState, replyEvent.failureCode),
        dmState: settle(replyEvent.dmState, replyEvent.dmState),
        dmFailureCode: settle(replyEvent.dmState, replyEvent.dmFailureCode),
        linkState: settle(replyEvent.linkState, replyEvent.linkState),
        linkFailureCode: settle(replyEvent.linkState, replyEvent.linkFailureCode),
        updatedAt: new Date(now),
      })
      .where(and(or(eq(replyEvent.replyState, 'calling'), eq(replyEvent.dmState, 'calling'), eq(replyEvent.linkState, 'calling')), stale))
      .returning(LOGGED),
  ])
  captureSends([...replies, ...dms, ...links], 'failed')
  for (const row of settled) {
    log('error', 'Auto-reply lost mid-call: it may have been sent', { ...fields(row), outcome: 'uncertain', failure_code: 'uncertain', failure_class: 'unknown' })
    captureProblem('AutoReplyLostMidCall', 'cron', { reply_event_id: row.id })
  }

  // Never while a send is `calling`: touching the row would keep pushing back the settle above, and a restart would race
  // the call. A send in line has a code and is left to its queue, below.
  const idle = and(
    lt(replyEvent.updatedAt, new Date(now - LOST_START)),
    ne(replyEvent.replyState, 'calling'),
    or(isNull(replyEvent.dmState), ne(replyEvent.dmState, 'calling')),
    or(isNull(replyEvent.linkState), ne(replyEvent.linkState, 'calling')),
  )
  const lost = (state: State, code: Code) => and(eq(state, 'none'), isNull(code))
  type GiveUp = { state: State; code: Code; set: Partial<typeof replyEvent.$inferInsert> }
  const work: { due: SQL | undefined; first: (id: string) => string; params: (id: string) => ReplyParams; giveUp: GiveUp[] }[] = [
    {
      // The comment's public reply or private message.
      due: and(idle, or(lost(replyEvent.replyState, replyEvent.failureCode), lost(replyEvent.dmState, replyEvent.dmFailureCode))),
      first: (id) => id,
      params: (eventId) => ({ eventId }),
      giveUp: [
        { state: replyEvent.replyState, code: replyEvent.failureCode, set: { replyState: 'failed', failureCode: 'recovery_exhausted' } },
        { state: replyEvent.dmState, code: replyEvent.dmFailureCode, set: { dmState: 'failed', dmFailureCode: 'recovery_exhausted' } },
      ],
    },
    {
      // Ask first's link, once tapped.
      due: and(idle, isNotNull(replyEvent.tappedAt), lost(replyEvent.linkState, replyEvent.linkFailureCode)),
      first: linkInstanceId,
      params: (eventId) => ({ eventId, action: 'link' }),
      giveUp: [{ state: replyEvent.linkState, code: replyEvent.linkFailureCode, set: { linkState: 'failed', linkFailureCode: 'recovery_exhausted' } }],
    },
  ]
  let restarted = 0
  for (const { due, first, params, giveUp } of work) {
    const found = await db.select({ id: replyEvent.id }).from(replyEvent).where(due).orderBy(asc(replyEvent.updatedAt)).limit(BATCH)
    for (const { id } of found) {
      // Touch it first, so a slow instance or an overlapping sweep can't starve newer ones.
      const [claimed] = await db.update(replyEvent).set({ updatedAt: new Date(now) }).where(and(eq(replyEvent.id, id), due)).returning(LOGGED)
      if (!claimed) continue
      try {
        const outcome = await restart(first(id), params(id))
        if (outcome === 'created') {
          restarted++
          log('warn', 'Auto-reply restarted', fields(claimed))
        }
        // Every restart ended without sending: give up on what never started.
        if (outcome === 'exhausted') {
          for (const { state, code, set } of giveUp) {
            const unsent = and(eq(replyEvent.id, id), lost(state, code))
            const [owners] = await db.batch([sendOwners(unsent), db.update(replyEvent).set({ ...set, updatedAt: new Date(now) }).where(unsent)])
            captureSends(owners, 'failed')
          }
          log('error', 'Auto-reply given up: every restart ended without sending', { ...fields(claimed), outcome: 'failed', failure_code: 'recovery_exhausted', failure_class: 'unknown' })
          captureProblem('AutoReplyGivenUp', 'cron', { reply_event_id: id })
        }
      } catch (error) {
        log('error', 'Auto-reply could not restart', { ...fields(claimed), ...errorCode(error) })
        captureServerException(error, 'cron', { reply_event_id: id })
      }
    }
  }
  // A queue whose run was lost, a send back from stepping aside, or sends left waiting by a deploy from before the queue.
  for (const channel of CHANNELS) {
    for (const { igId } of await lanesInLine(channel, now - LOST_START, now)) {
      try {
        await startQueue(channel, igId)
      } catch (error) {
        log('error', 'Auto-reply queue could not restart', { channel: channelName(channel), account_id: igId, ...errorCode(error) })
        captureServerException(error, 'cron', { channel: channelName(channel) })
      }
    }
  }
  // Last, so a measure that fails never keeps a queue from starting.
  for (const channel of CHANNELS) {
    for (const { igId, waiting, oldest, refusals, opensAt } of await lineLengths(channel)) {
      const stuck = now - oldest > STUCK_LINE
      log(stuck ? 'error' : 'info', 'Auto-reply line', {
        channel: channelName(channel),
        account_id: igId,
        waiting,
        oldest_waited_ms: now - oldest,
        refusals,
        opens_at: opensAt?.toISOString(),
        stuck,
      })
      if (stuck) captureProblem('AutoReplyLineStuck', 'cron', { channel: channelName(channel) })
    }
  }
  return { restarted }
}
