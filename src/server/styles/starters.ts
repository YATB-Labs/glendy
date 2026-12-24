import { env } from 'cloudflare:workers'
import { and, eq, isNotNull } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { carouselStyle, carouselStyleImage } from '#/server/db/schema'
import { STARTER_STYLES } from './starter-catalog'

export const ASSET_KEY_PREFIX = 'asset:'

export const isStarterAssetKey = (key: string) => key.startsWith(ASSET_KEY_PREFIX)
export const starterAssetPath = (key: string) => key.slice(ASSET_KEY_PREFIX.length).split('#')[0]
/** Where R2 keeps the one copy of a starter slide that every brand shares (`npm run starters:r2` puts them there). */
export const starterObjectKey = (key: string) => starterAssetPath(key).slice(1)

/** A starter slide, which anyone may see: the landing page shows them too. Nothing else in the bucket is reachable. */
export async function starterSlide(path: string) {
  const object = await env.MEDIA.get(`starter-styles/${path}`)
  return object ? { ok: true as const, object } : { ok: false as const, error: 'not_found' as const }
}

export const STARTER_SLUGS = STARTER_STYLES.map((s) => s.slug)

/** A starter style the brand doesn't have, as the library offers it: its first three slides make the card's fan. */
export type StarterOffer = { slug: string; title: string; slideCount: number; covers: string[] }

async function missingStarters(brandId: string) {
  const rows = await db.select({ slug: carouselStyle.starterSlug }).from(carouselStyle).where(and(eq(carouselStyle.brandId, brandId), isNotNull(carouselStyle.starterSlug)))
  const have = new Set(rows.map((r) => r.slug))
  return STARTER_STYLES.filter((s) => !have.has(s.slug))
}

/** The starters a brand has deleted or never had, in catalog order. */
export async function starterOffers(brandId: string): Promise<StarterOffer[]> {
  return (await missingStarters(brandId)).map((s) => ({ slug: s.slug, title: s.title, slideCount: s.slides.length, covers: s.slides.slice(0, 3).map((slide) => slide.path) }))
}

/** Adds the given starters (all by default) that the brand doesn't have yet, and returns the new styles' ids. */
export async function addStarterStyles(brandId: string, userId: string, slugs: readonly string[] = STARTER_SLUGS): Promise<string[]> {
  const adding = (await missingStarters(brandId)).filter((s) => slugs.includes(s.slug))
  if (adding.length === 0) return []
  const now = Date.now()
  const styles = adding.map((starter, index) => {
    // A second apart, so the library (newest first) shows them in catalog order.
    const at = new Date(now - index * 1000)
    const id = crypto.randomUUID()
    const style = { id, brandId, createdByUserId: userId, title: starter.title, instructions: starter.instructions, starterSlug: starter.slug, createdAt: at, updatedAt: at }
    const images = starter.slides.map((slide, ordinal) => {
      const imageId = crypto.randomUUID()
      // r2_key is unique across brands, so the image id rides along after a `#` that starterAssetPath drops.
      return { id: imageId, styleId: id, ordinal, r2Key: `${ASSET_KEY_PREFIX}${slide.path}#${imageId}`, fileName: slide.fileName, contentType: 'image/jpeg', sizeBytes: slide.sizeBytes, width: slide.width, height: slide.height, createdAt: at }
    })
    return { style, images }
  })
  try {
    // A row a statement: D1 binds at most 100 parameters to one, and even the starter images exceed that limit.
    const [first, ...rest] = styles.flatMap((s) => [db.insert(carouselStyle).values(s.style), ...s.images.map((image) => db.insert(carouselStyleImage).values(image))])
    await db.batch([first, ...rest])
  } catch (error) {
    // A concurrent call (a double click) added them first, and the unique (brand, starter) index refused ours.
    const stillMissing = (await missingStarters(brandId)).some((s) => slugs.includes(s.slug))
    if (stillMissing) throw error
    return []
  }
  return styles.map((s) => s.style.id)
}
