// Export (docs/design/carousel-editor.md, "Export and download"): every slide rendered to a 1080-wide JPEG by the
// editor's own slide component in Browser Run, plus a zip of them, once per carousel revision.
import { env } from 'cloudflare:workers'
import { and, asc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ExportError, ExportStatus } from '#/lib/carousel'
import { Aspect, CarouselDoc, EXPORT_SIZE, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { brand, carousel, carouselExport, carouselExportImage, carouselPhoto } from '#/server/db/schema'
import { sign, verify } from '#/server/signing'
import { owned } from './carousels'
import { deleteAll } from './photos'

type Actor = { userId: string }

export type ExportView = {
  id: string
  carouselId: string
  /** The revision rendered. */
  revision: number
  aspect: Aspect
  status: ExportStatus
  errorCode: ExportError | null
  /** The slides in order, once `ready`. */
  images: { ordinal: number; url: string; width: number; height: number }[]
  /** The download, once `ready`. */
  zipUrl: string | null
  /** The brand's first ready export: the milestone the success screen celebrates. */
  first: boolean
  createdAt: Date
  finishedAt: Date | null
}

const ROW = {
  id: carouselExport.id,
  carouselId: carouselExport.carouselId,
  brandId: carousel.brandId,
  revision: carouselExport.revision,
  aspect: carouselExport.aspect,
  status: carouselExport.status,
  errorCode: carouselExport.errorCode,
  zipR2Key: carouselExport.zipR2Key,
  createdAt: carouselExport.createdAt,
  finishedAt: carouselExport.finishedAt,
}

type Row = { id: string; carouselId: string; brandId: string; status: ExportStatus }

const exportsPrefix = (row: Pick<Row, 'brandId' | 'carouselId'>) => `brands/${row.brandId}/carousels/${row.carouselId}/exports/`
const filesPrefix = (row: Pick<Row, 'id' | 'brandId' | 'carouselId'>) => `${exportsPrefix(row)}${row.id}/`
const docKey = (row: Pick<Row, 'id' | 'brandId' | 'carouselId'>) => `${filesPrefix(row)}doc.json`
export const imageKey = (row: Pick<Row, 'id' | 'brandId' | 'carouselId'>, ordinal: number) => `${filesPrefix(row)}${String(ordinal + 1).padStart(2, '0')}.jpg`
export const zipKey = (row: Pick<Row, 'id' | 'brandId' | 'carouselId'>) => `${exportsPrefix(row)}${row.id}.zip`

const exportAt = (carouselId: string, revision: number) =>
  db
    .select(ROW)
    .from(carouselExport)
    .innerJoin(carousel, eq(carousel.id, carouselExport.carouselId))
    .where(and(eq(carouselExport.carouselId, carouselId), eq(carouselExport.revision, revision)))
    .get()

const ownedExport = (actor: Actor, exportId: string) =>
  db
    .select({ ...ROW, title: carousel.title })
    .from(carouselExport)
    .innerJoin(carousel, eq(carousel.id, carouselExport.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carouselExport.id, exportId), eq(brand.ownerUserId, actor.userId)))
    .get()

/** The brand's earliest ready export. finished_at has whole seconds, so insertion order breaks a tie. */
const firstReady = (brandId: string) =>
  db
    .select({ id: carouselExport.id })
    .from(carouselExport)
    .innerJoin(carousel, eq(carousel.id, carouselExport.carouselId))
    .where(and(eq(carousel.brandId, brandId), eq(carouselExport.status, 'ready')))
    .orderBy(asc(carouselExport.finishedAt), sql`${carouselExport}.rowid`)
    .get()

async function viewOf(row: NonNullable<Awaited<ReturnType<typeof exportAt>>>): Promise<ExportView> {
  const ready = row.status === 'ready'
  const images = ready
    ? await db
        .select({ ordinal: carouselExportImage.ordinal, width: carouselExportImage.width, height: carouselExportImage.height })
        .from(carouselExportImage)
        .where(eq(carouselExportImage.exportId, row.id))
        .orderBy(asc(carouselExportImage.ordinal))
    : []
  return {
    id: row.id,
    carouselId: row.carouselId,
    revision: row.revision,
    aspect: row.aspect,
    status: row.status,
    errorCode: row.errorCode as ExportError | null,
    images: images.map((image) => ({ ...image, url: `/api/exports/${row.id}/images/${image.ordinal}` })),
    zipUrl: ready ? `/api/exports/${row.id}/zip` : null,
    first: ready && (await firstReady(row.brandId))?.id === row.id,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
  }
}

