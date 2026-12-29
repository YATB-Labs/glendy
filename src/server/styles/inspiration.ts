// Inspiration carousels: TikTok or Instagram carousels a creator links to a style. Each link is a spoke of the post
// hub, so a post pasted by any user is scraped once and shared; its processing decides whether it is ready.
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { PostError } from '#/lib/carousel'
import { inspirationState, MAX_CAROUSELS, type InspirationState } from '#/lib/styles'
import { memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, carouselStyle, carouselStylePost, post, postAsset, socialAccount } from '#/server/db/schema'
import { processPost } from '#/server/posts/process'
import { resolvePostUrl } from '#/server/posts/url'
import type { Platform } from '#/server/social/types'
import { ownedStyle, touch } from './styles'

type Actor = { userId: string }

export type InspirationCarouselView = {
  postId: string
  platform: Platform
  permalink: string
  author: string | null
  caption: string | null
  state: InspirationState
  /** What the scrape found, so a client can say why a post isn't a carousel. Null until scraped. */
  mediaType: (typeof post.$inferSelect)['mediaType']
  /** Why the download failed, when `state` is failed. */
  errorCode: PostError | null
  /** The carousel's image slides in order, once downloaded. */
  slides: { assetId: string }[]
  addedAt: Date
}

/** The style's inspiration carousels, oldest first, or one of them. */
export async function inspirationCarousels(styleId: string, postId?: string): Promise<InspirationCarouselView[]> {
  const rows = await db
    .select({
      postId: post.id,
      platform: post.platform,
      permalink: post.permalink,
      authorHandle: post.authorHandle,
      accountHandle: socialAccount.handle,
      caption: post.caption,
      processStatus: post.processStatus,
      mediaType: post.mediaType,
      errorCode: post.processErrorCode,
      addedAt: carouselStylePost.createdAt,
    })
    .from(carouselStylePost)
    .innerJoin(post, eq(post.id, carouselStylePost.postId))
    .leftJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(and(eq(carouselStylePost.styleId, styleId), postId ? eq(carouselStylePost.postId, postId) : undefined))
    .orderBy(asc(carouselStylePost.createdAt), asc(post.id))
  if (!rows.length) return []
  // shortcut: only image slides; an Instagram carousel's video slides are left out until a slide can be a video.
  const slides = await db
    .select({ postId: postAsset.postId, assetId: postAsset.id })
    .from(postAsset)
    .where(and(inArray(postAsset.postId, rows.map((r) => r.postId)), eq(postAsset.role, 'image')))
    .orderBy(asc(postAsset.ordinal))
  return rows.map(({ authorHandle, accountHandle, processStatus, mediaType, errorCode, ...row }) => {
    const state = inspirationState({ processStatus, mediaType })
    return {
      ...row,
      author: authorHandle ?? accountHandle,
      state,
      mediaType,
      errorCode: state === 'failed' ? errorCode : null,
      slides: state === 'ready' ? slides.filter((s) => s.postId === row.postId).map(({ assetId }) => ({ assetId })) : [],
    }
  })
}

export const addInspirationCarouselInput = z.object({ styleId: z.string().min(1), url: z.string().trim().min(1).max(2048) })

/**
 * Links a post to a style by its URL and starts downloading it. Idempotent: the same post twice is one link, and a
 * post anyone pasted before is not scraped again.
 */
export async function addInspirationCarousel(
  actor: Actor,
  input: z.infer<typeof addInspirationCarouselInput>,
): Promise<
  | { ok: true; carousel: InspirationCarouselView; created: boolean }
  | { ok: false; error: 'not_found' | 'unsupported_url' | 'too_many_carousels' }
> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: false, error: 'not_found' }
  const ref = await resolvePostUrl(input.url)
  if (!ref) return { ok: false, error: 'unsupported_url' }

  await db.insert(post).values({ id: crypto.randomUUID(), ...ref }).onConflictDoNothing()
  const hub = await db
    .select({ id: post.id })
    .from(post)
    .where(and(eq(post.platform, ref.platform), eq(post.platformPostId, ref.platformPostId)))
    .get()
  if (!hub) return { ok: false, error: 'not_found' }

  const linkCount = sql<number>`(select count(*) from ${carouselStylePost} where ${carouselStylePost.styleId} = ${owned.id})`
  const [inserted] = await db.batch([
    db
      .insert(carouselStylePost)
      .select(
        db
          .select({
            styleId: carouselStyle.id,
            postId: sql`${hub.id}`.as('post_id'),
            addedByUserId: sql`${actor.userId}`.as('added_by_user_id'),
            createdAt: sql`(unixepoch() * 1000)`.as('created_at'),
          })
          .from(carouselStyle)
          // The limit is checked in the insert, so two concurrent adds can't pass it together.
          .where(and(eq(carouselStyle.id, owned.id), sql`${linkCount} < ${MAX_CAROUSELS}`)),
      )
      .onConflictDoNothing()
      .returning({ postId: carouselStylePost.postId }),
    touch(owned.id),
  ])
  const link = await db
    .select({ postId: carouselStylePost.postId })
    .from(carouselStylePost)
    .where(and(eq(carouselStylePost.styleId, owned.id), eq(carouselStylePost.postId, hub.id)))
    .get()
  if (!link) return { ok: false, error: 'too_many_carousels' }
  await processPost(hub.id)
  const [carousel] = await inspirationCarousels(owned.id, hub.id)
  return carousel ? { ok: true, carousel, created: inserted.length > 0 } : { ok: false, error: 'not_found' }
}

export const inspirationCarouselInput = z.object({ styleId: z.string().min(1), postId: z.string().min(1) })

/** Unlinks a post from a style. The post and its files stay on the hub for whoever else uses them. Idempotent. */
export async function removeInspirationCarousel(actor: Actor, input: z.infer<typeof inspirationCarouselInput>): Promise<{ ok: true }> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: true }
  await db.batch([
    db.delete(carouselStylePost).where(and(eq(carouselStylePost.styleId, owned.id), eq(carouselStylePost.postId, input.postId))),
    touch(owned.id),
  ])
  return { ok: true }
}

/** Downloads a linked post again after a failure. A post still downloading or ready is left alone. */
export async function retryInspirationCarousel(
  actor: Actor,
  input: z.infer<typeof inspirationCarouselInput>,
): Promise<{ ok: true; carousel: InspirationCarouselView } | { ok: false; error: 'not_found' }> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  const [linked] = owned ? await inspirationCarousels(owned.id, input.postId) : []
  if (!owned || !linked) return { ok: false, error: 'not_found' }
  await processPost(input.postId)
  const [carousel] = await inspirationCarousels(owned.id, input.postId)
  return carousel ? { ok: true, carousel } : { ok: false, error: 'not_found' }
}

export const inspirationSlideInput = z.object({ styleId: z.string().min(1), assetId: z.string().min(1) })

/** Where a slide of one of the actor's inspiration carousels lives in R2, for the route that streams it. */
export async function inspirationSlideKey(actor: Actor, input: z.infer<typeof inspirationSlideInput>) {
  const row = await db
    .select({ key: postAsset.r2Key, contentType: postAsset.contentType })
    .from(postAsset)
    .innerJoin(carouselStylePost, eq(carouselStylePost.postId, postAsset.postId))
    .innerJoin(carouselStyle, eq(carouselStyle.id, carouselStylePost.styleId))
    .innerJoin(brand, eq(brand.id, carouselStyle.brandId))
    .where(and(eq(postAsset.id, input.assetId), eq(postAsset.role, 'image'), eq(carouselStyle.id, input.styleId), memberOf(actor.userId)))
    .get()
  return row ? ({ ok: true, ...row } as const) : ({ ok: false, error: 'not_found' } as const)
}
