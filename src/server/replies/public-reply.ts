import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_PUBLIC_REPLY_LENGTH, publicReplyText, REPLY_RETENTION_MS, unsignedReply, type ReplyFailure } from '#/lib/replies'
import { memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, replyEvent, replyLane, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { log, platformError } from '#/server/log'
import type { Actor } from '#/server/social/connect'
import { captureTokenRevoked } from '#/server/social/connections'
import { metaCommentText, metaDeleteComment, metaReplyToComment } from '#/server/social/meta'
import { connectionGrant, markTokenDead } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'
import { repliesGranted } from './eligible'
import { commentAutoReplyEnabledForUser } from './flag'
import { laneKey } from './limits'
import { sendFailure } from './send'
import { canRemoveReplyWatermark } from './watermark'

export const publicReplyInput = z.object({ eventId: z.string().min(1).describe('An event id from list_auto_reply_activity.') })
export const writePublicReplyInput = publicReplyInput.extend({
  text: z.string().trim().min(1).max(MAX_PUBLIC_REPLY_LENGTH).describe('The reply, without the sign-off, which is added when it applies.'),
})

export type PublicReplyError = 'not_found' | 'replies_off' | 'busy' | 'no_reply' | 'old_reply_left' | 'unreadable' | Extract<ReplyFailure, 'reconnect' | 'rate_limited' | 'failed' | 'uncertain'>
const no = <E extends PublicReplyError>(error: E) => ({ ok: false as const, error })

type Event = typeof replyEvent.$inferSelect

async function open(actor: Actor, eventId: string) {
  if (!(await commentAutoReplyEnabledForUser(actor.userId))) return no('not_found')
  const row = await db
    .select({ event: replyEvent, watermark: replyRule.watermark, granted: sql<number>`${repliesGranted()}`, pausedUntil: replyLane.retryAt })
    .from(replyEvent)
    .innerJoin(brand, eq(brand.id, replyEvent.brandId))
    .innerJoin(replyRule, eq(replyRule.id, replyEvent.ruleId))
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .leftJoin(replyLane, eq(replyLane.key, sql`${laneKey('reply', '')} || ${socialAccount.platformAccountId}`))
    .where(and(eq(replyEvent.id, eventId), memberOf(actor.userId), gte(replyEvent.receivedAt, new Date(Date.now() - REPLY_RETENTION_MS))))
    .get()
  if (!row) return no('not_found')
  const grant = row.granted ? await connectionGrant(row.event.connectionId as ConnectionId) : null
  return grant ? { ok: true as const, event: row.event, watermark: row.watermark, pausedUntil: row.pausedUntil, grant } : no('replies_off')
}
type Grant = Extract<Awaited<ReturnType<typeof open>>, { ok: true }>['grant']

async function claim(event: Event) {
  if (event.replyState === 'none' || event.replyState === 'calling') return null
  const at = new Date()
  const claimed = await db
    .update(replyEvent)
    .set({ replyState: 'calling', failureCode: null, replyWaitUntil: at })
    .where(
      and(
        eq(replyEvent.id, event.id),
        eq(replyEvent.replyState, event.replyState),
        event.replyCommentId === null ? isNull(replyEvent.replyCommentId) : eq(replyEvent.replyCommentId, event.replyCommentId),
      ),
    )
    .returning({ id: replyEvent.id })
  return claimed.length ? at : null
}

/** Ends this claim, also when recover.ts already called it `uncertain`. Tries D1 again, since Instagram has already acted. */
async function settle(event: Event, at: Date, now: Pick<Event, 'replyState' | 'failureCode' | 'replyCommentId'>) {
  for (let tries = 3; ; ) {
    try {
      return await db
        .update(replyEvent)
        .set({ replyState: now.replyState, failureCode: now.failureCode, replyCommentId: now.replyCommentId })
        .where(and(eq(replyEvent.id, event.id), eq(replyEvent.replyWaitUntil, at), inArray(replyEvent.replyState, ['calling', 'uncertain'])))
    } catch (error) {
      if (!--tries) throw error
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}

async function refused(action: 'read' | 'write' | 'delete' | 'delete_old', event: Event, grant: Grant, error: unknown, text?: string) {
  let { code } = sendFailure(error)
  // Only a dead token (190) disconnects the account here. 10 on a read or a delete can be this call alone.
  if (code === 'reconnect' && action !== 'write' && !(error instanceof PlatformError && error.kind === 'auth_invalid')) code = 'failed'
  log('warn', `Public reply ${action} failed`, {
    reply_event_id: event.id,
    rule_id: event.ruleId,
    connection_id: event.connectionId,
    failure_code: code,
    ...platformError(error, { token: grant.accessToken, texts: [text ?? null, event.commentText, event.commenterUsername] }),
  })
  if (code === 'reconnect') captureTokenRevoked(await markTokenDead(event.connectionId as ConnectionId, grant.issuedAt))
  return code as Extract<PublicReplyError, ReplyFailure>
}

const missing = (error: unknown) => error instanceof PlatformError && error.detail.code === 100 && error.detail.subcode === 33

/** Whether the reply was deleted on Instagram. Meta gives one answer (100/33) for a comment that is gone and for one the
 *  token can't reach, so the comment it answers must still be readable. */
async function isGone(event: Event, grant: Grant, replyCommentId: string) {
  const read = (id: string) => metaCommentText(grant.accessToken, id).then(() => 'up', (error: unknown) => (missing(error) ? 'missing' : 'unclear'))
  return (await read(replyCommentId)) === 'missing' && (await read(event.commentId)) === 'up'
}

async function takeDown(event: Event, grant: Grant, replyCommentId: string) {
  try {
    await metaDeleteComment(grant.accessToken, replyCommentId)
  } catch (error) {
    if (!missing(error) || !(await isGone(event, grant, replyCommentId))) throw error
  }
}

export async function getPublicReply(actor: Actor, input: z.infer<typeof publicReplyInput>) {
  const row = await open(actor, input.eventId)
  if (!row.ok) return row
  const { event, grant } = row
  if (!event.replyCommentId) return no('no_reply')
  try {
    return { ok: true as const, text: unsignedReply(await metaCommentText(grant.accessToken, event.replyCommentId)) }
  } catch (error) {
    if (missing(error) && (await isGone(event, grant, event.replyCommentId))) return no('no_reply')
    const code = await refused('read', event, grant, error)
    return no(code === 'reconnect' || code === 'rate_limited' ? code : 'unreadable')
  }
}

/** Posts `text` as the reply under the comment. Instagram can't edit a comment, so a reply that is already up is
 *  replaced: the new one first, then the old one is deleted, and a refusal never leaves the comment without one. */
export async function writePublicReply(actor: Actor, input: z.infer<typeof writePublicReplyInput>) {
  const row = await open(actor, input.eventId)
  if (!row.ok) return row
  const { event, grant } = row
  if (row.pausedUntil && row.pausedUntil > new Date()) return no('rate_limited')
  const signed = row.watermark || !(await canRemoveReplyWatermark(event.brandId))
  const at = await claim(event)
  if (!at) return no('busy')
  let replyCommentId: string
  try {
    replyCommentId = await metaReplyToComment(grant.accessToken, event.commentId, publicReplyText(input.text, signed))
  } catch (error) {
    const code = await refused('write', event, grant, error, input.text)
    await settle(event, at, code === 'uncertain' ? { ...event, replyState: 'uncertain', failureCode: 'uncertain' } : event)
    return no(code)
  }
  try {
    await settle(event, at, { replyState: 'sent', failureCode: null, replyCommentId })
  } catch (error) {
    log('error', 'Public reply posted but not recorded', { reply_event_id: event.id, error: error instanceof Error ? error.name : 'unknown' })
    return no('uncertain')
  }
  if (event.replyCommentId) {
    try {
      await takeDown(event, grant, event.replyCommentId)
    } catch (error) {
      await refused('delete_old', event, grant, error)
      return no('old_reply_left')
    }
  }
  return { ok: true as const }
}

export async function deletePublicReply(actor: Actor, input: z.infer<typeof publicReplyInput>) {
  const row = await open(actor, input.eventId)
  if (!row.ok) return row
  const { event, grant } = row
  if (!event.replyCommentId) return no('no_reply')
  const at = await claim(event)
  if (!at) return no('busy')
  try {
    await takeDown(event, grant, event.replyCommentId)
  } catch (error) {
    const code = await refused('delete', event, grant, error)
    // Safe to try again, so the row stays as it was.
    await settle(event, at, event)
    return no(code)
  }
  // An unconfirmed reply may be up besides the one just deleted, and glendy has no id for it.
  const unconfirmed = event.replyState === 'uncertain'
  await settle(event, at, { ...(unconfirmed ? { replyState: 'uncertain', failureCode: 'uncertain' } : { replyState: 'skipped', failureCode: 'deleted' }), replyCommentId: null })
  return unconfirmed ? no('uncertain') : { ok: true as const }
}
