// Frames copied from another carousel of the brand (docs/design/frame-reuse.md): deep copies with fresh ids, landed
// as one revision, so one undo takes them all back. A copy never links back: editing or deleting the source changes
// nothing here. Photos come along so the copies still draw: the same conversion shares them, an upload's copy is made
// again from the upload, and any other photo is copied once into this carousel's conversion.
import { env } from 'cloudflare:workers'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { applyAll, availableFramePos, BOARD_ID, cloneSlide, docBytes, finalSlots, findContainer, frameSequenceOps, Id, MAX_DOC_BYTES, newId, PHOTO_REF, round, slidePhotos, type CarouselDoc, type Op, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carouselPhoto } from '#/server/db/schema'
import { invalidInput, notBoth, oneOf, received, zodIssues, type InputIssue } from '#/server/input-issues'
import { applyPlannedCarouselOps, landedFrames, missingCarousel, owned, ownedDraft, type Actor } from './carousels'
import { photoKey } from './keys'
import { usePhotoForCarousel } from './library-photos'
import { orphaned } from './photos'

export const MAX_IMPORT_FRAMES = 50

export const importFramesInput = z.object({
  carouselId: z.string().min(1).describe('The carousel to copy the frames into, by id.'),
  batchId: z.uuid().describe('Your id for this import. Sending the same id again imports once.'),
  sourceCarouselId: z.string().min(1).describe('The carousel of the same brand to copy from, by id (from list_carousels).'),
  frameIds: z.array(Id).min(1).max(MAX_IMPORT_FRAMES).optional().describe('Frame or slide ids ("sl_...") of the source carousel, in the order to import them. Give frameIds or slides, not both.'),
  slides: z.array(z.number().int().min(1)).min(1).max(MAX_IMPORT_FRAMES).optional().describe("The source carousel's slide numbers as get_carousel gives them, from 1, in the order to import them. Give slides or frameIds, not both."),
  addToCarousel: z.boolean().default(false).describe('True to also add the copies to the Final Carousel; false leaves them on the board as frames.'),
  afterSlideId: Id.optional().describe('With addToCarousel, the slide of this carousel to add them after. Omit to add them at the end.'),
  x: z.number().optional().describe('Board position of the first copy, in frame widths; the rest follow to the right. Omit to land in free board space.'),
  y: z.number().optional().describe('Board position of the first copy, in frame heights.'),
})

export type ImportFramesError =
  | 'invalid_input'
  | 'not_found'
  | 'conversion_id'
  | 'not_draft'
  | 'source_not_found'
  | 'source_not_draft'
  | 'frame_not_found'
  | 'slide_not_found'
  | 'photo_missing'
  | 'doc_too_large'
  | 'invalid_op'

export type ImportFramesResult =
  | { ok: true; revision: number; frameIds: string[]; copiedPhotos: number; doc: CarouselDoc }
  | { ok: false; error: ImportFramesError; issues?: readonly InputIssue[] }

/** `ids` in queries of at most `size`: D1 binds at most 100 parameters per statement (PR #211). */
async function inChunks<T>(ids: string[], size: number, query: (chunk: string[]) => Promise<T[]>) {
  const chunks = Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size))
  return (await Promise.all(chunks.map(query))).flat()
}

const importsOf = (conversionId: string, fromIds: string[]) =>
  inChunks(fromIds, 98, (chunk) =>
    db
      .select({ id: carouselPhoto.id, fromPhotoId: carouselPhoto.fromPhotoId })
      .from(carouselPhoto)
      .where(and(eq(carouselPhoto.conversionId, conversionId), eq(carouselPhoto.origin, 'import'), inArray(carouselPhoto.fromPhotoId, chunk))),
  )

type Carousel = { id: string; conversionId: string; brandId: string }

/**
 * Each of `photoIds` (photos of `source`'s conversion) as a photo of `target`'s. An upload's copy is picked again from
 * the upload while it exists; any other photo is copied into an `import` row, once per conversion: two imports of the
 * same photo insert or ignore, read the winner back, and the loser deletes its file, as framePhotos does.
 */
