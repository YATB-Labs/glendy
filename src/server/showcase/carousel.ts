// The showcase carousel: one finished draft, named by SHOWCASE_CAROUSEL, that the public landing page shows agents
// designing and lets visitors swipe. Public with no actor, so it reaches only a draft made from a showcase post (a
// video of the SHOWCASE_ACCOUNT account, still connected), and only its slides.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { CarouselDoc, finalCarousel, slidePhotos } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { PLATFORMS, carousel, post, socialAccount, videoConversion } from '#/server/db/schema'
import { showcaseAccount, showcaseOnly } from './posts'

export type ShowcaseCarousel = {
  title: string
  doc: CarouselDoc
  /** The showcase post it was made from, and its video. */
  postId: string
  video: { platform: (typeof PLATFORMS)[number]; handle: string; caption: string | null; durationMs: number | null; hasCover: boolean }
}

/**
 * The showcase carousel. `not_configured` without SHOWCASE_CAROUSEL or SHOWCASE_ACCOUNT; `not_found` unless it is a
 * finished draft of a showcase post; `has_photos` when a slide shows a photo, which the public page has no route for.
 */
export async function getShowcaseCarousel(): Promise<{ ok: true; carousel: ShowcaseCarousel } | { ok: false; error: 'not_configured' | 'not_found' | 'has_photos' }> {
  const id = String(env.SHOWCASE_CAROUSEL ?? '')
  const account = showcaseAccount()
  if (!id || !account) return { ok: false, error: 'not_configured' }
  const row = await db
    .select({ title: carousel.title, doc: carousel.doc, postId: post.id, platform: post.platform, handle: socialAccount.handle, caption: post.caption, postTitle: post.title, durationMs: post.durationMs })
    .from(carousel)
    .innerJoin(videoConversion, eq(videoConversion.id, carousel.conversionId))
    .innerJoin(post, eq(post.id, videoConversion.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(and(eq(carousel.id, id), eq(carousel.status, 'draft'), showcaseOnly(account)))
    .get()
  const doc = row?.doc ? CarouselDoc.safeParse(row.doc) : null
  if (!row || !doc?.success) return { ok: false, error: 'not_found' }
  // shortcut: a slide photo needs its own public route; add one if the showcase should ever have photos.
  if (doc.data.slides.some((s) => slidePhotos(s).length)) return { ok: false, error: 'has_photos' }

  return {
    ok: true,
    carousel: { title: row.title || doc.data.title, doc: finalCarousel(doc.data), postId: row.postId, video: { platform: row.platform, handle: row.handle ?? account.handle, caption: row.caption ?? row.postTitle, durationMs: row.durationMs, hasCover: true } },
  }
}
