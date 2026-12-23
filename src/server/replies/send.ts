// Sending what a matched comment gets (docs/design/auto-replies.md, "Sending"). Each send moves to `calling` with a
// conditional update before the call that may post, and the Workflow never retries that step: a crash or an unknown
// answer after the move ends `uncertain`, never a second send.
import { and, eq, gte, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm'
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
import { replyEvent, replyLane, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { log, platformError, type LogFields, type LogLevel } from '#/server/log'
import { captureProblem, captureServerException, captureUserEvent } from '#/server/posthog'
import { captureTokenRevoked } from '#/server/social/connections'
import { metaLinkMessage, metaPrivateButtonReply, metaPrivateReply, metaReplyToComment } from '#/server/social/meta'
import { connectionGrant, markTokenDead } from '#/server/social/tokens'
import { PlatformError, type ConnectionId, type Platform } from '#/server/social/types'
import { commentAutoReplyEnabled } from './flag'
import { repliesGranted } from './eligible'
import {
  channelName,
  clearRefusals,
  countReplyCall,
  laneKey,
  providerRetryAt,
  refuseLane,
  STEP_ASIDE,
  STEP_ASIDE_AFTER,
  stepAside,
  takeReplySlot,
  type Channel,
} from './limits'
import { signReplyPostback } from './postback'
import { canRemoveReplyWatermark } from './watermark'

/** Whose sends `where` matches. First in the batch that ends them, it reads the sends that batch ends, once each. */
export const sendOwners = (where: SQL | undefined) =>
  db
    .select({ userId: socialConnection.connectedByUserId, platform: socialConnection.platform })
    .from(replyEvent)
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .where(where)

export function captureSends(owners: { userId: string; platform: Platform }[], status: 'sent' | 'failed') {
  for (const { userId, platform } of owners) captureUserEvent(userId, { event: 'auto_reply_sent', properties: { platform, status } })
}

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

/** What kind of failure, for the logs. Only `transient` is retried: Meta refused for now, so nothing was posted.
 *  `permission` needs the creator, `permanent` can't pass, and `unknown` is a refusal Meta doesn't explain, or no clear
 *  answer at all. */
type FailureClass = 'transient' | 'permission' | 'permanent' | 'unknown'
type Failure = { state: 'failed' | 'uncertain'; code: ReplyFailure; failureClass: FailureClass }

/** No clear answer: it may have posted. */
const UNCERTAIN: Failure = { state: 'uncertain', code: 'uncertain', failureClass: 'unknown' }

/** Too many calls for now, by the app, the user or the account. */
const RATE_LIMITS: readonly unknown[] = [4, 9, 17, 32, 613, 80001, 80002]

/** How a send failed: `failed` when the platform answered, `uncertain` when it may have posted. */
export function sendFailure(error: unknown): Failure {
  if (!(error instanceof PlatformError)) return UNCERTAIN
  const { code, subcode, httpStatus } = error.detail
  switch (error.kind) {
    case 'auth_invalid':
      return { state: 'failed', code: 'reconnect', failureClass: 'permission' }
    case 'scope_missing':
      // 10 is the grant missing a permission. 200 can be a restriction on one comment or post with a working grant.
      return { state: 'failed', code: code === 10 ? 'reconnect' : 'failed', failureClass: 'permission' }
    case 'rate_limited':
      return { state: 'failed', code: 'rate_limited', failureClass: 'transient' }
    case 'transient':
      // A timeout, a 5xx or Meta's is_transient, none of which says whether it posted. Meta can also mark a rate limit
      // is_transient, and that one is a refusal.
      return httpStatus !== undefined && httpStatus < 500 && RATE_LIMITS.includes(code)
        ? { state: 'failed', code: 'rate_limited', failureClass: 'transient' }
        : UNCERTAIN
    case 'bad_response':
    case 'not_professional':
    case 'no_pages':
      // An answer with a Graph error code is a refusal; a reply we couldn't read may have posted.
      if (code === undefined) return UNCERTAIN
      // 100 is a call Meta can't accept as sent, except 100/33: missing, not permitted and not supported all look the same.
      return { state: 'failed', code: 'failed', failureClass: code === 100 && subcode !== 33 ? 'permanent' : 'unknown' }
    default: {
      const unknown: never = error.kind
      return unknown
    }
  }
}

/** A private reply's refusals that aren't about the grant: told apart by Instagram's code and words. 10 with
 *  "allow access to messages" is the account's setting, not a lost permission, so it never marks the token dead. */
function messageFailure(error: unknown): Failure {
  // A `transient` answer can carry a code too, and still doesn't say whether it sent.
  if (error instanceof PlatformError && error.kind !== 'transient') {
    const { code, subcode, message = '' } = error.detail
    const words = message.toLowerCase()
    // Instagram Login answers 100/2534022; the Messenger Platform behind graph.facebook.com answers 10/2018278.
    if (
      (code === 100 || code === 10) &&
      (subcode === 2534022 || subcode === 2018278 || words.includes('messaging window') || words.includes('outside of allowed window'))
    ) {
      return { state: 'failed', code: 'window_closed', failureClass: 'permanent' }
    }
    if (code === 10900 || (code === 100 && words.includes('private repl') && words.includes('already'))) {
      return { state: 'failed', code: 'already_replied', failureClass: 'permanent' }
    }
    if (code === 10 && words.includes('allow access to messages')) return { state: 'failed', code: 'messages_closed', failureClass: 'permission' }
  }
  return sendFailure(error)
}

/** Instagram refusing the button for a private reply, which leaves the comment's one private reply unused. Not proven
 *  live: the words are a guess, after Meta's documentation of text-only private replies. Never a
 *  `transient` answer: the message may have gone out, and the text would be a second one. */
const buttonRefused = (error: unknown) =>
  error instanceof PlatformError &&
  error.kind !== 'transient' &&
  error.detail.code === 100 &&
  /template|only support text/i.test(error.detail.message ?? '')

/** The event, while its rule is on, its connection can answer comments, the flag is on and it is recent. */
async function runnable(channel: Channel, eventId: string, now: Date) {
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
      laneRefusals: replyLane.refusals,
    })
    .from(replyEvent)
    .innerJoin(replyRule, eq(replyRule.id, replyEvent.ruleId))
    .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .leftJoin(replyLane, eq(replyLane.key, sql`${laneKey(channel, '')} || ${socialAccount.platformAccountId}`))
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

/** A send that waits in its lane's queue, rather than fails: without a slot (`waiting_limit`, still `none`), or refused
 *  by Instagram's rate limit (`waiting_provider_limit`), which record() puts back to `none`. `at`: when it was called
 *  (a Workflow from before the queue recorded none). `aside`: it was refused so often that others go first until then. */
type Waiting = { state: 'waiting'; until: number; code: 'waiting_limit' } | { state: 'waiting'; until: number; code: 'waiting_provider_limit'; refusals?: number; aside?: number }

/** `claim`: when the send was claimed. A Workflow can retry record() after its first try did commit, and by then the
 *  queue may have claimed the send again: that attempt isn't this outcome's to settle. A Workflow from before the queue
 *  recorded none. */
type Claimed = (SendOutcome | Waiting) & { claim?: number }

type Row = NonNullable<Awaited<ReturnType<typeof runnable>>>
type Write = { state: ReplySendState; code: ReplyFailure | null }
type Until = Date | SQL | null

/** The three sends a matched comment can get (the public reply; the private message, one per comment; Ask first's link,
 *  to the id the tap came from), the columns each one writes, its window and what it sends. Each `call`
 *  builds its text from the rule now, with the sign-off when `watermark`, so a message carries it once. */
const SENDS = {
  reply: {
    state: replyEvent.replyState,
    claim: replyEvent.replyWaitUntil,
    current: (e: Row['event']) => ({ state: e.replyState, code: e.failureCode }),
    // Public replies stop with the 30-day retention.
    deadline: (row: Row) => row.event.receivedAt.getTime() + REPLY_RETENTION_MS,
    lateCode: 'rate_limited',
    ready: (row: Row) => row.publicReplies.length > 0,
    write: (v: Write) => ({ replyState: v.state, failureCode: v.code }),
    aside: (until: Until) => ({ replyWaitUntil: until }),
    sent: (o: Sent) => ({ replyState: 'sent' as const, replyCommentId: o.messageId, failureCode: null }),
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
    state: replyEvent.dmState,
    claim: replyEvent.dmWaitUntil,
    current: (e: Row['event']) => ({ state: e.dmState, code: e.dmFailureCode }),
    // Instagram allows a private reply only within 7 days of the comment.
    deadline: (row: Row) => row.event.receivedAt.getTime() + PRIVATE_REPLY_WINDOW_MS,
    lateCode: 'window_closed',
    ready: (row: Row) => Boolean(row.dmText),
    write: (v: Write) => ({ dmState: v.state, dmFailureCode: v.code }),
    aside: (until: Until) => ({ dmWaitUntil: until }),
    sent: (o: Sent) => ({
      dmState: 'sent' as const,
      dmMessageId: o.messageId,
      dmRecipientId: o.recipientId ?? null,
      dmFailureCode: null,
      // Ask first: the link now waits for the tap, or it already went out as text.
      ...(o.askFirst === 'button' ? { linkState: 'none' as const } : {}),
      ...(o.askFirst === 'sent_as_text' ? { linkState: 'skipped' as const, linkFailureCode: 'sent_as_text' as const } : {}),
    }),
    call: async (row: Row, token: string, watermark: boolean, refused: (error: unknown) => Promise<void>): Promise<Sent> => {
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
        await refused(error)
        // A refusal left the one private reply unused: the link goes out in it, as text.
        const sent = await metaPrivateReply(token, igId, event.commentId, privateReplyText(row.linkDmText!, row.linkUrl, watermark))
        return { state: 'sent', ...sent, askFirst: 'sent_as_text' }
      }
    },
  },
  link: {
    state: replyEvent.linkState,
    claim: replyEvent.linkWaitUntil,
    current: (e: Row['event']) => ({ state: e.linkState, code: e.linkFailureCode }),
    // Instagram's messaging window: 24 hours from the tap.
    deadline: (row: Row) => (row.event.tappedAt?.getTime() ?? 0) + POSTBACK_REPLY_WINDOW_MS,
    lateCode: 'window_closed',
    ready: (row: Row) => row.dmMode === 'button' && Boolean(row.linkDmText && row.linkUrl && row.linkButtonLabel),
    write: (v: Write) => ({ linkState: v.state, linkFailureCode: v.code }),
    aside: (until: Until) => ({ linkWaitUntil: until }),
    sent: (o: Sent) => ({ linkState: 'sent' as const, linkMessageId: o.messageId, linkFailureCode: null }),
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
} as const satisfies Record<Channel, unknown>
type Sent = Extract<SendOutcome, { state: 'sent' }>

/**
 * One send, at most once: it checks the rule, the connection and the window, takes a slot in its lane (or joins the
 * queue), claims the send (`none` to `calling`) and makes the one call. It returns what happened rather than writing it,
 * so a D1 error after Instagram answered can't turn a send that went out into `uncertain`: record() writes it, in a step
 * the Workflow retries.
 */
export async function send(channel: Channel, eventId: string, now = Date.now(), queued = false): Promise<Claimed> {
  const c = SENDS[channel]
  let attempt = 1
  /** How long the person has waited, once the event is read. */
  let waited: number | null = null
  // A link is only ever claimed or failed once tapped: before that it is waiting for the person, not for us.
  const pending = and(eq(replyEvent.id, eventId), eq(c.state, 'none'), channel === 'link' ? isNotNull(replyEvent.tappedAt) : undefined)
  type Ids = { ruleId: string; connectionId: string }
  const trace = (level: LogLevel, outcome: string, { ruleId, connectionId }: Ids, extra: LogFields) =>
    log(level, `Auto-reply ${outcome}`, {
      reply_event_id: eventId,
      rule_id: ruleId,
      connection_id: connectionId,
      channel: channelName(channel),
      attempt,
      outcome,
      queued,
      waited_ms: waited,
      ...extra,
    })
  const fail = async (code: ReplyFailure) => {
    const [owners, [ended]] = await db.batch([
      sendOwners(pending),
      db
        .update(replyEvent)
        .set(c.write({ state: 'failed', code }))
        .where(pending)
        .returning({ ruleId: replyEvent.ruleId, connectionId: replyEvent.connectionId }),
    ])
    captureSends(owners, 'failed')
    // Instagram was never asked, so there is no answer of its to log.
    if (ended) trace('warn', 'failed', ended, { failure_code: code, failure_class: code === 'access_ended' ? 'permission' : 'permanent' })
    return { state: 'skipped' } as const
  }
  const row = await runnable(channel, eventId, new Date(now))
  // The link waits for its tap; until then there is nothing to send, or to fail.
  if (channel === 'link' && row && !(row.event.tappedAt && row.event.postbackSenderId)) return { state: 'skipped' }
  if (!row || !c.ready(row)) return fail('access_ended')
  const current = c.current(row.event)
  if (current.state !== 'none') return { state: 'skipped' }
  const { event, igId } = row
  const since = channel === 'link' ? event.tappedAt! : event.receivedAt
  waited = now - since.getTime()
  const refusals = row.laneRefusals ?? 0
  if (current.code === 'waiting_provider_limit') attempt = refusals + 1
  const deadline = c.deadline(row)
  if (now >= deadline) {
    // The person never got it, because the line was too slow.
    captureProblem('AutoReplyExpiredInLine', 'workflow', { reply_event_id: eventId, channel: channelName(channel) })
    return fail(c.lateCode)
  }
  // Asked before the claim, so a failed read leaves the send `none` for the recovery sweep, never `uncertain`. A lapsed
  // plan signs again; it never stops the send.
  const watermark = row.watermark || !(await canRemoveReplyWatermark(row.brandId, now))
  const slot = await takeReplySlot(channel, igId, now, { id: eventId, since, queued })
  if (!slot.ok) {
    if (current.code === null) {
      await db.update(replyEvent).set(c.write({ state: 'none', code: 'waiting_limit' })).where(pending)
      trace('info', 'waiting', event, { failure_code: 'waiting_limit', retry_at: new Date(slot.retryAt).toISOString() })
    }
    return { state: 'waiting', until: slot.retryAt, code: 'waiting_limit' }
  }
  // Read before the claim too: Instagram isn't asked yet, so a failed read must leave the send `none`.
  const grant = await connectionGrant(row.event.connectionId as ConnectionId)
  if (!grant) return fail('access_ended')
  const claimed = await db
    .update(replyEvent)
    .set({ ...c.write({ state: 'calling', code: null }), ...c.aside(new Date(now)) })
    .where(pending)
    .returning({ id: replyEvent.id })
  if (!claimed.length) return { state: 'skipped' }
  // What this call sent, or what a person wrote: never in a log, even when Instagram quotes it back.
  const sent = {
    token: grant.accessToken,
    texts: [event.commentText, event.commenterUsername, row.dmText, row.dmButtonLabel, row.linkDmText, row.linkButtonLabel, ...row.publicReplies],
  }
  const called = Date.now()
  try {
    const done = await c.call(row, grant.accessToken, watermark, async (error) => {
      trace('warn', 'button refused', event, platformError(error, sent))
      // The text that follows is a second call. Failing to count it must not stop it.
      await countReplyCall(channel, igId, now).catch(() => undefined)
    })
    trace('info', 'sent', event, { duration_ms: Date.now() - called })
    return { ...done, claim: now }
  } catch (error) {
    // Only a fault of ours: a platform's answer is an ExpectedError.
    captureServerException(error, 'workflow', { reply_event_id: eventId, channel: channelName(channel) })
    const { failureClass, ...failure } = channel === 'reply' ? sendFailure(error) : messageFailure(error)
    const why = { failure_class: failureClass, duration_ms: Date.now() - called, ...platformError(error, sent) }
    if (failure.code === 'rate_limited') {
      // A refusal: nothing went out, so trying again can't send twice.
      const until = providerRetryAt(now, refusals)
      // Too late for that and for the sweep that then restarts the queue, it only goes after the others.
      const aside = refusals + 1 >= STEP_ASIDE_AFTER ? (until + 2 * STEP_ASIDE < deadline ? until + STEP_ASIDE : until) : undefined
      trace('warn', 'retrying', event, { failure_code: 'waiting_provider_limit', retry_at: new Date(until).toISOString(), refusals: refusals + 1, steps_aside: aside !== undefined, ...why })
      return { state: 'waiting', until, code: 'waiting_provider_limit', refusals, aside, claim: now }
    }
    trace('error', failure.state, event, { failure_code: failure.code, ...why })
    return { ...failure, claim: now, ...(failure.code === 'reconnect' ? { deadToken: { connectionId: event.connectionId, issuedAt: grant.issuedAt } } : {}) }
  }
}

/**
 * Writes what send() returned on the event it claimed, idempotently, so the Workflow can retry it. A sure answer also
 * settles a row the recovery sweep already called `uncertain`: only this send could have claimed it. A rate limit puts
 * the send back in line and closes its lane until the next try. A refusal that means the grant is gone (190, 10) marks the
 * connection for reconnecting in the same batch, and only while it still holds that token, so a reconnect meanwhile is
 * left alone.
 */
export async function record(channel: Channel, eventId: string, outcome: Claimed) {
  if (outcome.state === 'skipped' || (outcome.state === 'waiting' && outcome.code === 'waiting_limit')) return
  const c = SENDS[channel]
  // A refusal is a sure answer, so it settles a row the sweep called `uncertain`.
  const mine = and(eq(replyEvent.id, eventId), outcome.claim ? eq(c.claim, new Date(outcome.claim)) : isNull(c.claim), inArray(c.state, outcome.state === 'uncertain' ? ['calling'] : ['calling', 'uncertain']))
  const igId = await accountOf(eventId)
  if (outcome.state === 'waiting') {
    if (!igId) return
    const { until, aside, refusals = 0 } = outcome
    await db.batch([
      refuseLane(channel, igId, until, refusals, mine),
      db
        .update(replyEvent)
        .set({ ...c.write({ state: 'none', code: outcome.code }), ...c.aside(aside ? stepAside(channel, igId, aside, Date.now()) : null) })
        .where(mine),
    ])
    return
  }
  const write = db
    .update(replyEvent)
    .set(outcome.state === 'sent' ? c.sent(outcome) : c.write({ state: outcome.state, code: outcome.code }))
    .where(mine)
  // Only a send still `calling` ends here: the sweep has already reported one it called `uncertain`.
  const ending = sendOwners(and(mine, eq(c.state, 'calling')))
  const status = outcome.state === 'sent' ? 'sent' : 'failed'
  if (outcome.state !== 'sent' && outcome.deadToken) {
    const [owners, , revoked] = await db.batch([ending, write, markTokenDead(outcome.deadToken.connectionId as ConnectionId, outcome.deadToken.issuedAt)])
    captureSends(owners, status)
    captureTokenRevoked(revoked)
  } else {
    const [owners] = await db.batch([ending, write])
    captureSends(owners, status)
  }
  if (outcome.state !== 'uncertain' && igId) await clearRefusals(channel, igId)
}

/** The Instagram account an event is on. */
export const accountOf = async (eventId: string) =>
  (
    await db
      .select({ igId: socialAccount.platformAccountId })
      .from(replyEvent)
      .innerJoin(socialConnection, eq(socialConnection.id, replyEvent.connectionId))
      .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
      .where(eq(replyEvent.id, eventId))
      .get()
  )?.igId

/** Takes a send whose attempt broke before Instagram was asked out of line for a while, so the ones behind it go. */
export const setAside = (channel: Channel, eventId: string, until: number) =>
  db
    .update(replyEvent)
    .set({ ...SENDS[channel].write({ state: 'none', code: 'waiting_limit' }), ...SENDS[channel].aside(new Date(until)) })
    .where(and(eq(replyEvent.id, eventId), eq(SENDS[channel].state, 'none')))

export type { Waiting }