export const exportCarouselInput = z.object({
  carouselId: z.string().min(1),
  /** Defaults to the latest. Only the latest document is stored, so an older revision that was never exported exports the latest. */
  revision: z.number().int().min(1).optional(),
})

/**
 * Starts rendering the carousel's slides to JPEGs and a zip. A carousel exports once per revision: a double click or a
 * retried call returns the same export, and a failed one starts over. Poll getExport until its status leaves `rendering`.
 */
export async function exportCarousel(
  actor: Actor,
  input: z.infer<typeof exportCarouselInput>,
): Promise<{ ok: true; export: ExportView } | { ok: false; error: 'not_found' | 'not_draft' }> {
  const row = await owned(actor, input.carouselId)
  if (!row) return { ok: false, error: 'not_found' }
  if (row.status !== 'draft' || !row.doc) return { ok: false, error: 'not_draft' }
  let found = (input.revision !== undefined ? await exportAt(row.id, input.revision) : undefined) ?? (await exportAt(row.id, row.revision))
  if (found?.status === 'failed') {
    await deleteAll(filesPrefix(found))
    await env.MEDIA.delete(zipKey(found))
    await db.delete(carouselExport).where(and(eq(carouselExport.id, found.id), eq(carouselExport.status, 'failed')))
    found = await exportAt(row.id, row.revision)
  }
  if (!found) {
    // The document as of this revision, so a slide the creator edits during the export still renders as exported.
    const mine = { id: crypto.randomUUID(), carouselId: row.id, brandId: row.brandId }
    await env.MEDIA.put(docKey(mine), JSON.stringify(row.doc), { httpMetadata: { contentType: 'application/json' } })
    await db.insert(carouselExport).values({ id: mine.id, carouselId: row.id, revision: row.revision, aspect: row.doc.aspect, status: 'rendering' }).onConflictDoNothing()
    found = await exportAt(row.id, row.revision)
    if (found?.id !== mine.id) await env.MEDIA.delete(docKey(mine))
    if (!found) return exportCarousel(actor, input) // a failed export was retried and deleted under us
  }
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (found.status === 'rendering') {
    await env.EXPORT.create({ id: found.id, params: { exportId: found.id } }).catch((error: unknown) => {
      if (!/already.exists/i.test(String(error))) throw error
    })
  }
  return { ok: true, export: await viewOf(found) }
}

export const getExportInput = z.object({ exportId: z.string().min(1) })

export async function getExport(actor: Actor, input: z.infer<typeof getExportInput>): Promise<{ ok: true; export: ExportView } | { ok: false; error: 'not_found' }> {
  const row = await ownedExport(actor, input.exportId)
  return row ? { ok: true, export: await viewOf(row) } : { ok: false, error: 'not_found' }
}

export const exportImageInput = z.object({ exportId: z.string().min(1), ordinal: z.coerce.number().int().min(0) })

