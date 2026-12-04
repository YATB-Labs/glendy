// Sending what a matched comment gets (docs/design/auto-replies.md, "Sending"). Each send moves to `calling` with a
// conditional update before the call that may post, and the Workflow never retries that step: a crash or an unknown
// answer after the move ends `uncertain`, never a second send.
import { and, eq, gte, inArray } from 'drizzle-orm'
import { privateReplyText, REPLY_RETENTION_MS, type ReplyFailure } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { metaPrivateReply, metaReplyToComment } from '#/server/social/meta'
import { connectionGrant, markTokenDead } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'
import { commentAutoReplyEnabled } from './flag'
import { repliesGranted } from './eligible'

/** One of the rule's replies, the same for a comment every time: the first four bytes of SHA-256(comment id), mod n. */
export async function pickPublicReply(commentId: string, replies: readonly string[]) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(commentId)))
  return replies[new DataView(digest.buffer).getUint32(0) % replies.length]
}

/** What one send came to. Small and free of tokens and comment text: the Workflow records it in its own step. */
export type SendOutcome =
  | { state: 'sent'; messageId: string; recipientId?: string }
  | { state: 'failed' | 'uncertain'; code: ReplyFailure; deadToken?: { connectionId: string; issuedAt: number } }
  | { state: 'skipped' }

/** How a send failed: `failed` when the platform answered, `uncertain` when it may have posted. */
export function sendFailure(error: unknown): { state: 'failed' | 'uncertain'; code: ReplyFailure } {
  if (!(error instanceof PlatformError)) return { state: 'uncertain', code: 'uncertain' }
  switch (error.kind) {
    case 'auth_invalid':
      return { state: 'failed', code: 'reconnect' }
    case 'scope_missing':
      // 10 is the grant missing a permission. 200 can be a restriction on one comment or post with a working grant.
      return error.detail.code === 10 ? { state: 'failed', code: 'reconnect' } : { state: 'failed', code: 'failed' }
    case 'rate_limited':
      return { state: 'failed', code: 'rate_limited' }
    case 'transient':
      return { state: 'uncertain', code: 'uncertain' }
    case 'bad_response':
    case 'not_professional':
    case 'no_pages':
      // An answer with a Graph error code is a refusal; a reply we couldn't read may have posted.
      return error.detail.code === undefined ? { state: 'uncertain', code: 'uncertain' } : { state: 'failed', code: 'failed' }
    default: {
      const unknown: never = error.kind
      return unknown
    }
  }
}

/** A private reply's refusals that aren't about the grant: told apart by Instagram's code and words. 10 with
 *  "allow access to messages" is the account's setting, not a lost permission, so it never marks the token dead. */
export function messageFailure(error: unknown): { state: 'failed' | 'uncertain'; code: ReplyFailure } {
  if (error instanceof PlatformError) {
    const { code, subcode, message = '' } = error.detail
    const words = message.toLowerCase()
    // Instagram Login answers 100/2534022; the Messenger Platform behind graph.facebook.com answers 10/2018278.
    if (
      (code === 100 || code === 10) &&
      (subcode === 2534022 || subcode === 2018278 || words.includes('messaging window') || words.includes('outside of allowed window'))
    ) {
      return { state: 'failed', code: 'window_closed' }
    }
    if (code === 10900 || (code === 100 && words.includes('private repl') && words.includes('already'))) {
      return { state: 'failed', code: 'already_replied' }
    }
    if (code === 10 && words.includes('allow access to messages')) return { state: 'failed', code: 'messages_closed' }
  }
  return sendFailure(error)
}

/** The event, while its rule is on, its connection can answer comments, the flag is on and it is recent. */
async function runnable(eventId: string, now: Date) {
  if (!commentAutoReplyEnabled()) return undefined
  return db
    .select({ event: replyEvent, publicReplies: replyRule.publicReplies, dmText: replyRule.dmText, linkUrl: replyRule.linkUrl, igId: socialAccount.platformAccountId })
    .from(replyEvent)
    .innerJoin(replyRule, eq(replyRule.id, replyEvent.ruleId))
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(
      and(
        eq(replyEvent.id, eventId),
        eq(replyRule.status, 'active'),
        repliesGranted(),
        gte(replyEvent.receivedAt, new Date(now.getTime() - REPLY_RETENTION_MS)),
      ),
    )
    .get()
}

/**
 * The public reply under the comment, at most once: claims the event (`none` to `calling`) and makes the one call. It
 * returns what happened rather than writing it, so a D1 error after Instagram answered can't turn a reply that posted
 * into `uncertain`: recordPublicReply writes it, in a step the Workflow retries.
 */