async function importPhotos(actor: Actor, source: Carousel, target: Carousel, photoIds: string[]): Promise<{ ok: true; ids: Map<string, string>; copied: number } | { ok: false; error: 'photo_missing' }> {
  if (photoIds.length === 0 || source.conversionId === target.conversionId) return { ok: true, ids: new Map(photoIds.map((id) => [id, id])), copied: 0 }
  const rows = await inChunks(photoIds, 99, (chunk) =>
    db
      .select({ id: carouselPhoto.id, origin: carouselPhoto.origin, assetId: carouselPhoto.assetId, r2Key: carouselPhoto.r2Key, width: carouselPhoto.width, height: carouselPhoto.height })
      .from(carouselPhoto)
      .where(and(eq(carouselPhoto.conversionId, source.conversionId), inArray(carouselPhoto.id, chunk))),
  )
  if (rows.length !== photoIds.length) return { ok: false, error: 'photo_missing' }
  const ids = new Map<string, string>()
  const toCopy: typeof rows = []
  await Promise.all(
    rows.map(async (row) => {
      const picked = row.origin === 'library' && row.assetId ? await usePhotoForCarousel(actor, { carouselId: target.id, assetId: row.assetId }) : null
      if (picked?.ok) ids.set(row.id, picked.photoId)
      else toCopy.push(row)
    }),
  )
  const copiedBefore = new Map((await importsOf(target.conversionId, toCopy.map((r) => r.id))).map((r) => [r.fromPhotoId as string, r.id]))
  const mine: { from: string; id: string; key: string }[] = []
  let missing = false
  await Promise.all(
    toCopy
      .filter((row) => !copiedBefore.has(row.id))
      .map(async (row) => {
        const file = await env.MEDIA.get(row.r2Key)
        if (!file) return void (missing = true)
        const id = newId('ph')
        const key = photoKey(target.brandId, target.conversionId, id)
        await env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.httpMetadata?.contentType ?? 'image/jpeg' } })
        // One row per insert: a multi-row insert of these 8 columns would pass D1's 100 bound parameters at 13 rows.
        await db
          .insert(carouselPhoto)
          .values({ id, conversionId: target.conversionId, brandId: target.brandId, origin: 'import', fromPhotoId: row.id, r2Key: key, width: row.width, height: row.height })
          .onConflictDoNothing()
          .catch(orphaned(key, target.conversionId))
        mine.push({ from: row.id, id, key })
      }),
  )
  const stored = mine.length ? new Map((await importsOf(target.conversionId, mine.map((m) => m.from))).map((r) => [r.fromPhotoId as string, r.id])) : new Map<string, string>()
  const lost = mine.filter((m) => stored.get(m.from) !== m.id).map((m) => m.key)
  if (lost.length) await env.MEDIA.delete(lost)
  if (missing) return { ok: false, error: 'photo_missing' }
  for (const row of toCopy) ids.set(row.id, copiedBefore.get(row.id) ?? (stored.get(row.id) as string))
  return { ok: true, ids, copied: mine.length - lost.length }
}

/** A copy of `slide` with fresh ids, its photo layers and its html layers' `photo:` images pointing at `ids`' photos. */
export function copySlide(slide: Slide, ids: ReadonlyMap<string, string>): Slide {
  const html = new RegExp(`src="${PHOTO_REF.source}"`, 'g')
  const copy = cloneSlide(slide)
  return {
    ...copy,
    layers: copy.layers.map((l) =>
      l.type === 'photo' ? { ...l, photoId: ids.get(l.photoId) ?? l.photoId } : l.type === 'html' ? { ...l, html: l.html.replace(html, (match, id: string) => (ids.has(id) ? `src="photo:${ids.get(id)}"` : match)) } : l,
    ),
  }
}

/** The source frames to import, in order: by id, or by the slide number get_carousel gives. */
function pickFrames(doc: CarouselDoc, input: { frameIds?: string[]; slides?: number[] }): Slide[] | null {
  const slots = finalSlots(doc)
  const ids = input.frameIds ?? (input.slides ?? []).map((n) => slots[n - 1] ?? '')
  const frames = ids.map((id) => (id === BOARD_ID ? undefined : findContainer(doc, id)))
  return frames.every((f) => f !== undefined) ? frames : null
}