/** Where a ready export's slide image (ordinal 0 is the first) lives in R2, for the route that streams it. */
export async function exportImage(actor: Actor, input: z.input<typeof exportImageInput>) {
  const parsed = exportImageInput.safeParse(input)
  const row = parsed.success ? await ownedExport(actor, parsed.data.exportId) : undefined
  const image =
    parsed.success && row?.status === 'ready'
      ? await db
          .select({ key: carouselExportImage.r2Key })
          .from(carouselExportImage)
          .where(and(eq(carouselExportImage.exportId, row.id), eq(carouselExportImage.ordinal, parsed.data.ordinal)))
          .get()
      : undefined
  return image ? ({ ok: true, key: image.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}

/** Where a ready export's zip lives in R2, and the file name to download it as: the carousel's title. */
export async function exportZip(actor: Actor, input: { exportId: string }) {
  const row = await ownedExport(actor, input.exportId)
  if (row?.status !== 'ready') return { ok: false, error: 'not_found' } as const
  const name = row.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'carousel'
  return { ok: true, key: zipKey(row), contentType: 'application/zip', filename: `${name}.zip` } as const
}

// The render route: a page with no session that Browser Run loads, one slide at the export size. A token signed for
// one carousel revision stands in for the session, for a few minutes.

const RENDER_PURPOSE = 'glendy render v1'
const RENDER_TTL_S = 15 * 60

/** A token that lets the render route show this carousel revision until it expires. */
export async function renderToken(carouselId: string, revision: number, now = Date.now()) {
  const expires = Math.floor(now / 1000) + RENDER_TTL_S
  return `${expires}.${await sign(RENDER_PURPOSE, `${carouselId}.${revision}.${expires}`)}`
}

export async function verifyRenderToken(token: string, carouselId: string, revision: number, now = Date.now()) {
  const [expires, signature] = token.split('.')
  const at = Number(expires)
  if (!signature || !Number.isInteger(at) || at * 1000 < now) return false
  return verify(RENDER_PURPOSE, `${carouselId}.${revision}.${at}`, signature)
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
 * What the render route draws: one slide of the exported revision, its shape and export size, and a URL for its
 * photo that works without a session. Anything wrong is `not_found`, so a URL reveals nothing.
 */
export async function renderSlide(
  input: z.input<typeof renderSlideInput>,
): Promise<{ ok: true; aspect: Aspect; width: number; height: number; slide: Slide; photoUrl: string } | { ok: false; error: 'not_found' }> {
  const parsed = renderSlideInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'not_found' }
  const { carouselId, revision, slide: index, token } = parsed.data
  if (!(await verifyRenderToken(token, carouselId, revision))) return { ok: false, error: 'not_found' }
  const row = await exportAt(carouselId, revision)
  const stored = row ? await env.MEDIA.get(docKey(row)) : null
  const slide = stored ? CarouselDoc.parse(await stored.json()).slides[index] : undefined
  if (!row || !slide) return { ok: false, error: 'not_found' }
  const [width, height] = EXPORT_SIZE[row.aspect]
  const photoUrl = `/api/render/${carouselId}/photos/${slide.photo.photoId}?${new URLSearchParams({ revision: String(revision), token })}`
  return { ok: true, aspect: row.aspect, width, height, slide, photoUrl }
}

/** Where a photo of the carousel's conversion lives in R2, for the render route's photo URL. */
export async function renderPhotoKey(input: { carouselId: string; photoId: string; revision: string | number; token: string }) {
  const revision = Number(input.revision)
  if (!Number.isInteger(revision) || !(await verifyRenderToken(input.token, input.carouselId, revision))) return { ok: false, error: 'not_found' } as const
  const photo = await db
    .select({ key: carouselPhoto.r2Key })
    .from(carouselPhoto)
    .innerJoin(carousel, eq(carousel.conversionId, carouselPhoto.conversionId))
    .where(and(eq(carousel.id, input.carouselId), eq(carouselPhoto.id, input.photoId)))
    .get()
  return photo ? ({ ok: true, key: photo.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}

// Row reads and writes for the EXPORT Workflow.

export type ExportParams = { exportId: string }

/** The export and the document it renders, or null when it is finished or deleted. */
export async function exportForRun(exportId: string) {
  const row = await db.select(ROW).from(carouselExport).innerJoin(carousel, eq(carousel.id, carouselExport.carouselId)).where(eq(carouselExport.id, exportId)).get()
  if (row?.status !== 'rendering') return null
  const stored = await env.MEDIA.get(docKey(row))
  if (!stored) throw new Error(`export ${exportId} has no document`)
  const doc = CarouselDoc.parse(await stored.json())
  return { id: row.id, carouselId: row.carouselId, brandId: row.brandId, revision: row.revision, aspect: row.aspect, slideCount: doc.slides.length }
}

export type ExportRun = NonNullable<Awaited<ReturnType<typeof exportForRun>>>
export type ExportImage = { ordinal: number; key: string; width: number; height: number }

/** Records the images in order and marks the export ready. When the carousel was deleted meanwhile, removes the files. */
export async function finishExport(run: ExportRun, images: ExportImage[]) {
  const exists = await db.select({ id: carouselExport.id }).from(carouselExport).where(eq(carouselExport.id, run.id)).get()
  if (!exists) {
    await deleteAll(filesPrefix(run))
    await env.MEDIA.delete(zipKey(run))
    return
  }
  await db.batch([
    db
      .insert(carouselExportImage)
      .values(images.map((image) => ({ exportId: run.id, ordinal: image.ordinal, r2Key: image.key, width: image.width, height: image.height })))
      .onConflictDoNothing(),
    db
      .update(carouselExport)
      .set({ status: 'ready', zipR2Key: zipKey(run), finishedAt: new Date() })
      .where(and(eq(carouselExport.id, run.id), eq(carouselExport.status, 'rendering'))),
  ])
}

export async function failExport(exportId: string, errorCode: ExportError) {
  await db
    .update(carouselExport)
    .set({ status: 'failed', errorCode, finishedAt: new Date() })
    .where(and(eq(carouselExport.id, exportId), eq(carouselExport.status, 'rendering')))
}
