// Sending what a matched comment gets (docs/design/auto-replies.md, "Sending"). Each send moves to `calling` with a
// conditional update before the call that may post, and the Workflow never retries that step: a crash or an unknown
// answer after the move ends `uncertain`, never a second send.
import { and, eq, gte, inArray } from 'drizzle-orm'
import { PRIVATE_REPLY_WINDOW_MS, privateReplyText, REPLY_RETENTION_MS, type ReplyFailure, type ReplySendState } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { metaPrivateReply, metaReplyToComment } from '#/server/social/meta'
import { connectionGrant, markTokenDead } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'
import { commentAutoReplyEnabled } from './flag'
import { repliesGranted } from './eligible'
import { providerRetryAt, takeReplySlot } from './limits'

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

/** A send that waits, rather than fails: glendy's hourly cap, or Instagram's rate limit. `claimed`: the send had moved
 *  to `calling` and Instagram refused, so record() puts it back to `none`. */
type Waiting = { state: 'waiting'; until: number; code: 'waiting_limit' | 'waiting_provider_limit'; claimed?: true }

/** The two sends a matched comment can get, and the columns each one writes. */
const CHANNELS = {
  reply: {
    kind: 'public',
    state: replyEvent.replyState,
    failure: replyEvent.failureCode,
    // Public replies stop with the 30-day retention; private ones with Instagram's 7-day window.
    window: REPLY_RETENTION_MS,
    lateCode: 'rate_limited',
    write: (v: { state: ReplySendState; code: ReplyFailure | null; waitUntil?: Date | null }) => ({
      replyState: v.state,
      failureCode: v.code,
      ...(v.waitUntil !== undefined ? { waitUntil: v.waitUntil } : {}),
    }),
    sent: (o: { messageId: string }) => ({ replyState: 'sent' as const, replyCommentId: o.messageId, failureCode: null, waitUntil: null }),
  },
  dm: {
    kind: 'private',
    state: replyEvent.dmState,
    failure: replyEvent.dmFailureCode,
    window: PRIVATE_REPLY_WINDOW_MS,
    lateCode: 'window_closed',
    write: (v: { state: ReplySendState; code: ReplyFailure | null; waitUntil?: Date | null }) => ({
      dmState: v.state,
      dmFailureCode: v.code,
      ...(v.waitUntil !== undefined ? { waitUntil: v.waitUntil } : {}),
    }),
    sent: (o: { messageId: string; recipientId?: string }) => ({
      dmState: 'sent' as const,
      dmMessageId: o.messageId,
      dmRecipientId: o.recipientId ?? null,
      dmFailureCode: null,
      waitUntil: null,
    }),
  },
} as const
type Channel = keyof typeof CHANNELS

/**
 * One send, at most once: it checks the rule, the connection and the window, takes a slot from the hourly cap (or
 * says how long to wait), claims the send (`none` to `calling`) and makes the one call. It returns what happened rather
 * than writing it, so a D1 error after Instagram answered can't turn a send that went out into `uncertain`: record()
 * writes it, in a step the Workflow retries. `attempt` counts Instagram's rate limits, for the backoff.
 */
