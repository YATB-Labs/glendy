// Save as style (docs/design/carousel-boards.md, "Save as style"): a carousel's slides, rendered by its export, become
// a style's reference images. The export records the target style, and its Workflow copies the slides in once they are
// drawn; a save on a ready export copies at once. Both copies are safe to repeat: each slide has one R2 key in the style.
import { env } from 'cloudflare:workers'
import { and, asc, count, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_IMAGES } from '#/lib/styles'
import { ownedDraft } from '#/server/carousel/carousels'
import { exportCarousel, getExport, type ExportView } from '#/server/carousel/exports'
import { db } from '#/server/db/client'
import { carouselExport, carouselExportImage, carouselStyle, carouselStyleImage } from '#/server/db/schema'
import { appendImage, createStyle, ownedStyle, savedSlideKey, touch } from './styles'

type Actor = { userId: string }

export const saveAsStyleInput = z.object({
  carouselId: z.string().min(1),
  /** The revision the creator sees. Defaults to the latest, as in exportCarousel. */
  revision: z.number().int().min(1).optional(),
  target: z.discriminatedUnion('kind', [
    /** `styleId` is made by the client, so a double submit or a retry is one style. */
    z.object({ kind: z.literal('new'), styleId: z.uuid(), title: z.string() }),
    z.object({ kind: z.literal('existing'), styleId: z.string().min(1) }),
  ]),
})

export type SaveAsStyleError = 'not_found' | 'not_draft' | 'too_many_styles' | 'too_long'

/**
 * Saves the carousel's slides into a style, a new one or one of the brand's, up to the style's 20 images. Starts or
 * reuses the export of the revision and returns it: poll getExport until it is `ready` and its `style.added` is set,
 * or call this again with the same input, which finishes a copy a ready export still owes. `added` below the export's
 * image count means the style filled up.
 */
export async function saveAsStyle(
  actor: Actor,
  input: z.infer<typeof saveAsStyleInput>,
): Promise<{ ok: true; styleId: string; added: number | null; export: ExportView } | { ok: false; error: SaveAsStyleError }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { target } = input
  if (target.kind === 'new') {
    const created = await createStyle(actor, { brandId: draft.row.brandId, id: target.styleId, title: target.title })
    if (!created.ok) return created
  }
  const style = await ownedStyle(actor.userId, target.styleId)
  if (style?.brandId !== draft.row.brandId) return { ok: false, error: 'not_found' }

  const started = await exportCarousel(actor, { carouselId: input.carouselId, revision: input.revision })
  if (!started.ok) return started
  const exportId = started.export.id
  // Set before the status is read again, so either this call or the Workflow's last step sees both and copies.
  await db.update(carouselExport).set({ styleId: style.id, styleAdded: null }).where(eq(carouselExport.id, exportId))
  // Copies into this call's style, even if another save has since pointed the export at a different one.
  const added = await copyToStyle(exportId, style.id)
  const view = await getExport(actor, { exportId })
  return view.ok ? { ok: true, styleId: style.id, added, export: view.export } : view
}

/**
 * Copies a ready export's slides into `styleId` (default: the style the export records), in order, until the style
 * holds MAX_IMAGES, and returns how many of them the style holds (null until ready). A slide already copied is skipped,
 * so a repeat converges. The count is recorded on the export only while it still records that style.
 */
export async function copyToStyle(exportId: string, styleId?: string): Promise<number | null> {
  const row = await db
    .select({ status: carouselExport.status, styleId: carouselStyle.id, brandId: carouselStyle.brandId, carouselId: carouselExport.carouselId, revision: carouselExport.revision })
    .from(carouselExport)
    .innerJoin(carouselStyle, eq(carouselStyle.id, styleId ?? carouselExport.styleId))
    .where(eq(carouselExport.id, exportId))
    .get()
  if (row?.status !== 'ready') return null
  const images = await db
    .select({ ordinal: carouselExportImage.ordinal, key: carouselExportImage.r2Key, width: carouselExportImage.width, height: carouselExportImage.height })
    .from(carouselExportImage)
    .where(eq(carouselExportImage.exportId, exportId))
    .orderBy(asc(carouselExportImage.ordinal))
  const keys = images.map((image) => savedSlideKey(row, image.ordinal))
  const saved = async () =>
    keys.length
      ? new Set((await db.select({ key: carouselStyleImage.r2Key }).from(carouselStyleImage).where(inArray(carouselStyleImage.r2Key, keys))).map((r) => r.key))
      : new Set<string>()

  const have = await saved()
  const [{ n }] = await db.select({ n: count() }).from(carouselStyleImage).where(eq(carouselStyleImage.styleId, row.styleId))
  const missing = images.filter((image) => !have.has(savedSlideKey(row, image.ordinal))).slice(0, Math.max(0, MAX_IMAGES - n))
  const copies = await Promise.all(
    missing.map(async (image) => {
      const object = await env.MEDIA.get(image.key)
      if (!object) throw new Error(`${image.key} is missing from R2`)
      const bytes = new Uint8Array(await object.arrayBuffer())
      const r2Key = savedSlideKey(row, image.ordinal)
      await env.MEDIA.put(r2Key, bytes, { httpMetadata: { contentType: 'image/jpeg' } })
      const fileName = `slide-${String(image.ordinal + 1).padStart(2, '0')}.jpg`
      return { id: crypto.randomUUID(), r2Key, fileName, contentType: 'image/jpeg', sizeBytes: bytes.byteLength, width: image.width, height: image.height, sourceCarouselId: row.carouselId }
    }),
  )
  if (copies.length) await db.batch([touch(row.styleId), ...copies.map((copy) => appendImage(row.styleId, copy))])
  const added = (await saved()).size
  await db
    .update(carouselExport)
    .set({ styleAdded: added })
    .where(and(eq(carouselExport.id, exportId), eq(carouselExport.styleId, row.styleId)))
  return added
}
