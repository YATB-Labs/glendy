// Writes what a sync reads from a platform: the hub's profile, its posts, and their metric snapshots
// (docs/design/creator-profile-onboarding.md 5.2). Every write is an upsert, so a retried step changes nothing.
import { and, eq, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { accountMetricSnapshot, post, postMetricSnapshot, socialAccount } from '#/server/db/schema'
import { profileColumns } from '#/server/social/connections'
import type { Platform, PlatformPost, PlatformProfile, SocialAccountId } from '#/server/social/types'

export async function saveProfile(accountId: SocialAccountId, profile: PlatformProfile, capturedAt: Date) {
  const counts = {
    followerCount: profile.followerCount,
    followingCount: profile.followingCount,
    likesCount: profile.likesCount,
    postCount: profile.postCount,
  }
  await db.batch([
    db
      .update(socialAccount)
      .set({ ...profileColumns(profile), updatedAt: new Date() })
      .where(eq(socialAccount.id, accountId)),
    db
      .insert(accountMetricSnapshot)
      .values({ socialAccountId: accountId, capturedAt, ...counts })
      .onConflictDoUpdate({ target: [accountMetricSnapshot.socialAccountId, accountMetricSnapshot.capturedAt], set: counts }),
  ])
}

/**
 * Upserts one page of posts and writes each one's snapshot for this sync, in one atomic batch. A post someone pasted
 * by URL before its author connected is the same hub row, so the sync claims it for the account.
 */
export async function savePostPage(accountId: SocialAccountId, platform: Platform, posts: PlatformPost[], capturedAt: Date) {
  const now = new Date()
  const statements = posts.flatMap((p) => {
    const fields = {
      permalink: p.permalink,
      mediaType: p.mediaType,
      surface: p.surface,
      title: p.title,
      caption: p.caption,
      durationMs: p.durationMs,
      width: p.width,
      height: p.height,
      embedUrl: p.embedUrl,
      isAiGenerated: p.isAiGenerated,
      postedAt: p.postedAt,
      coverUrl: p.cover?.url ?? null,
      coverUrlExpiresAt: p.cover?.expiresAt ?? null,
    }
    const m = p.metrics
    return [
      db
        .insert(post)
        .values({ id: crypto.randomUUID(), platform, socialAccountId: accountId, platformPostId: p.platformPostId, ...fields })
        .onConflictDoUpdate({ target: [post.platform, post.platformPostId], set: { ...fields, socialAccountId: accountId, updatedAt: now } }),
      // Selects the post's id, which the upsert above may have just created, so both fit in one batch.
      db
        .insert(postMetricSnapshot)
        .select(
          db
            .select({
              postId: post.id,
              capturedAt: sql`${capturedAt.getTime()}`.as('captured_at'),
              viewCount: sql`${m.viewCount}`.as('view_count'),
              likeCount: sql`${m.likeCount}`.as('like_count'),
              commentCount: sql`${m.commentCount}`.as('comment_count'),
              shareCount: sql`${m.shareCount}`.as('share_count'),
              saveCount: sql`${m.saveCount}`.as('save_count'),
              reach: sql`${m.reach}`.as('reach'),
            })
            .from(post)
            .where(and(eq(post.platform, platform), eq(post.platformPostId, p.platformPostId))),
        )
        .onConflictDoUpdate({ target: [postMetricSnapshot.postId, postMetricSnapshot.capturedAt], set: m }),
    ]
  })
  const [first, ...rest] = statements
  if (first) await db.batch([first, ...rest])
}

export async function markSynced(accountId: SocialAccountId, at = new Date()) {
  await db.update(socialAccount).set({ lastSyncedAt: at }).where(eq(socialAccount.id, accountId))
}

/** What a sync needs to know about the account it imports. */
export async function syncTarget(accountId: SocialAccountId) {
  const row = await db
    .select({ platform: socialAccount.platform, platformAccountId: socialAccount.platformAccountId })
    .from(socialAccount)
    .where(eq(socialAccount.id, accountId))
    .get()
  if (!row) throw new Error(`No social account ${accountId}`)
  return row
}
