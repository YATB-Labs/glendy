// Rules for the next post (docs/design/auto-replies.md, "Next post"): each waits for the first post published after it was
// made, then becomes a rule for that post. Resolved when a comment arrives and before a new next-post rule is saved.
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { post, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { viewGranted } from '#/server/social/features'
import { metaMediaSince } from '#/server/social/meta'
import { connectionGrant } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'
import { isUnique, keywordClash } from './overlap'

/**
 * Gives the connection's waiting rules their post, if it is out. `mediaId`: the post a comment came in on; one already
 * imported and older than every waiting rule needs no call to Instagram. A post whose own rules already have the same
 * keyword, or answer any comment, is passed over: those answer there, and the waiting rule takes the post after it.
 * Throws only when Instagram didn't answer or is limiting calls, so the webhook is delivered again; a refusal leaves
 * the rules waiting.
 */
export async function resolveNextPosts(connectionId: string, mediaId?: string) {
  const waiting = await db
    .select({ id: replyRule.id, keywords: replyRule.keywords, createdAt: replyRule.createdAt, igId: socialAccount.platformAccountId, accountId: socialAccount.id })
    .from(replyRule)
    .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(replyRule.connectionId, connectionId), eq(replyRule.target, 'next_post'), eq(replyRule.status, 'active'), viewGranted()))
    .orderBy(asc(replyRule.createdAt), asc(replyRule.id))
  if (!waiting.length) return
  const { accountId, igId, createdAt } = waiting[0]
  if (mediaId) {
    const older = await db
      .select({ id: post.id })
      .from(post)
      .where(and(eq(post.socialAccountId, accountId), eq(post.platform, 'instagram'), eq(post.platformPostId, mediaId), lte(post.postedAt, createdAt)))
      .get()
    if (older) return
  }
  const grant = await connectionGrant(connectionId as ConnectionId)
  if (!grant) return
  let media: Awaited<ReturnType<typeof metaMediaSince>>
  try {
    media = await metaMediaSince(grant.accessToken, igId, createdAt)
  } catch (error) {
    if (error instanceof PlatformError && error.kind !== 'transient' && error.kind !== 'rate_limited') return
    throw error
  }
  for (const { id, keywords, createdAt: since } of waiting) {
    const still = and(eq(replyRule.id, id), eq(replyRule.target, 'next_post'))
    for (const { mediaId: next, postedAt } of media.filter((m) => m.postedAt > since)) {
      const scope = { connectionId, target: 'post' as const, mediaId: next }
      try {
        const bound = await db
          .update(replyRule)
          .set({ target: scope.target, mediaId: next })
          .where(and(still, sql`NOT ${keywordClash(scope, id, keywords)}`))
          .returning({ id: replyRule.id })
        if (bound.length) break
      } catch (error) {
        if (!isUnique(error)) throw error
      }
      // Passed over: it waits for the post after this one from now on.
      await db.update(replyRule).set({ createdAt: postedAt }).where(still)
    }
  }
}
