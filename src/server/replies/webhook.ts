// Instagram webhook deliveries (docs/design/auto-replies.md, "Webhook"): parse, drop loops, match, record, and start a
// send. The route (src/routes/api/webhooks/instagram.ts, webhook-route.ts) verifies the request first. Comment text and
// usernames are stored, never logged.
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { platformId, selectReplyRule } from '#/lib/replies'
import { db } from '#/server/db/client'
import { replyEvent, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { repliesGranted } from './eligible'
import { startReplyJob } from './workflow'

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
const comment = z.object({
  id: platformId,
  text: z.string().max(5000),
  // Meta may send null for either.
  parent_id: platformId.nullish(),
  from: z.object({ id: platformId, username: z.string().max(100).nullish() }),
  media: z.object({ id: platformId }),
})

export type InstagramComment = { accountId: string } & z.infer<typeof comment>

/** The comments in a verified delivery, minus the ones never answered: the account's own, and every reply (which
 *  includes our public replies). Anything else in the delivery, such as plain messages, is ignored and never stored. */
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
  return { comments }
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
    .orderBy(asc(socialConnection.createdAt), asc(socialConnection.id))
  // shortcut: one brand answers an account's comments; the activation guard that makes it the only one comes with the
  // limits. Until then the oldest connection with active rules wins, deterministically.
  const first = rows[0]?.rule.connectionId
  return rows.map((r) => r.rule).filter((r) => r.connectionId === first)
}

/**
 * Records each comment a rule matches and starts its send. The insert is the claim: a replayed delivery or a second
 * comment by the same person on the same post inserts nothing, and a comment id we created ourselves never matches.
 * A Workflow that fails to start is restarted by the recovery sweep. Returns how many were queued.
 */
export async function queueComments(comments: InstagramComment[], now = new Date()) {
  let queued = 0
  const rulesFor = new Map<string, Awaited<ReturnType<typeof candidateRules>>>()
  for (const c of comments) {
    let rules = rulesFor.get(c.accountId)
    if (!rules) {
      rules = await candidateRules(c.accountId)
      rulesFor.set(c.accountId, rules)
    }
    const rule = selectReplyRule(c.media.id, c.text, rules)
    if (!rule) continue
    // Our own public reply arrives as a comment too; it is never answered.
    const ours = await db
      .select({ id: replyEvent.id })
      .from(replyEvent)
      .where(and(eq(replyEvent.connectionId, rule.connectionId), eq(replyEvent.replyCommentId, c.id)))
      .get()
    if (ours) continue
    const id = crypto.randomUUID()
    const [inserted] = await db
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
      .returning({ id: replyEvent.id })
    if (!inserted) continue
    queued++
    await startReplyJob(id).catch((error: unknown) => console.error('Could not start a reply', String(error)))
  }
  return queued
}
