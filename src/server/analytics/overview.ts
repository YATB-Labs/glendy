// The analytics overview: a brand's connected accounts with their newest posts and latest metrics, and the
// post covers stored in R2. Operations take an actor and return typed results; functions.ts and the cover
// route are thin adapters.
import { env } from 'cloudflare:workers'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { blockReason } from '#/lib/carousel'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { viewGranted } from '#/server/social/features'
import { accountAvatarUrl } from '#/server/sync/avatars'
import { brand, post, postMetricSnapshot, socialAccount, socialConnection, videoConversion } from '#/server/db/schema'

type Actor = { userId: string }

// A brand keeps seeing an account's posts until it disconnects it (docs/design/creator-profile-onboarding.md 3.3).
const VISIBLE = ['active', 'needs_reauth', 'revoked'] as const

export const overviewInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  postsPerAccount: z.number().int().min(1).max(100).default(24),
})

export async function brandOverview(actor: Actor, input: z.input<typeof overviewInput>) {
  const { brandId, postsPerAccount } = overviewInput.parse(input)
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false as const, error: 'not_found' as const }

  const accounts = await db
    .select({
      id: socialAccount.id,
      platform: socialAccount.platform,
      handle: socialAccount.handle,
      displayName: socialAccount.displayName,
      avatarKey: socialAccount.avatarKey,
      avatarUpdatedAt: socialAccount.avatarUpdatedAt,
      profileUrl: socialAccount.profileUrl,
      followerCount: socialAccount.followerCount,
      postCount: socialAccount.postCount,
      lastSyncedAt: socialAccount.lastSyncedAt,
      status: socialConnection.status,
      views: viewGranted().mapWith(Boolean),
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, owned.id), inArray(socialConnection.status, VISIBLE)))
    .orderBy(asc(socialConnection.createdAt))

  const latest = db
    .select({ postId: postMetricSnapshot.postId, capturedAt: sql<number>`max(${postMetricSnapshot.capturedAt})`.as('latest') })
    .from(postMetricSnapshot)
    .groupBy(postMetricSnapshot.postId)
    .as('latest')

  const withPosts = await Promise.all(
    accounts.map(async ({ views, avatarKey, avatarUpdatedAt, ...rest }) => {
      const account = { ...rest, avatarUrl: accountAvatarUrl(rest.id, avatarKey, avatarUpdatedAt) }
      // Without "View posts" the brand sees the account, not its posts.
      if (!views) return { ...account, views, posts: [] }
      const posts = await db
        .select({
          id: post.id,
          permalink: post.permalink,
          mediaType: post.mediaType,
          surface: post.surface,
          durationMs: post.durationMs,
          /** YouTube's title. `caption` is then the description. Other platforms show the caption. */
          title: post.title,
          caption: post.caption,
          postedAt: post.postedAt,
          hasCover: sql<boolean>`${post.coverKey} IS NOT NULL`.mapWith(Boolean),
          views: postMetricSnapshot.viewCount,
          likes: postMetricSnapshot.likeCount,
          comments: postMetricSnapshot.commentCount,
          shares: postMetricSnapshot.shareCount,
          saves: postMetricSnapshot.saveCount,
          reach: postMetricSnapshot.reach,
          conversionId: videoConversion.id,
        })
        .from(post)
        .leftJoin(latest, eq(latest.postId, post.id))
        .leftJoin(
          postMetricSnapshot,
          and(eq(postMetricSnapshot.postId, post.id), eq(postMetricSnapshot.capturedAt, latest.capturedAt)),
        )
        // At most one per post: a brand converts a post once (video_conversion_brand_post_unique).
        .leftJoin(videoConversion, and(eq(videoConversion.postId, post.id), eq(videoConversion.brandId, owned.id)))
        .where(eq(post.socialAccountId, account.id))
        .orderBy(desc(post.postedAt), desc(post.id))
        .limit(postsPerAccount)
      // `blocked` says why a post can't become a carousel, as on the /carousels/new picker.
      return { ...account, views, posts: posts.map((p) => ({ ...p, blocked: blockReason(rest.platform, p.mediaType, p.durationMs) })) }
    }),
  )
  return { ok: true as const, brand: { id: owned.id, name: owned.name }, accounts: withPosts }
}

export type BrandOverview = Extract<Awaited<ReturnType<typeof brandOverview>>, { ok: true }>

/** A post's stored cover, if the actor owns a brand that can see the post. */
export async function postCover(actor: Actor, postId: string) {
  const row = await db
    .select({ key: post.coverKey })
    .from(post)
    .innerJoin(socialConnection, eq(socialConnection.socialAccountId, post.socialAccountId))
    .innerJoin(brand, eq(brand.id, socialConnection.brandId))
    .where(and(eq(post.id, postId), eq(brand.ownerUserId, actor.userId), inArray(socialConnection.status, VISIBLE), viewGranted()))
    .get()
  const object = row?.key ? await env.MEDIA.get(row.key) : null
  return object ? { ok: true as const, object } : { ok: false as const, error: 'not_found' as const }
}
