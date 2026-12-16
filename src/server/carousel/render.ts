// The render route (docs/design/carousel-editor.md, "One renderer"): a page with no session that Browser Run loads,
// one slide at the export size. A token signed for one carousel revision stands in for the session, for a few minutes.
// While Glendy writes a draft, a token signed for one slide of one attempt shows that slide as it stands in the progress,
// and one signed for the attempt's sheet shows every written slide tiled in one picture. One signed for an attempt of a
// slide take (./takes.ts) shows that take.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { contactSheet } from '#/lib/carousel'
import { BOARD_ID, CarouselDoc, EXPORT_SIZE, slidePhotos, type Aspect, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carousel, carouselPhoto, slideTake } from '#/server/db/schema'
import { signUntil, verifyUntil } from '#/server/signing'
import { attemptRunning } from './conversations'
import { exportAt } from './exports'
import { exportDocKey } from './keys'

const RENDER_PURPOSE = 'glendy render v1'
const DRAFT_PURPOSE = 'glendy render draft v1'
const TAKE_PURPOSE = 'glendy render take v1'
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

/** The page Browser Run screenshots for one attempt of a slide take. */
export async function takeRenderUrl(carouselId: string, takeId: string, attempt: number, now = Date.now()) {
  const token = await sign(TAKE_PURPOSE, `${carouselId}.${takeId}.${attempt}`, now)
  return new URL(`/render/carousels/${carouselId}?${new URLSearchParams({ take: takeId, attempt: String(attempt), token })}`, env.BETTER_AUTH_URL).toString()
}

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

export const renderTakeInput = z.object({
  carouselId: z.string().min(1),
  take: z.string().min(1),
  attempt: z.coerce.number().int().min(1),
  token: z.string().min(1),
})

/** What the render route's take mode draws: the take's slide as written at this attempt, with signed photo URLs. */
export async function renderTake(input: z.input<typeof renderTakeInput>): Promise<Awaited<ReturnType<typeof renderSlide>>> {
  const parsed = renderTakeInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' }
  const { carouselId, take, attempt, token } = parsed.data
  if (!(await verify(TAKE_PURPOSE, `${carouselId}.${take}.${attempt}`, token))) return { ok: false, error: 'not_found' }
  const row = await db
    .select({ slide: slideTake.slide, doc: carousel.doc })
    .from(slideTake)
    .innerJoin(carousel, eq(carousel.id, slideTake.carouselId))
    .where(and(eq(slideTake.id, take), eq(slideTake.carouselId, carouselId), eq(slideTake.attempt, attempt)))
    .get()
  if (!row?.slide || !row.doc) return { ok: false, error: 'not_found' }
  const { aspect } = row.doc
  const [width, height] = EXPORT_SIZE[aspect]
  const photos = photoUrls(carouselId, row.slide, new URLSearchParams({ take, attempt: String(attempt), token }))
  return { ok: true, aspect, width, height, slide: row.slide, photos }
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
): Promise<({ ok: true; aspect: Aspect; slides: { index: number; slide: Slide }[]; photos: Record<string, string> } & ReturnType<typeof contactSheet>) | { ok: false; error: 'not_found' }> {
  const parsed = renderSheetInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' }
  const { carouselId, attempt, token } = parsed.data
  const progress = await draftProgress(carouselId, attempt, 'sheet', token)
  const slides = progress?.slides.flatMap((slide, index) => (slide ? [{ index, slide }] : [])) ?? []
  if (!progress || slides.length === 0) return { ok: false, error: 'not_found' }
  const query = new URLSearchParams({ attempt: String(attempt), sheet: '1', token })
  const photos = Object.assign({}, ...slides.map(({ slide }) => photoUrls(carouselId, slide, query))) as Record<string, string>
  return { ok: true, aspect: progress.aspect, slides, photos, ...contactSheet(progress.aspect, slides.length) }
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
    const progress = await draftProgress(carouselId, attempt, index, token)
    const slide = progress?.slides[index]
    if (!progress || !slide) return { ok: false, error: 'not_found' }
    const [width, height] = EXPORT_SIZE[progress.aspect]
    const photos = photoUrls(carouselId, slide, new URLSearchParams({ attempt: String(attempt), slide: String(index), token }))
    return { ok: true, aspect: progress.aspect, width, height, slide, photos }
  }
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
  take: z.string().min(1).optional(),
  attempt: z.coerce.number().int().min(1).optional(),
  /** With `attempt` and no take: the draft slide, or the sheet, the token was signed for. */
  slide: z.coerce.number().int().min(0).optional(),
  sheet: z.literal('1').optional(),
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
      : p.take && p.attempt
        ? await verify(TAKE_PURPOSE, `${p.carouselId}.${p.take}.${p.attempt}`, p.token)
        : p.attempt && (p.sheet || p.slide !== undefined)
          ? await verify(DRAFT_PURPOSE, `${p.carouselId}.${p.attempt}.${p.sheet ? 'sheet' : p.slide}`, p.token)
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
