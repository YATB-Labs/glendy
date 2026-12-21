// Rules for the next post (docs/design/auto-replies.md, "Next post"): each waits for the first post published after it was
// made, then becomes a rule for that post. Resolved when a comment arrives and before a new next-post rule is saved.
import { and, asc, eq, lte } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { post, replyRule, socialAccount, socialConnection } from '#/server/db/schema'
import { viewGranted } from '#/server/social/features'
import { metaRecentMedia } from '#/server/social/meta'
import { connectionGrant } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'

export const isUnique = (error: unknown) => /UNIQUE constraint failed/.test(String((error as Error)?.cause ?? error))

/**
 * Gives the connection's waiting rules their post, if it is out. `mediaId`: the post a comment came in on; one already
 * imported and older than every waiting rule needs no call to Instagram. Returns whether any rule changed. Throws only
 * when Instagram didn't answer, so the webhook is delivered again; a refusal leaves the rules waiting.
 */
export async function resolveNextPosts(connectionId: string, mediaId?: string) {
  const waiting = await db
    .select({ id: replyRule.id, createdAt: replyRule.createdAt, igId: socialAccount.platformAccountId, accountId: socialAccount.id })
    .from(replyRule)
    .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(replyRule.connectionId, connectionId), eq(replyRule.target, 'next_post'), eq(replyRule.status, 'active'), viewGranted()))
    .orderBy(asc(replyRule.createdAt), asc(replyRule.id))
  if (!waiting.length) return false
  const { accountId, igId, createdAt } = waiting[0]
  if (mediaId) {
    const older = await db
      .select({ id: post.id })
      .from(post)
      .where(and(eq(post.socialAccountId, accountId), eq(post.platform, 'instagram'), eq(post.platformPostId, mediaId), lte(post.postedAt, createdAt)))
      .get()
    if (older) return false
  }
  const grant = await connectionGrant(connectionId as ConnectionId)
  if (!grant) return false
  let media: Awaited<ReturnType<typeof metaRecentMedia>>
  try {
    media = await metaRecentMedia(grant.accessToken, igId)
  } catch (error) {
    if (error instanceof PlatformError && error.kind !== 'transient') return false
    throw error
  }
  let changed = false
  for (const rule of waiting) {
    // shortcut: only the newest page, so a rule nobody commented for through a whole page of posts takes that page's
    // oldest; page back if it matters.
    const next = media.filter((m) => m.postedAt > rule.createdAt).at(-1)
    if (!next) continue
    const still = and(eq(replyRule.id, rule.id), eq(replyRule.target, 'next_post'))
    try {
      await db.update(replyRule).set({ target: 'post', mediaId: next.mediaId }).where(still)
    } catch (error) {
      if (!isUnique(error)) throw error
      // The post got its own Any comment rule meanwhile. That one answers; this one could never.
      await db.update(replyRule).set({ status: 'paused' }).where(still)
    }
    changed = true
  }
  return changed
}
