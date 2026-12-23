// Instagram webhook deliveries (docs/design/auto-replies.md, "Webhook"): parse, drop loops, match, record, and start a
// send. The route (src/routes/api/webhooks/instagram.ts, webhook-route.ts) verifies the request first. Comment text and
// usernames are stored, never logged.
import { and, asc, eq, exists, gte, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { matchRule, platformId, POSTBACK_REPLY_WINDOW_MS, REPLY_RETENTION_MS, selectReplyRule, type ReplyTrigger } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { errorCode, log } from '#/server/log'
import { captureServerException } from '#/server/posthog'
import { repliesGranted } from './eligible'
import { resolveNextPosts } from './next-post'
import { verifyReplyPostback } from './postback'
import { captureSends, sendOwners } from './send'
import { startLinkJob, startReplyJob } from './workflow'

const envelope = z.object({
  object: z.literal('instagram'),
  entry: z.array(
    z.object({
      // Unified Login: the Instagram professional account's id, social_account.platform_account_id.
      id: platformId,
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })).optional(),
      messaging: z.array(z.unknown()).optional(),
    }),
  ),
})
const comment = z
  .object({
    // Instagram Login names the comment `id`; Unified Login (Facebook Login for Business) names it `comment_id`.
    id: platformId.nullish(),
    comment_id: platformId.nullish(),
    text: z.string().max(5000),
    // Meta may send null for either.
    parent_id: platformId.nullish(),
    from: z.object({ id: platformId, username: z.string().max(100).nullish() }),
    media: z.object({ id: platformId }),
  })
  // One comment id from here on, `id` first when both come.
  .transform(({ id, comment_id, ...rest }, ctx) => {
    const commentId = id ?? comment_id
    if (!commentId) {
      ctx.addIssue({ code: 'custom', message: 'A comment needs an id' })
      return z.NEVER
    }
    return { ...rest, id: commentId }
  })

type InstagramComment = { accountId: string } & z.output<typeof comment>

// Ask first's button tap. recipient.id is the professional account when Meta sends it; its absence or an odd shape never
// drops the tap.
const postback = z.object({
  sender: z.object({ id: platformId }),
  recipient: z.object({ id: platformId }).optional().catch(undefined),
  // A number, or a numeric string as some subscriptions send it; anything else (null included) means "now".
  timestamp: z
    .union([z.number(), z.string().regex(/^\d{1,16}$/).transform(Number)])
    .pipe(z.number().int().positive())
    .optional()
    .catch(undefined),
  postback: z.object({ mid: z.string().min(1).max(512), payload: z.string().max(256) }),
})

type InstagramTap = { accountId: string; senderId: string; recipientId?: string; timestamp?: number; mid: string; payload: string }

function parseTap(accountId: string, value: unknown): InstagramTap[] {
  const parsed = postback.safeParse(value)
  // The account's own echo is never a tap.
  if (!parsed.success || parsed.data.sender.id === accountId) return []
  const { sender, recipient, timestamp, postback: p } = parsed.data
  return [{ accountId, senderId: sender.id, recipientId: recipient?.id, timestamp, mid: p.mid, payload: p.payload }]
}

/** The comments in a verified delivery, minus the ones never answered: the account's own, and every reply (which
 *  includes our public replies), and Ask first's button taps. Anything else in the delivery, such as plain messages, is
 *  ignored and never stored. */
export function parseInstagramDelivery(body: unknown) {
  const { entry } = envelope.parse(body)
  const comments = entry.flatMap((e) =>
    (e.changes ?? []).flatMap((change): InstagramComment[] => {
      if (change.field !== 'comments') return []
      const parsed = comment.safeParse(change.value)
      if (!parsed.success || parsed.data.parent_id || parsed.data.from.id === e.id) return []
      return [{ accountId: e.id, ...parsed.data }]
    }),
  )
  // A tap arrives in `messaging[]`, or, on some subscriptions, as a `messaging_postbacks` change.
  const taps = entry.flatMap((e) => [
    ...(e.messaging ?? []).flatMap((m) => parseTap(e.id, m)),
    ...(e.changes ?? []).flatMap((change) => (change.field === 'messaging_postbacks' ? parseTap(e.id, change.value) : [])),
  ])
  return { comments, taps }
}

