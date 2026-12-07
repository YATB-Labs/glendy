// Export (docs/design/carousel-editor.md, "Export and download"): every slide rendered to a 1080-wide JPEG by the
// editor's own slide component in Browser Run, plus a zip of them, once per carousel revision.
import { env } from 'cloudflare:workers'
import { and, asc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ExportError, ExportStatus } from '#/lib/carousel'
import { CarouselDoc, type Aspect } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { brand, carousel, carouselExport, carouselExportImage } from '#/server/db/schema'
import { startOnce } from '#/server/workflows'
import { ownedDraft } from './carousels'
import { deleteAll, exportDocKey, exportPrefix, exportZipKey } from './keys'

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
  /** Save as style: the style its slides go into, and how many of them the style holds once copied (null until then). */
  style: { id: string; added: number | null } | null
  createdAt: Date
  finishedAt: Date | null
}

const ROW = {
  id: carouselExport.id,
  carouselId: carouselExport.carouselId,
  brandId: carousel.brandId,
  boardId: carousel.boardId,
  revision: carouselExport.revision,
  aspect: carouselExport.aspect,
  status: carouselExport.status,
  errorCode: carouselExport.errorCode,
  styleId: carouselExport.styleId,
  styleAdded: carouselExport.styleAdded,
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
    errorCode: row.errorCode,
    images: images.map((image) => ({ ...image, url: `/api/exports/${row.id}/images/${image.ordinal}` })),
    zipUrl: ready ? `/api/exports/${row.id}/zip` : null,
    first: ready && (await firstReady(row.brandId))?.id === row.id,
    style: row.styleId ? { id: row.styleId, added: row.styleAdded } : null,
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
    const mine = { id: crypto.randomUUID(), carouselId: row.id, brandId: row.brandId, boardId: row.boardId }
    await env.MEDIA.put(exportDocKey(mine), JSON.stringify(row.doc), { httpMetadata: { contentType: 'application/json' } })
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
  return { ok: true, key: exportZipKey(row), contentType: 'application/zip', filename: `${name}.zip` } as const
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
  return { id: row.id, carouselId: row.carouselId, brandId: row.brandId, boardId: row.boardId, revision: row.revision, aspect: row.aspect, slideCount: doc.slides.length }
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
