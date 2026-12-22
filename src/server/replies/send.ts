// Sending what a matched comment gets (docs/design/auto-replies.md, "Sending"). Each send moves to `calling` with a
// conditional update before the call that may post, and the Workflow never retries that step: a crash or an unknown
// answer after the move ends `uncertain`, never a second send.
import { and, eq, gte, inArray, isNotNull } from 'drizzle-orm'
import {
  buttonMessageText,
  POSTBACK_REPLY_WINDOW_MS,
  PRIVATE_REPLY_WINDOW_MS,
  privateReplyText,
  publicReplyText,
  REPLY_RETENTION_MS,
  type ReplyFailure,
  type ReplySendState,
} from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { metaLinkMessage, metaPrivateButtonReply, metaPrivateReply, metaReplyToComment } from '#/server/social/meta'
import { connectionGrant, markTokenDead } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'
import { commentAutoReplyEnabled } from './flag'
import { repliesGranted } from './eligible'
import { providerRetryAt, takeReplySlot } from './limits'
import { signReplyPostback } from './postback'
import { canRemoveReplyWatermark } from './watermark'

/** One of the rule's replies, the same for a comment every time: the first four bytes of SHA-256(comment id), mod n. */
export async function pickPublicReply(commentId: string, replies: readonly string[]) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(commentId)))
  return replies[new DataView(digest.buffer).getUint32(0) % replies.length]
}

/** What one send came to. Small and free of tokens and comment text: the Workflow records it in its own step. */
export type SendOutcome =
  // `askFirst`: how an Ask first message went out, the button (the link waits for the tap) or the link as text.
  | { state: 'sent'; messageId: string; recipientId?: string; askFirst?: 'button' | 'sent_as_text' }
  | { state: 'failed' | 'uncertain'; code: ReplyFailure; deadToken?: { connectionId: string; issuedAt: number } }
  | { state: 'skipped' }