export async function sendPublicReply(eventId: string, now = new Date()): Promise<SendOutcome> {
  const pending = and(eq(replyEvent.id, eventId), eq(replyEvent.replyState, 'none'))
  const row = await runnable(eventId, now)
  if (!row || row.publicReplies.length === 0) {
    await db.update(replyEvent).set({ replyState: 'failed', failureCode: 'access_ended' }).where(pending)
    return { state: 'skipped' }
  }
  const claimed = await db.update(replyEvent).set({ replyState: 'calling' }).where(pending).returning({ id: replyEvent.id })
  if (!claimed.length) return { state: 'skipped' }
  const grant = await connectionGrant(row.event.connectionId as ConnectionId)
  if (!grant) return { state: 'failed', code: 'access_ended' }
  const message = await pickPublicReply(row.event.commentId, row.publicReplies)
  try {
    return { state: 'sent', messageId: await metaReplyToComment(grant.accessToken, row.event.commentId, message) }
  } catch (error) {
    console.error('Instagram public reply failed', error instanceof PlatformError ? { kind: error.kind, code: error.detail.code, subcode: error.detail.subcode } : 'unknown')
    const failure = sendFailure(error)
    // A refusal that means this grant is gone: mark it, and only it, for reconnecting when recording.
    return failure.code === 'reconnect' ? { ...failure, deadToken: { connectionId: row.event.connectionId, issuedAt: grant.issuedAt } } : failure
  }
}

/**
 * Writes what sendPublicReply returned on the event it claimed, idempotently, so the Workflow can retry it. A sure answer
 * also settles a row the recovery sweep already called `uncertain`: only this send could have claimed it. A refusal
 * that means the grant is gone (190, 10) marks the connection for reconnecting in the same batch, and only while it
 * still holds that token, so a reconnect meanwhile is left alone.
 */
export async function recordPublicReply(eventId: string, outcome: SendOutcome) {
  if (outcome.state === 'skipped') return
  const claimed = and(
    eq(replyEvent.id, eventId),
    outcome.state === 'uncertain' ? eq(replyEvent.replyState, 'calling') : inArray(replyEvent.replyState, ['calling', 'uncertain']),
  )
  const write = db
    .update(replyEvent)
    .set(
      outcome.state === 'sent'
        ? { replyState: 'sent', replyCommentId: outcome.messageId, failureCode: null }
        : { replyState: outcome.state, failureCode: outcome.code },
    )
    .where(claimed)
  if (outcome.state !== 'sent' && outcome.deadToken) {
    await db.batch([write, markTokenDead(outcome.deadToken.connectionId as ConnectionId, outcome.deadToken.issuedAt)])
  } else {
    await write
  }
}

/**
 * The private message to the comment's author, at most once, after the public reply: claims `dm_state` (`none` to
 * `calling`) and makes the one call, with the rule's current text and the link on its own line. Instagram allows one
 * private reply per comment. Returns what happened; recordPrivateReply writes it.
 */
export async function sendPrivateReply(eventId: string, now = new Date()): Promise<SendOutcome> {
  const pending = and(eq(replyEvent.id, eventId), eq(replyEvent.dmState, 'none'))
  const row = await runnable(eventId, now)
  if (!row?.dmText) {
    await db.update(replyEvent).set({ dmState: 'failed', dmFailureCode: 'access_ended' }).where(pending)
    return { state: 'skipped' }
  }
  const claimed = await db.update(replyEvent).set({ dmState: 'calling' }).where(pending).returning({ id: replyEvent.id })
  if (!claimed.length) return { state: 'skipped' }
  const grant = await connectionGrant(row.event.connectionId as ConnectionId)
  if (!grant) return { state: 'failed', code: 'access_ended' }
  try {
    const sent = await metaPrivateReply(grant.accessToken, row.igId, row.event.commentId, privateReplyText(row.dmText, row.linkUrl))
    return { state: 'sent', ...sent }
  } catch (error) {
    console.error('Instagram private reply failed', error instanceof PlatformError ? { kind: error.kind, code: error.detail.code, subcode: error.detail.subcode } : 'unknown')
    const failure = messageFailure(error)
    return failure.code === 'reconnect' ? { ...failure, deadToken: { connectionId: row.event.connectionId, issuedAt: grant.issuedAt } } : failure
  }
}

/** Writes what sendPrivateReply returned, as recordPublicReply does for the public one. */
export async function recordPrivateReply(eventId: string, outcome: SendOutcome) {
  if (outcome.state === 'skipped') return
  const claimed = and(
    eq(replyEvent.id, eventId),
    outcome.state === 'uncertain' ? eq(replyEvent.dmState, 'calling') : inArray(replyEvent.dmState, ['calling', 'uncertain']),
  )
  const write = db
    .update(replyEvent)
    .set(
      outcome.state === 'sent'
        ? { dmState: 'sent', dmMessageId: outcome.messageId, dmRecipientId: outcome.recipientId ?? null, dmFailureCode: null }
        : { dmState: outcome.state, dmFailureCode: outcome.code },
    )
    .where(claimed)
  if (outcome.state !== 'sent' && outcome.deadToken) {
    await db.batch([write, markTokenDead(outcome.deadToken.connectionId as ConnectionId, outcome.deadToken.issuedAt)])
  } else {
    await write
  }
}