/** The active rules that can answer the account's comments, on its first connection that has any. */
async function candidateRules(accountId: string) {
  const rows = await db
    .select({ rule: replyRule })
    .from(replyRule)
    .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(
      and(
        eq(socialAccount.platform, 'instagram'),
        eq(socialAccount.platformAccountId, accountId),
        eq(replyRule.status, 'active'),
        repliesGranted(),
      ),
    )
    // Rules oldest first, as selectReplyRule takes them.
    .orderBy(asc(socialConnection.createdAt), asc(socialConnection.id), asc(replyRule.createdAt), asc(replyRule.id))
  // One brand answers an account's comments (account_taken in rules.ts). Should two get active rules at the same moment,
  // the oldest connection answers, so a person never gets two answers.
  const first = rows[0]?.rule.connectionId
  return rows.map((r) => r.rule).filter((r) => r.connectionId === first)
}

/**
 * SQL: something already answered this comment on this Instagram account, through any brand's connection and even if its
 * rule was deleted since; or the comment is our own public reply; or, for an Any comment rule, the person already got an
 * answer on that post.
 */
function alreadyAnswered(c: InstagramComment, rule: { connectionId: string; trigger: ReplyTrigger }, eventId: string) {
  const sameAccount = sql`(SELECT c2.id FROM social_connection c1 JOIN social_connection c2 ON c2.social_account_id = c1.social_account_id WHERE c1.id = ${rule.connectionId})`
  const person = sql`a.media_id = ${c.media.id} AND a.commenter_id = ${c.from.id}`
  // One EXISTS for each, so each uses its index.
  const event = (match: SQL) => sql`EXISTS (SELECT 1 FROM reply_event a WHERE a.connection_id IN ${sameAccount} AND ${match} AND a.id <> ${eventId})`
  const deleted = (match: SQL) => sql`EXISTS (SELECT 1 FROM reply_answered a WHERE a.connection_id IN ${sameAccount} AND ${match})`
  const comment = sql`a.comment_id = ${c.id}`
  const checks = [event(comment), event(sql`a.reply_comment_id = ${c.id}`), deleted(comment)]
  if (rule.trigger === 'any_comment') checks.push(event(person), deleted(person))
  return or(...checks)
}

/**
 * Records each comment a rule matches and starts its send. The insert is the claim: a replayed delivery, or a person's
 * second comment on a post for the same rule, inserts nothing. A second keyword's rule does answer them; an Any comment
 * rule only answers a person nothing answered on that post yet. A comment id we created ourselves never matches.
 * A Workflow that fails to start is restarted by the recovery sweep. Returns how many were queued. When Instagram can't
 * say which post is next for one comment, it still queues the others, then throws, so Meta delivers them all again.
 */
export async function queueComments(comments: InstagramComment[], now = new Date()) {
  let queued = 0
  let unresolved: unknown
  const rulesFor = new Map<string, Awaited<ReturnType<typeof candidateRules>>>()
  for (const c of comments) {
    let rules = rulesFor.get(c.accountId)
    if (!rules) {
      rules = await candidateRules(c.accountId)
      rulesFor.set(c.accountId, rules)
    }
    const waiting = rules.find((r) => r.target === 'next_post' && matchRule(c.text, r).matched)
    if (waiting) {
      try {
        await resolveNextPosts(waiting.connectionId, c.media.id)
      } catch (error) {
        unresolved = error
        continue
      }
      // Read again even when nothing changed here: another delivery may have given the rule its post just now.
      rules = await candidateRules(c.accountId)
      rulesFor.set(c.accountId, rules)
    }
    const rule = selectReplyRule(c.media.id, c.text, rules)
    if (!rule) continue
    const id = crypto.randomUUID()
    // One transaction: a comment already answered, or whose rule is being deleted right now, never keeps its event.
    const [[inserted], [undone]] = await db.batch([
      db
        .insert(replyEvent)
        .values({
          id,
          brandId: rule.brandId,
          connectionId: rule.connectionId,
          ruleId: rule.id,
          commentId: c.id,
          mediaId: c.media.id,
          commenterId: c.from.id,
          commenterUsername: c.from.username || null,
          commentText: [...c.text].slice(0, 300).join(''),
          receivedAt: now,
          // A message-only rule has no public reply to send.
          replyState: rule.publicReplies.length ? 'none' : 'skipped',
          dmState: rule.dmText ? 'none' : null,
        })
        .onConflictDoNothing()
        .returning({ id: replyEvent.id }),
      db.delete(replyEvent).where(and(eq(replyEvent.id, id), alreadyAnswered(c, rule, id))).returning({ id: replyEvent.id }),
    ])
    if (!inserted || undone) continue
    queued++
    // The sweep starts it again.
    await startReplyJob(id).catch((error: unknown) => {
      log('error', 'Auto-reply could not start', { reply_event_id: id, rule_id: rule.id, connection_id: rule.connectionId, ...errorCode(error) })
      captureServerException(error, 'worker', { reply_event_id: id })
    })
  }
  if (unresolved) throw unresolved
  return queued
}