/** How a send failed: `failed` when the platform answered, `uncertain` when it may have posted. */
function sendFailure(error: unknown): { state: 'failed' | 'uncertain'; code: ReplyFailure } {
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
function messageFailure(error: unknown): { state: 'failed' | 'uncertain'; code: ReplyFailure } {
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

/** Instagram refusing the button for a private reply, which leaves the comment's one private reply unused. Not proven
 *  live: the words are socialqueue's fake's, after Meta's documentation of text-only private replies. */
const buttonRefused = (error: unknown) =>
  error instanceof PlatformError &&
  error.detail.code === 100 &&
  /template|only support text/i.test(error.detail.message ?? '')

/** The event, while its rule is on, its connection can answer comments, the flag is on and it is recent. */
async function runnable(eventId: string, now: Date) {
  if (!commentAutoReplyEnabled()) return undefined
  return db
    .select({
      event: replyEvent,
      publicReplies: replyRule.publicReplies,
      dmText: replyRule.dmText,
      linkUrl: replyRule.linkUrl,
      dmMode: replyRule.dmMode,
      dmButtonLabel: replyRule.dmButtonLabel,
      linkDmText: replyRule.linkDmText,
      linkButtonLabel: replyRule.linkButtonLabel,
      watermark: replyRule.watermark,
      brandId: replyRule.brandId,
      igId: socialAccount.platformAccountId,
    })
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

type Row = NonNullable<Awaited<ReturnType<typeof runnable>>>
type Write = { state: ReplySendState; code: ReplyFailure | null; waitUntil?: Date | null }
const waitColumn = (v: Write) => (v.waitUntil !== undefined ? { waitUntil: v.waitUntil } : {})

/** The three sends a matched comment can get, the columns each one writes, its window and what it sends. Each `call`
 *  builds its text from the rule now, with the sign-off when `watermark`, so a message carries it once. */
const CHANNELS = {
  reply: {
    kind: 'public',
    state: replyEvent.replyState,
    current: (e: Row['event']) => ({ state: e.replyState, code: e.failureCode }),
    // Public replies stop with the 30-day retention.
    deadline: (row: Row) => row.event.receivedAt.getTime() + REPLY_RETENTION_MS,
    lateCode: 'rate_limited',
    ready: (row: Row) => row.publicReplies.length > 0,
    write: (v: Write) => ({ replyState: v.state, failureCode: v.code, ...waitColumn(v) }),
    sent: (o: Sent) => ({ replyState: 'sent' as const, replyCommentId: o.messageId, failureCode: null, waitUntil: null }),
    call: async (row: Row, token: string, watermark: boolean): Promise<Sent> => ({
      state: 'sent',
      messageId: await metaReplyToComment(
        token,
        row.event.commentId,
        publicReplyText(await pickPublicReply(row.event.commentId, row.publicReplies), watermark),
      ),
    }),
  },
  dm: {
    kind: 'private',
    state: replyEvent.dmState,
    current: (e: Row['event']) => ({ state: e.dmState, code: e.dmFailureCode }),
    // Instagram allows a private reply only within 7 days of the comment.
    deadline: (row: Row) => row.event.receivedAt.getTime() + PRIVATE_REPLY_WINDOW_MS,
    lateCode: 'window_closed',
    ready: (row: Row) => Boolean(row.dmText),
    write: (v: Write) => ({ dmState: v.state, dmFailureCode: v.code, ...waitColumn(v) }),
    sent: (o: Sent) => ({
      dmState: 'sent' as const,
      dmMessageId: o.messageId,
      dmRecipientId: o.recipientId ?? null,
      dmFailureCode: null,
      waitUntil: null,
      // Ask first: the link now waits for the tap, or it already went out as text.
      ...(o.askFirst === 'button' ? { linkState: 'none' as const } : {}),
      ...(o.askFirst === 'sent_as_text' ? { linkState: 'skipped' as const, linkFailureCode: 'sent_as_text' as const } : {}),
    }),
    call: async (row: Row, token: string, watermark: boolean): Promise<Sent> => {
      const { igId, event } = row
      if (row.dmMode !== 'button') {
        return { state: 'sent', ...(await metaPrivateReply(token, igId, event.commentId, privateReplyText(row.dmText!, row.linkUrl, watermark))) }
      }
      try {
        const payload = await signReplyPostback(igId, event.id)
        const text = buttonMessageText(row.dmText!, watermark)
        const sent = await metaPrivateButtonReply(token, igId, event.commentId, text, row.dmButtonLabel!, payload)
        return { state: 'sent', ...sent, askFirst: 'button' }
      } catch (error) {
        if (!buttonRefused(error)) throw error
        // A refusal left the one private reply unused: the link goes out in it, as text.
        const sent = await metaPrivateReply(token, igId, event.commentId, privateReplyText(row.linkDmText!, row.linkUrl, watermark))
        return { state: 'sent', ...sent, askFirst: 'sent_as_text' }
      }
    },
  },
  link: {
    // Counted with the private messages: it is one.
    kind: 'private',
    state: replyEvent.linkState,
    current: (e: Row['event']) => ({ state: e.linkState, code: e.linkFailureCode }),
    // Instagram's messaging window: 24 hours from the tap.
    deadline: (row: Row) => (row.event.tappedAt?.getTime() ?? 0) + POSTBACK_REPLY_WINDOW_MS,
    lateCode: 'window_closed',
    ready: (row: Row) => row.dmMode === 'button' && Boolean(row.linkDmText && row.linkUrl && row.linkButtonLabel),
    write: (v: Write) => ({ linkState: v.state, linkFailureCode: v.code, ...waitColumn(v) }),
    sent: (o: Sent) => ({ linkState: 'sent' as const, linkMessageId: o.messageId, linkFailureCode: null, waitUntil: null }),
    call: async (row: Row, token: string, watermark: boolean): Promise<Sent> => ({
      state: 'sent',
      messageId: await metaLinkMessage(
        token,
        row.igId,
        row.event.postbackSenderId!,
        buttonMessageText(row.linkDmText!, watermark),
        row.linkButtonLabel!,
        row.linkUrl!,
      ),
    }),
  },
} as const
type Sent = Extract<SendOutcome, { state: 'sent' }>
type Channel = keyof typeof CHANNELS

/**
 * One send, at most once: it checks the rule, the connection and the window, takes a slot from the hourly cap (or
 * says how long to wait), claims the send (`none` to `calling`) and makes the one call. It returns what happened rather
 * than writing it, so a D1 error after Instagram answered can't turn a send that went out into `uncertain`: record()
 * writes it, in a step the Workflow retries. `attempt` counts Instagram's rate limits, for the backoff.
 */
async function send(channel: Channel, eventId: string, attempt: number, now: number): Promise<SendOutcome | Waiting> {
  const c = CHANNELS[channel]
  // A link is only ever claimed or failed once tapped: before that it is waiting for the person, not for us.
  const pending = and(eq(replyEvent.id, eventId), eq(c.state, 'none'), channel === 'link' ? isNotNull(replyEvent.tappedAt) : undefined)
  const fail = async (code: ReplyFailure) => {
    await db.update(replyEvent).set(c.write({ state: 'failed', code, waitUntil: null })).where(pending)
    return { state: 'skipped' } as const
  }
  const row = await runnable(eventId, new Date(now))
  // The link waits for its tap; until then there is nothing to send, or to fail.
  if (channel === 'link' && row && !(row.event.tappedAt && row.event.postbackSenderId)) return { state: 'skipped' }
  if (!row || !c.ready(row)) return fail('access_ended')
  const current = c.current(row.event)
  if (current.state !== 'none') return { state: 'skipped' }
  const deadline = c.deadline(row)
  // A wait that would end past the window fails now: the send could never go out.
  const waitFor = async (until: number, code: Waiting['code']): Promise<SendOutcome | Waiting> => {
    if (until >= deadline) return fail(c.lateCode)
    await db.update(replyEvent).set(c.write({ state: 'none', code, waitUntil: new Date(until) })).where(pending)
    return { state: 'waiting', until, code }
  }
  if (now >= deadline) return fail(c.lateCode)
  const waitUntil = row.event.waitUntil?.getTime()
  if (waitUntil && waitUntil > now) {
    return { state: 'waiting', until: waitUntil, code: current.code === 'waiting_provider_limit' ? current.code : 'waiting_limit' }
  }
  // Asked before the claim, so a failed read leaves the send `none` for the recovery sweep, never `uncertain`. A lapsed
  // plan signs again; it never stops the send.
  const watermark = row.watermark || !(await canRemoveReplyWatermark(row.brandId, now))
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
    return await c.call(row, grant.accessToken, watermark)
  } catch (error) {
    console.error(
      `Instagram ${c.kind} reply failed`,
      error instanceof PlatformError ? { kind: error.kind, code: error.detail.code, subcode: error.detail.subcode } : 'unknown',
    )
    const failure = channel === 'reply' ? sendFailure(error) : messageFailure(error)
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
/** The private message to the comment's author (with the link on its own line, or Ask first's button), and recording
 *  it. Instagram allows one per comment, within 7 days of it. */
export const sendPrivateReply = (eventId: string, attempt = 0, now = Date.now()) => send('dm', eventId, attempt, now)
export const recordPrivateReply = (eventId: string, outcome: SendOutcome | Waiting) => record('dm', eventId, outcome)
/** Ask first: the link, to the id the tap came from, within 24 hours of the tap, and recording it. */
export const sendLinkMessage = (eventId: string, attempt = 0, now = Date.now()) => send('link', eventId, attempt, now)
export const recordLinkMessage = (eventId: string, outcome: SendOutcome | Waiting) => record('link', eventId, outcome)
export type { Waiting }