async function send(channel: Channel, eventId: string, attempt: number, now: number): Promise<SendOutcome | Waiting> {
  const c = CHANNELS[channel]
  const pending = and(eq(replyEvent.id, eventId), eq(c.state, 'none'))
  const fail = async (code: ReplyFailure) => {
    await db.update(replyEvent).set(c.write({ state: 'failed', code, waitUntil: null })).where(pending)
    return { state: 'skipped' } as const
  }
  const row = await runnable(eventId, new Date(now))
  const content = channel === 'reply' ? Boolean(row?.publicReplies.length) : Boolean(row?.dmText)
  if (!row || !content) return fail('access_ended')
  if ((channel === 'reply' ? row.event.replyState : row.event.dmState) !== 'none') return { state: 'skipped' }
  const deadline = row.event.receivedAt.getTime() + c.window
  // A wait that would end past the window fails now: the send could never go out.
  const waitFor = async (until: number, code: Waiting['code']): Promise<SendOutcome | Waiting> => {
    if (until >= deadline) return fail(c.lateCode)
    await db.update(replyEvent).set(c.write({ state: 'none', code, waitUntil: new Date(until) })).where(pending)
    return { state: 'waiting', until, code }
  }
  if (now >= deadline) return fail(c.lateCode)
  const waitUntil = row.event.waitUntil?.getTime()
  if (waitUntil && waitUntil > now) {
    const code = channel === 'reply' ? row.event.failureCode : row.event.dmFailureCode
    return { state: 'waiting', until: waitUntil, code: code === 'waiting_provider_limit' ? code : 'waiting_limit' }
  }
  const slot = await takeReplySlot(c.kind, row.igId, now)
  if (!slot.ok) return waitFor(slot.retryAt, 'waiting_limit')
  const claimed = await db
    .update(replyEvent)
    .set(c.write({ state: 'calling', code: null, waitUntil: null }))
    .where(pending)
    .returning({ id: replyEvent.id })
  if (!claimed.length) return { state: 'skipped' }
  const grant = await connectionGrant(row.event.connectionId as ConnectionId)
  if (!grant) return { state: 'failed', code: 'access_ended' }
  try {
    if (channel === 'reply') {
      const message = await pickPublicReply(row.event.commentId, row.publicReplies)
      return { state: 'sent', messageId: await metaReplyToComment(grant.accessToken, row.event.commentId, message) }
    }
    const sent = await metaPrivateReply(grant.accessToken, row.igId, row.event.commentId, privateReplyText(row.dmText!, row.linkUrl))
    return { state: 'sent', ...sent }
  } catch (error) {
    console.error(
      `Instagram ${c.kind} reply failed`,
      error instanceof PlatformError ? { kind: error.kind, code: error.detail.code, subcode: error.detail.subcode } : 'unknown',
    )
    const failure = channel === 'dm' ? messageFailure(error) : sendFailure(error)
    if (failure.code === 'rate_limited') {
      // Instagram refused for now, so nothing went out: back off and try again, within the window.
      const until = providerRetryAt(now, attempt)
      return until >= deadline ? { state: 'failed', code: c.lateCode } : { state: 'waiting', until, code: 'waiting_provider_limit', claimed: true }
    }
    return failure.code === 'reconnect' ? { ...failure, deadToken: { connectionId: row.event.connectionId, issuedAt: grant.issuedAt } } : failure
  }
}

/**
 * Writes what send() returned on the event it claimed, idempotently, so the Workflow can retry it. A sure answer also
 * settles a row the recovery sweep already called `uncertain`: only this send could have claimed it. A wait puts the
 * send back to `none` until then. A refusal that means the grant is gone (190, 10) marks the connection for
 * reconnecting in the same batch, and only while it still holds that token, so a reconnect meanwhile is left alone.
 */
async function record(channel: Channel, eventId: string, outcome: SendOutcome | Waiting) {
  if (outcome.state === 'skipped') return
  const c = CHANNELS[channel]
  // A refusal is a sure answer, so it settles a row the sweep called `uncertain`. A wait without a claim only ever
  // writes a send still `none`, never another's `uncertain`.
  const states: ReplySendState[] =
    outcome.state === 'uncertain' ? ['calling'] : outcome.state === 'waiting' && !outcome.claimed ? ['none'] : ['calling', 'uncertain']
  const write = db
    .update(replyEvent)
    .set(
      outcome.state === 'sent'
        ? c.sent(outcome)
        : outcome.state === 'waiting'
          ? c.write({ state: 'none', code: outcome.code, waitUntil: new Date(outcome.until) })
          : c.write({ state: outcome.state, code: outcome.code, waitUntil: null }),
    )
    .where(and(eq(replyEvent.id, eventId), inArray(c.state, states)))
  if ((outcome.state === 'failed' || outcome.state === 'uncertain') && outcome.deadToken) {
    await db.batch([write, markTokenDead(outcome.deadToken.connectionId as ConnectionId, outcome.deadToken.issuedAt)])
  } else {
    await write
  }
}

/** The public reply under the comment, and recording it. */
export const sendPublicReply = (eventId: string, attempt = 0, now = Date.now()) => send('reply', eventId, attempt, now)
export const recordPublicReply = (eventId: string, outcome: SendOutcome | Waiting) => record('reply', eventId, outcome)
/** The private message to the comment's author, with the link on its own line, and recording it. Instagram allows one
 *  per comment, within 7 days of it. */
export const sendPrivateReply = (eventId: string, attempt = 0, now = Date.now()) => send('dm', eventId, attempt, now)
export const recordPrivateReply = (eventId: string, outcome: SendOutcome | Waiting) => record('dm', eventId, outcome)
export type { Waiting }
