// The render route (docs/design/carousel-editor.md, "One renderer"): a page with no session that Browser Run loads,
// one slide at the export size. A token signed for one carousel revision stands in for the session, for a few minutes.
// While Glendy writes a draft, a token signed for one slide of one attempt shows that slide as it stands in the progress,
// and one signed for the attempt's sheet shows every written slide tiled in one picture.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { contactSheet } from '#/lib/carousel'
import { CarouselDoc, EXPORT_SIZE, layerAssets, layerPhotos, type Aspect, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { brandAsset, carousel, carouselPhoto } from '#/server/db/schema'
import { signUntil, verifyUntil } from '#/server/signing'
import { attemptRunning } from './conversations'
import { exportAt } from './exports'
import { exportDocKey } from './keys'

const RENDER_PURPOSE = 'glendy render v1'
const DRAFT_PURPOSE = 'glendy render draft v1'
const RENDER_TTL_S = 15 * 60

const sign = async (purpose: string, message: string, now: number) => {
  const { expires, sig } = await signUntil(purpose, message, RENDER_TTL_S, now)
  return `${expires}.${sig}`
}

const verify = (purpose: string, message: string, token: string, now = Date.now()) => {
  const [expires, sig] = token.split('.')
  return verifyUntil(purpose, message, expires, sig ?? '', now)
}

/** A token that lets the render route show this carousel revision until it expires. */
export const renderToken = (carouselId: string, revision: number, now = Date.now()) => sign(RENDER_PURPOSE, `${carouselId}.${revision}`, now)

export const verifyRenderToken = (token: string, carouselId: string, revision: number, now = Date.now()) => verify(RENDER_PURPOSE, `${carouselId}.${revision}`, token, now)

/** The page Browser Run screenshots for one slide (0 is the first). */
export const renderUrl = (carouselId: string, revision: number, slide: number, token: string) =>
  new URL(`/render/carousels/${carouselId}?${new URLSearchParams({ revision: String(revision), slide: String(slide), token })}`, env.BETTER_AUTH_URL).toString()

/** What a draft token is signed for: one slide of an attempt, or its sheet. */
type DraftView = number | 'sheet'

/**
 * The page Browser Run screenshots while a draft is written, as it stands in the progress: slide `view` (0 is the
 * first), or the sheet, every written slide tiled in one picture.
 */
export async function draftRenderUrl(carouselId: string, attempt: number, view: DraftView, now = Date.now()) {
  const token = await sign(DRAFT_PURPOSE, `${carouselId}.${attempt}.${view}`, now)
  const query = new URLSearchParams({ attempt: String(attempt), ...(view === 'sheet' ? { sheet: '1' } : { slide: String(view) }), token })
  return new URL(`/render/carousels/${carouselId}?${query}`, env.BETTER_AUTH_URL).toString()
}

/** This attempt's progress while it is still generating, when `token` was signed for `view` of it. */
async function draftProgress(carouselId: string, attempt: number, view: DraftView, token: string) {
  if (!(await verify(DRAFT_PURPOSE, `${carouselId}.${attempt}.${view}`, token))) return null
  return (await db.select({ progress: carousel.progress }).from(carousel).where(attemptRunning(carouselId, attempt)).get())?.progress ?? null
}

export const renderSheetInput = z.object({
  carouselId: z.string().min(1),
  attempt: z.coerce.number().int().min(1),
  token: z.string().min(1),
})

/**
 * What the render route's sheet mode draws: every written slide of the draft attempt, in order with its index, and
 * the tiling of `contactSheet`. Anything wrong is `not_found`.
 */
export async function renderSheet(
  input: z.input<typeof renderSheetInput>,
): Promise<({ ok: true; aspect: Aspect; slides: { index: number; slide: Slide }[] } & ReturnType<typeof contactSheet>) | { ok: false; error: 'not_found' }> {
  const parsed = renderSheetInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' }
  const { carouselId, attempt, token } = parsed.data
  const progress = await draftProgress(carouselId, attempt, 'sheet', token)
  const slides = progress?.slides.flatMap((slide, index) => (slide ? [{ index, slide }] : [])) ?? []
  if (!progress || slides.length === 0) return { ok: false, error: 'not_found' }
  return { ok: true, aspect: progress.aspect, slides, ...contactSheet(progress.aspect, slides.length) }
}

export const renderSlideInput = z.object({
  carouselId: z.string().min(1),
  /** An exported revision; 0 when the token is for a draft's attempt instead. */
  revision: z.coerce.number().int().min(0).default(0),
  /** The draft attempt whose progress to draw; 0 for an exported revision. */
  attempt: z.coerce.number().int().min(0).default(0),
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
  const { carouselId, revision, attempt, slide: index, token } = parsed.data
  if (attempt > 0) {
    // A draft's slides show no photos (the sanitizer keeps img out of what Glendy writes), so there are none to sign.
    const progress = await draftProgress(carouselId, attempt, index, token)
    const slide = progress?.slides[index]
    if (!progress || !slide) return { ok: false, error: 'not_found' }
    const [width, height] = EXPORT_SIZE[progress.aspect]
    return { ok: true, aspect: progress.aspect, width, height, slide, photos: {} }
  }
  if (!(await verifyRenderToken(token, carouselId, revision))) return { ok: false, error: 'not_found' }
  const row = await exportAt(carouselId, revision)
  const stored = row ? await env.MEDIA.get(exportDocKey(row)) : null
  const slide = stored ? CarouselDoc.parse(await stored.json()).slides[index] : undefined
  if (!row || !slide) return { ok: false, error: 'not_found' }
  const [width, height] = EXPORT_SIZE[row.aspect]
  const query = new URLSearchParams({ revision: String(revision), token })
  // A library asset is served by its own id from the same route, so the slide gets one URL for each picture it shows.
  const photos = Object.fromEntries([...layerPhotos(slide.layers), ...layerAssets(slide.layers)].map((id) => [id, `/api/render/${carouselId}/photos/${id}?${query}`]))
  return { ok: true, aspect: row.aspect, width, height, slide, photos }
}

export const renderPhotoInput = z.object({
  carouselId: z.string().min(1),
  photoId: z.string().min(1),
  revision: z.coerce.number().int().min(1),
  token: z.string().min(1),
})

/**
 * Where a picture of the carousel lives in R2, for the render route's photo URL: a photo of its conversion, or else an
 * asset of its brand's library, a removed one included, so an export of a carousel that shows it still renders.
 */
export async function renderPhotoKey(input: z.input<typeof renderPhotoInput>) {
  const parsed = renderPhotoInput.safeParse(input)
  if (!parsed.success || !(await verifyRenderToken(parsed.data.token, parsed.data.carouselId, parsed.data.revision))) return { ok: false, error: 'not_found' } as const
  const { carouselId, photoId } = parsed.data
  const photo = await db
    .select({ key: carouselPhoto.r2Key })
    .from(carouselPhoto)
    .innerJoin(carousel, eq(carousel.conversionId, carouselPhoto.conversionId))
    .where(and(eq(carousel.id, carouselId), eq(carouselPhoto.id, photoId)))
    .get()
  if (photo) return { ok: true, key: photo.key, contentType: 'image/jpeg' } as const
  const asset = await db
    .select({ key: brandAsset.r2Key, contentType: brandAsset.contentType })
    .from(brandAsset)
    .innerJoin(carousel, eq(carousel.brandId, brandAsset.brandId))
    .where(and(eq(carousel.id, carouselId), eq(brandAsset.id, photoId), eq(brandAsset.status, 'ready')))
    .get()
  return asset ? ({ ok: true, ...asset } as const) : ({ ok: false, error: 'not_found' } as const)
}
