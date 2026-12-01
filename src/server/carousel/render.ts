// The render route (docs/design/carousel-editor.md, "One renderer"): a page with no session that Browser Run loads,
// one slide at the export size. A token signed for one carousel revision stands in for the session, for a few minutes.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { CarouselDoc, EXPORT_SIZE, photoRefs, type Aspect, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carousel, carouselPhoto } from '#/server/db/schema'
import { signUntil, verifyUntil } from '#/server/signing'
import { exportAt } from './exports'
import { exportDocKey } from './keys'

const RENDER_PURPOSE = 'glendy render v1'
const RENDER_TTL_S = 15 * 60

/** A token that lets the render route show this carousel revision until it expires. */
export async function renderToken(carouselId: string, revision: number, now = Date.now()) {
  const { expires, sig } = await signUntil(RENDER_PURPOSE, `${carouselId}.${revision}`, RENDER_TTL_S, now)
  return `${expires}.${sig}`
}

export async function verifyRenderToken(token: string, carouselId: string, revision: number, now = Date.now()) {
  const [expires, sig] = token.split('.')
  return verifyUntil(RENDER_PURPOSE, `${carouselId}.${revision}`, expires, sig ?? '', now)
}

/** The page Browser Run screenshots for one slide (0 is the first). */
export const renderUrl = (carouselId: string, revision: number, slide: number, token: string) =>
  new URL(`/render/carousels/${carouselId}?${new URLSearchParams({ revision: String(revision), slide: String(slide), token })}`, env.BETTER_AUTH_URL).toString()

export const renderSlideInput = z.object({
  carouselId: z.string().min(1),
  revision: z.coerce.number().int().min(1),
  /** The slide's index, 0 for the first. */
  slide: z.coerce.number().int().min(0),
  token: z.string().min(1),
})

/**
 * What the render route draws: one slide of the exported revision, its shape and export size, and a URL for each
 * photo it shows, its own and its html layers', that works without a session. Anything wrong is `not_found`, so a URL
 * reveals nothing.
 */
export async function renderSlide(
  input: z.input<typeof renderSlideInput>,
): Promise<{ ok: true; aspect: Aspect; width: number; height: number; slide: Slide; photos: Record<string, string> } | { ok: false; error: 'not_found' }> {
  const parsed = renderSlideInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' }
  const { carouselId, revision, slide: index, token } = parsed.data
  if (!(await verifyRenderToken(token, carouselId, revision))) return { ok: false, error: 'not_found' }
  const row = await exportAt(carouselId, revision)
  const stored = row ? await env.MEDIA.get(exportDocKey(row)) : null
  const slide = stored ? CarouselDoc.parse(await stored.json()).slides[index] : undefined
  if (!row || !slide) return { ok: false, error: 'not_found' }
  const [width, height] = EXPORT_SIZE[row.aspect]
  const query = new URLSearchParams({ revision: String(revision), token })
  const ids = [...(slide.photo ? [slide.photo.photoId] : []), ...slide.layers.flatMap((l) => (l.type === 'html' ? photoRefs(l.html) : []))]
  const photos = Object.fromEntries(ids.map((id) => [id, `/api/render/${carouselId}/photos/${id}?${query}`]))
  return { ok: true, aspect: row.aspect, width, height, slide, photos }
}

export const renderPhotoInput = z.object({
  carouselId: z.string().min(1),
  photoId: z.string().min(1),
  revision: z.coerce.number().int().min(1),
  token: z.string().min(1),
})

/** Where a photo of the carousel's conversion lives in R2, for the render route's photo URL. */
export async function renderPhotoKey(input: z.input<typeof renderPhotoInput>) {
  const parsed = renderPhotoInput.safeParse(input)
  const valid = parsed.success && (await verifyRenderToken(parsed.data.token, parsed.data.carouselId, parsed.data.revision))
  const photo =
    valid &&
    (await db
      .select({ key: carouselPhoto.r2Key })
      .from(carouselPhoto)
      .innerJoin(carousel, eq(carousel.conversionId, carouselPhoto.conversionId))
      .where(and(eq(carousel.id, parsed.data.carouselId), eq(carouselPhoto.id, parsed.data.photoId)))
      .get())
  return photo ? ({ ok: true, key: photo.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}
