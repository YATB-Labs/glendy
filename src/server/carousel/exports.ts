// Export (docs/design/carousel-editor.md, "Export and download"): every slide rendered to a JPEG at exportSize by the
// editor's own slide component in Browser Run, plus a zip of them, once per carousel revision.
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ExportError, ExportStatus } from '#/lib/carousel'
import { CarouselDoc, finalCarousel, type Aspect } from '#/lib/carousel-doc'
import { memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, carousel, carouselExport, carouselExportImage } from '#/server/db/schema'
import { startOnce } from '#/server/workflows'
import { ownedDraft } from './carousels'
import { deleteAll, exportDocKey, exportPrefix, exportZipKey } from './keys'
import { zip } from './zip'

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
  createdAt: carouselExport.createdAt,
  finishedAt: carouselExport.finishedAt,
}

export const exportAt = (carouselId: string, revision: number) =>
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
    .where(and(eq(carouselExport.id, exportId), memberOf(actor.userId)))
    .get()

/** The brand's earliest ready export. finished_at has whole seconds, so insertion order breaks a tie. */
export const firstReady = (brandId: string) =>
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
    errorCode: row.errorCode,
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
): Promise<{ ok: true; export: ExportView } | { ok: false; error: 'not_found' | 'conversion_id' | 'not_draft' }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  let found = (input.revision !== undefined ? await exportAt(row.id, input.revision) : undefined) ?? (await exportAt(row.id, row.revision))
  if (found?.status === 'failed') {
    await deleteAll(exportPrefix(found))
    await db.delete(carouselExport).where(and(eq(carouselExport.id, found.id), eq(carouselExport.status, 'failed')))
    found = await exportAt(row.id, row.revision)
  }
  if (!found) {
    // The document as of this revision, so a slide the creator edits during the export still renders as exported.
    const mine = { id: crypto.randomUUID(), carouselId: row.id, brandId: row.brandId }
    await env.MEDIA.put(exportDocKey(mine), JSON.stringify(finalCarousel(row.doc)), { httpMetadata: { contentType: 'application/json' } })
    await db.insert(carouselExport).values({ id: mine.id, carouselId: row.id, revision: row.revision, aspect: row.doc.aspect, status: 'rendering' }).onConflictDoNothing()
    found = await exportAt(row.id, row.revision)
    if (found?.id !== mine.id) await env.MEDIA.delete(exportDocKey(mine))
    if (!found) return exportCarousel(actor, input) // a failed export was retried and deleted under us
  }
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (found.status === 'rendering') await startOnce(env.EXPORT, found.id, { exportId: found.id })
  return { ok: true, export: await viewOf(found) }
}

export const getExportInput = z.object({ exportId: z.string().min(1) })

export async function getExport(actor: Actor, input: z.infer<typeof getExportInput>): Promise<{ ok: true; export: ExportView } | { ok: false; error: 'not_found' }> {
  const row = await ownedExport(actor, input.exportId)
  return row ? { ok: true, export: await viewOf(row) } : { ok: false, error: 'not_found' }
}

export const exportImageInput = z.object({ exportId: z.string().min(1), ordinal: z.coerce.number().int().min(0) })

/** The carousel's title as a file name: letters, digits and a few marks, at most 80 characters. */
const fileBase = (title: string) => title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'carousel'

/** Where a ready export's slide image (ordinal 0 is the first) lives in R2, and its download name, `<title>-NN.jpg`. */
export async function exportImage(actor: Actor, input: z.input<typeof exportImageInput>) {
  const parsed = exportImageInput.safeParse(input)
  const row = parsed.success ? await ownedExport(actor, parsed.data.exportId) : undefined
  if (!parsed.success || row?.status !== 'ready') return { ok: false, error: 'not_found' } as const
  const { ordinal } = parsed.data
  const image = await db
    .select({ key: carouselExportImage.r2Key })
    .from(carouselExportImage)
    .where(and(eq(carouselExportImage.exportId, row.id), eq(carouselExportImage.ordinal, ordinal)))
    .get()
  if (!image) return { ok: false, error: 'not_found' } as const
  return { ok: true, key: image.key, contentType: 'image/jpeg', filename: `${fileBase(row.title)}-${String(ordinal + 1).padStart(2, '0')}.jpg` } as const
}

/** The chosen slides of a ready export the actor owns, in the order asked for: where each JPEG lives in R2 and its
 *  size, with the brand and the title to name copies of them by. Not found when the export isn't ready or has no such slide. */
