// The render route (docs/design/carousel-editor.md, "One renderer"): a page with no session that Browser Run loads,
// one slide at the export size. A token signed for one carousel revision stands in for the session, for a few minutes.
// One signed for a frame shows that frame as the board has it now.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { BOARD_ID, CarouselDoc, EXPORT_SIZE, slidePhotos, type Aspect, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carousel, carouselPhoto } from '#/server/db/schema'
import { signUntil, verifyUntil } from '#/server/signing'
import { exportAt } from './exports'
import { exportDocKey } from './keys'

const RENDER_PURPOSE = 'glendy render v1'
const FRAME_PURPOSE = 'glendy render frame v1'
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

/** The page Browser Run screenshots for one live board frame (a Final Carousel slide or unplaced pool frame). */
export async function frameRenderUrl(carouselId: string, frameId: string, now = Date.now()) {
  const token = await sign(FRAME_PURPOSE, `${carouselId}.${frameId}`, now)
  return new URL(`/render/carousels/${carouselId}?${new URLSearchParams({ frame: frameId, token })}`, env.BETTER_AUTH_URL).toString()
}

/** The render route's URL for each photo on the slide, signed by `query`. */
const photoUrls = (carouselId: string, slide: Slide, query: URLSearchParams) =>
  Object.fromEntries(
    slidePhotos(slide).map((id) => [id, `/api/render/${carouselId}/photos/${id}?${query}`]),
  )

export const renderSlideInput = z.object({
  carouselId: z.string().min(1),
  /** An exported revision. */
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
  const photos = photoUrls(carouselId, slide, new URLSearchParams({ revision: String(revision), token }))
  return { ok: true, aspect: row.aspect, width, height, slide, photos }
}

export const renderFrameInput = z.object({
  carouselId: z.string().min(1),
  frame: z.string().min(1),
  token: z.string().min(1),
})

/** What the render route's frame mode draws: one live board frame or Final Carousel slide of a draft carousel. */
export async function renderFrame(input: z.input<typeof renderFrameInput>): Promise<Awaited<ReturnType<typeof renderSlide>>> {
  const parsed = renderFrameInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' }
  const { carouselId, frame, token } = parsed.data
  if (frame === BOARD_ID) return { ok: false, error: 'not_found' }
  if (!(await verify(FRAME_PURPOSE, `${carouselId}.${frame}`, token))) return { ok: false, error: 'not_found' }
  const row = await db
    .select({ doc: carousel.doc })
    .from(carousel)
    .where(and(eq(carousel.id, carouselId), eq(carousel.status, 'draft')))
    .get()
  const doc = row?.doc
  const slide = doc ? [...doc.slides, ...(doc.board?.pool ?? [])].find((s) => s.id === frame) : undefined
  if (!doc || !slide) return { ok: false, error: 'not_found' }
  const [width, height] = EXPORT_SIZE[doc.aspect]
  const photos = photoUrls(carouselId, slide, new URLSearchParams({ frame, token }))
  return { ok: true, aspect: doc.aspect, width, height, slide, photos }
}

export const renderPhotoInput = z.object({
  carouselId: z.string().min(1),
  photoId: z.string().min(1),
  revision: z.coerce.number().int().min(1).optional(),
  frame: z.string().min(1).optional(),
  token: z.string().min(1),
})

/** Where a photo of the carousel's conversion lives in R2, for the render route's photo URL. */
export async function renderPhotoKey(input: z.input<typeof renderPhotoInput>) {
  const parsed = renderPhotoInput.safeParse(input)
  const p = parsed.data
  const valid =
    p &&
    (p.frame
      ? await verify(FRAME_PURPOSE, `${p.carouselId}.${p.frame}`, p.token)
      : p.revision !== undefined && (await verifyRenderToken(p.token, p.carouselId, p.revision)))
  const photo =
    valid &&
    (await db
      .select({ key: carouselPhoto.r2Key })
      .from(carouselPhoto)
      .innerJoin(carousel, eq(carousel.conversionId, carouselPhoto.conversionId))
      .where(and(eq(carousel.id, p.carouselId), eq(carouselPhoto.id, p.photoId)))
      .get())
  return photo ? ({ ok: true, key: photo.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}