/** How long an early tap asks Meta to retry with 500 before dropping cleanly. */
const TAP_RETRY_WINDOW_MS = 2 * 60_000

/** Thrown when a tap names an event whose button message is still being recorded: the route answers 500, so Meta
 *  delivers the tap again once it can be matched. */
class TapTooEarly extends Error {}

/**
 * Claims each tap on an Ask first button once and starts its link. The payload must be signed for the account the tap
 * reached, and its event must have sent the button message (or still be `calling`/`uncertain`, where the signed tap
 * itself proves the button went out), be within 30 days, with the rule still Ask first and the connection able to
 * answer. Once `dm_state` is `sent`, the tap must be the sent message's, by id, or (when Instagram reports a different
 * id) come from the person the message went to, to the account that sent it. The link goes to
 * the tap's sender within 24 hours of the tap. Returns how many were claimed.
 */
export async function queueTaps(taps: InstagramTap[], now = Date.now()) {
  let queued = 0
  for (const tap of taps) {
    const eventId = await verifyReplyPostback(tap.accountId, tap.payload)
    if (!eventId) continue
    // Seconds or milliseconds; never later than now.
    const at = tap.timestamp ?? now
    const tappedAt = Math.min(now, at < 1e12 ? at * 1000 : at)
    if (tappedAt + POSTBACK_REPLY_WINDOW_MS <= now) continue
    const eligible = and(
      eq(replyEvent.id, eventId),
      isNull(replyEvent.tappedAt),
      gte(replyEvent.receivedAt, new Date(now - REPLY_RETENTION_MS)),
      exists(
        db
          .select({ one: sql`1` })
          .from(replyRule)
          .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
          .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
          .where(
            and(
              eq(replyRule.id, replyEvent.ruleId),
              eq(replyRule.connectionId, replyEvent.connectionId),
              eq(replyRule.status, 'active'),
              eq(replyRule.dmMode, 'button'),
              eq(socialAccount.platformAccountId, tap.accountId),
              repliesGranted(),
            ),
          ),
      ),
    )
    const confirmed = and(
      eq(replyEvent.linkState, 'none'),
      eq(replyEvent.dmState, 'sent'),
      isNotNull(replyEvent.dmMessageId),
      or(
        eq(replyEvent.dmMessageId, tap.mid),
        tap.recipientId === tap.accountId ? eq(replyEvent.dmRecipientId, tap.senderId) : undefined,
      ),
    )
    // A valid signed postback for an event whose button DM is still `calling` or ended `uncertain` proves the button
    // went out; promote the DM to `sent` and claim the tap instead of dropping it or looping 500s.
    const provenInFlight = and(
      or(isNull(replyEvent.linkState), eq(replyEvent.linkState, 'none')),
      or(eq(replyEvent.dmState, 'calling'), eq(replyEvent.dmState, 'uncertain')),
    )
    const [proven, [claimed]] = await db.batch([
      sendOwners(and(eligible, provenInFlight, eq(replyEvent.dmState, 'calling'))),
      db
        .update(replyEvent)
        .set({
          dmState: 'sent',
          dmFailureCode: null,
          dmMessageId: sql`COALESCE(${replyEvent.dmMessageId}, ${tap.mid})`,
          dmRecipientId: sql`COALESCE(${replyEvent.dmRecipientId}, ${tap.senderId})`,
          linkState: 'none',
          tappedAt: new Date(tappedAt),
          postbackSenderId: tap.senderId,
        })
        .where(and(eligible, or(confirmed, provenInFlight)))
        .returning({ id: replyEvent.id }),
    ])
    captureSends(proven, 'sent')
    if (!claimed) {
      if (now - tappedAt < TAP_RETRY_WINDOW_MS) {
        const recording = await db
          .select({ id: replyEvent.id })
          .from(replyEvent)
          .where(and(eligible, or(eq(replyEvent.dmState, 'none'), confirmed)))
          .get()
        if (recording) throw new TapTooEarly()
      }
      continue
    }
    queued++
    await startLinkJob(eventId).catch((error: unknown) => {
      log('error', 'Auto-reply could not start', { reply_event_id: eventId, channel: 'link_message', ...errorCode(error) })
      captureServerException(error, 'worker', { reply_event_id: eventId, channel: 'link_message' })
    })
  }
  return queued
}