export async function exportSlides(actor: Actor, input: { exportId: string; ordinals: readonly number[] }) {
  const row = await ownedExport(actor, input.exportId)
  if (row?.status !== 'ready') return { ok: false, error: 'not_found' } as const
  const images = await db
    .select({ ordinal: carouselExportImage.ordinal, key: carouselExportImage.r2Key, width: carouselExportImage.width, height: carouselExportImage.height })
    .from(carouselExportImage)
    .where(and(eq(carouselExportImage.exportId, row.id), inArray(carouselExportImage.ordinal, [...input.ordinals])))
  const slides = input.ordinals.flatMap((ordinal) => images.find((image) => image.ordinal === ordinal) ?? [])
  if (slides.length !== input.ordinals.length) return { ok: false, error: 'not_found' } as const
  return { ok: true, brandId: row.brandId, title: fileBase(row.title), slides } as const
}

/** The route's `?slides=0,2,5`: slide ordinals, 0-based, comma-separated. Anything else is left for exportZip to refuse. */
export const slidesFromQuery = (query: string | null) => (query === null ? undefined : query.split(',').map((n) => (/^\d{1,4}$/.test(n) ? Number(n) : NaN)))

export const exportZipInput = z.object({
  exportId: z.string().min(1),
  /** The slides to zip, as 0-based ordinals, in any order and without repeats. Omitted: all of them. */
  slides: z.array(z.number().int().min(0)).min(1).optional(),
})

/**
 * The zip of a ready export and the file name to download it as: the carousel's title. All slides is the zip stored with
 * the export, as a key to stream. A subset is zipped on request from the stored JPEGs, each named by its slide number
 * (`03.jpg` for ordinal 2), so the files match the editor. A slide that is not in the export, or listed twice, is `bad_slides`.
 */
export async function exportZip(actor: Actor, input: z.input<typeof exportZipInput>) {
  const parsed = exportZipInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: input.slides === undefined ? 'not_found' : 'bad_slides' } as const
  const row = await ownedExport(actor, parsed.data.exportId)
  if (row?.status !== 'ready') return { ok: false, error: 'not_found' } as const
  const filename = `${fileBase(row.title)}.zip`
  const { slides } = parsed.data
  if (!slides) return { ok: true, key: exportZipKey(row), contentType: 'application/zip', filename } as const
  const images = await db
    .select({ ordinal: carouselExportImage.ordinal, key: carouselExportImage.r2Key })
    .from(carouselExportImage)
    .where(and(eq(carouselExportImage.exportId, row.id), inArray(carouselExportImage.ordinal, slides)))
    .orderBy(asc(carouselExportImage.ordinal))
  if (new Set(slides).size !== slides.length || images.length !== slides.length) return { ok: false, error: 'bad_slides' } as const
  const files = await Promise.all(
    images.map(async (image) => {
      const object = await env.MEDIA.get(image.key)
      return object && { name: `${String(image.ordinal + 1).padStart(2, '0')}.jpg`, data: new Uint8Array(await object.arrayBuffer()) }
    }),
  )
  if (files.some((file) => !file)) return { ok: false, error: 'not_found' } as const
  return { ok: true, body: zip(files.filter((file) => file !== null)), contentType: 'application/zip', filename } as const
}

// Row reads and writes for the EXPORT Workflow.

export type ExportParams = { exportId: string }

/** The export and the document it renders, or null when it is finished or deleted. */
export async function exportForRun(exportId: string) {
  const row = await db.select(ROW).from(carouselExport).innerJoin(carousel, eq(carousel.id, carouselExport.carouselId)).where(eq(carouselExport.id, exportId)).get()
  if (row?.status !== 'rendering') return null
  const stored = await env.MEDIA.get(exportDocKey(row))
  if (!stored) throw new Error(`export ${exportId} has no document`)
  const doc = CarouselDoc.parse(await stored.json())
  return { id: row.id, carouselId: row.carouselId, brandId: row.brandId, revision: row.revision, aspect: row.aspect, slideCount: doc.slides.length }
}

export type ExportRun = NonNullable<Awaited<ReturnType<typeof exportForRun>>>
export type ExportImage = { ordinal: number; key: string; width: number; height: number }

/** Records the images in order and marks the export ready. When the carousel was deleted meanwhile, removes the files. */
export async function finishExport(run: ExportRun, images: ExportImage[]) {
  const exists = await db.select({ id: carouselExport.id }).from(carouselExport).where(eq(carouselExport.id, run.id)).get()
  if (!exists) return deleteAll(exportPrefix(run))
  await db.batch([
    db
      .insert(carouselExportImage)
      .values(images.map((image) => ({ exportId: run.id, ordinal: image.ordinal, r2Key: image.key, width: image.width, height: image.height })))
      .onConflictDoNothing(),
    db
      .update(carouselExport)
      .set({ status: 'ready', finishedAt: new Date() })
      .where(and(eq(carouselExport.id, run.id), eq(carouselExport.status, 'rendering'))),
  ])
}

export async function failExport(exportId: string, errorCode: ExportError) {
  await db
    .update(carouselExport)
    .set({ status: 'failed', errorCode, finishedAt: new Date() })
    .where(and(eq(carouselExport.id, exportId), eq(carouselExport.status, 'rendering')))
}