/** The ops that land `slides` on `doc`: frames on the board, or slides of the Final Carousel after `after`. */
function placeOps(doc: CarouselDoc, slides: Slide[], place: { addToCarousel: boolean; afterSlideId?: string; x?: number; y?: number }) {
  const ops: Op[] = []
  let current = doc
  let after = place.afterSlideId ?? doc.slides.at(-1)?.id ?? null
  for (const [i, slide] of slides.entries()) {
    const at = place.x !== undefined && place.y !== undefined ? { x: round(place.x + i * 1.2), y: round(place.y) } : availableFramePos(current, place.addToCarousel ? { x: 0, y: 0 } : { x: 0, y: 1.28 })
    const step = place.addToCarousel ? frameSequenceOps(current, { op: 'slide.add', after, slide, frame: at }) : [{ op: 'pool.add' as const, slide, ...at }]
    const applied = applyAll(current, step)
    if ('error' in applied) return { ok: false, error: applied.error === 'invalid_value' && docBytes(current) + JSON.stringify(slide).length > MAX_DOC_BYTES ? 'doc_too_large' : 'invalid_op' } as const
    current = applied.doc
    ops.push(...step)
    after = slide.id
  }
  return { ok: true, ops } as const
}

/** Copies frames from another of the brand's carousels into this one, as one revision. A retried batchId imports once. */
export async function importFrames(actor: Actor, input: z.input<typeof importFramesInput>): Promise<ImportFramesResult> {
  const parsed = importFramesInput.safeParse(input)
  if (!parsed.success) return invalidInput(zodIssues(parsed.error, input))
  const { carouselId: given, batchId, sourceCarouselId, frameIds, slides, ...place } = parsed.data
  if (frameIds === undefined && slides === undefined) return invalidInput([oneOf('frameIds', 'slides')])
  if (frameIds !== undefined && slides !== undefined) return invalidInput([notBoth(parsed.data, 'frameIds', 'slides')])
  if (place.afterSlideId !== undefined && !place.addToCarousel) {
    return invalidInput([{ path: 'addToCarousel', message: 'afterSlideId needs addToCarousel: true.', received: received(input.addToCarousel), expected: 'true when afterSlideId is given' }])
  }
  const ownedTarget = await owned(actor, given)
  if (!ownedTarget) return missingCarousel(actor, given)
  const carouselId = ownedTarget.id
  const landed = await landedFrames(carouselId, batchId)
  if (landed) {
    return ownedTarget.doc ? { ok: true, revision: landed.revision, frameIds: landed.frameIds ?? [], copiedPhotos: 0, doc: ownedTarget.doc } : { ok: false, error: 'not_found' }
  }
  const target = await ownedDraft(actor, carouselId)
  if (!target.ok) return target
  const source = await owned(actor, sourceCarouselId)
  if (!source || source.brandId !== target.row.brandId) return { ok: false, error: 'source_not_found' }
  if (source.status !== 'draft' || !source.doc) return { ok: false, error: 'source_not_draft' }
  if (place.afterSlideId && !target.row.doc.slides.some((s) => s.id === place.afterSlideId)) return { ok: false, error: 'slide_not_found' }
  const picked = pickFrames(source.doc, { frameIds, slides })
  if (!picked) return { ok: false, error: 'frame_not_found' }
  const photos = await importPhotos(actor, source, target.row, [...new Set(picked.flatMap(slidePhotos))])
  if (!photos.ok) return photos
  const copies = picked.map((s) => copySlide(s, photos.ids))
  const result = await applyPlannedCarouselOps(actor, carouselId, batchId, (doc) => {
    const planned = placeOps(doc, copies, place)
    return planned.ok ? { ...planned, meta: copies.map((s) => s.id) } : planned
  })
  if (!result.ok) return { ok: false, error: result.error }
  // Another call with this batchId landed first: answer with what it added.
  const ids = result.meta ?? (await landedFrames(carouselId, batchId))?.frameIds ?? []
  return { ok: true, revision: result.revision, frameIds: ids, copiedPhotos: photos.copied, doc: result.doc }
}
