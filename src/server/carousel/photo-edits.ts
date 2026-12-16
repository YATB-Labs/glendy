// Remove captions (docs/design/carousel-editor.md, "Remove captions"): a photo_edit row per request, run by the
// PHOTO_EDIT Workflow. The result is a new carousel_photo from the photo layer's original frame, put in the layer only
// if the layer still shows the photo it was asked for.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { PhotoEditError, PhotoEditStatus } from '#/lib/carousel'
import type { CarouselDoc } from '#/lib/carousel-doc'
import { chargeAiCall } from '#/server/billing/ai-charges'
import { hasWalletFunds } from '#/server/billing/wallet'
import { brand, carousel, carouselPhoto, photoEdit } from '#/server/db/schema'
import { db } from '#/server/db/client'
import { jpegSize } from '#/lib/jpeg'
import { AiFailure, IMAGE_MODEL, removeCaptionsWithMeta as askToRemoveCaptions } from './ai'
import { instanceId, startOnce, stopIfRunning } from '#/server/workflows'
import { owned, ownedDraft, setLayerPhotoIfShowing } from './carousels'
import { photoKey } from './keys'
import { orphaned } from './photos'

type Actor = { userId: string }

export type PhotoEditView = {
  id: string
  carouselId: string
  slideId: string
  layerId: string
  /** The photo the layer showed when the edit was asked for. */
  sourcePhotoId: string
  status: PhotoEditStatus
  /** The edited photo, once `ready`. */
  resultPhotoId: string | null
  /** Whether the result was put in the layer. False when the layer had moved on to another photo. */
  applied: boolean
  errorCode: PhotoEditError | null
  createdAt: Date
  finishedAt: Date | null
}

const VIEW = {
  id: photoEdit.id,
  carouselId: photoEdit.carouselId,
  slideId: photoEdit.slideId,
  layerId: photoEdit.layerId,
  sourcePhotoId: photoEdit.sourcePhotoId,
  status: photoEdit.status,
  resultPhotoId: photoEdit.resultPhotoId,
  applied: photoEdit.applied,
  errorCode: photoEdit.errorCode,
  createdAt: photoEdit.createdAt,
  finishedAt: photoEdit.finishedAt,
}

const ownedEdit = (actor: Actor, editId: string) =>
  db
    .select(VIEW)
    .from(photoEdit)
    .innerJoin(carousel, eq(carousel.id, photoEdit.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(photoEdit.id, editId), eq(brand.ownerUserId, actor.userId)))
    .get()

const workingEdit = (carouselId: string, layerId: string) =>
  db
    .select(VIEW)
    .from(photoEdit)
    .where(and(eq(photoEdit.carouselId, carouselId), eq(photoEdit.layerId, layerId), eq(photoEdit.status, 'working')))
    .get()

const photoLayerInput = z.object({ carouselId: z.string().min(1), slideId: z.string().min(1), layerId: z.string().min(1) })

/** The photo layer on a slide of the document, or undefined. */
const photoLayerOf = (doc: CarouselDoc | null, slideId: string, layerId: string) => {
  const layer = doc?.slides.find((s) => s.id === slideId)?.layers.find((l) => l.id === layerId)
  return layer?.type === 'photo' ? layer : undefined
}

export const removeCaptionsInput = photoLayerInput

/**
 * Starts removing the burned-in captions from a photo layer's photo. A layer runs one edit at a time: asking again
 * while one works returns that one. Poll getPhotoEdit until its status leaves `working`.
 */
export async function removeCaptions(
  actor: Actor,
  input: z.infer<typeof removeCaptionsInput>,
): Promise<{ ok: true; edit: PhotoEditView } | { ok: false; error: 'not_found' | 'not_draft' | 'insufficient_funds' }> {
  const draft = await ownedDraft(actor, input.carouselId)
  if (!draft.ok) return draft
  const { row } = draft
  const layer = photoLayerOf(row.doc, input.slideId, input.layerId)
  if (!layer) return { ok: false, error: 'not_found' }
  const existingWorking = await workingEdit(row.id, layer.id)
  if (!existingWorking && !(await hasWalletFunds(actor))) return { ok: false, error: 'insufficient_funds' }
  // The unique working index makes a concurrent second request insert nothing and find the first.
  await db
    .insert(photoEdit)
    .values({
      id: crypto.randomUUID(),
      carouselId: row.id,
      slideId: input.slideId,
      layerId: layer.id,
      sourcePhotoId: layer.photoId,
      edit: 'remove_captions',
      status: 'working',
      model: IMAGE_MODEL,
    })
    .onConflictDoNothing()
  const edit = await workingEdit(row.id, layer.id)
  if (!edit) return removeCaptions(actor, input) // finished between the insert and the read
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  await startOnce(env.PHOTO_EDIT, instanceId(edit.id, 1), { editId: edit.id, attempt: 1 })
  return { ok: true, edit }
}

export const getPhotoEditInput = z.object({ editId: z.string().min(1) })

export async function getPhotoEdit(actor: Actor, input: z.infer<typeof getPhotoEditInput>): Promise<{ ok: true; edit: PhotoEditView } | { ok: false; error: 'not_found' }> {
  const edit = await ownedEdit(actor, input.editId)
  return edit ? { ok: true, edit } : { ok: false, error: 'not_found' }
}

export const cancelPhotoEditInput = z.object({ editId: z.string().min(1) })

/** Stops a working edit. Its result, if the model still answers, is thrown away and never put in the layer. */
export async function cancelPhotoEdit(
  actor: Actor,
  input: z.infer<typeof cancelPhotoEditInput>,
): Promise<{ ok: true; edit: PhotoEditView } | { ok: false; error: 'not_found' | 'already_finished' }> {
  const edit = await ownedEdit(actor, input.editId)
  if (!edit) return { ok: false, error: 'not_found' }
  await db
    .update(photoEdit)
    .set({ status: 'cancelled', finishedAt: new Date() })
    .where(and(eq(photoEdit.id, edit.id), eq(photoEdit.status, 'working')))
  const now = await ownedEdit(actor, input.editId)
  if (!now) return { ok: false, error: 'not_found' }
  if (now.status !== 'cancelled') return { ok: false, error: 'already_finished' }
  // A run that slips past this finds the edit cancelled and applies nothing.
  await stopIfRunning(env.PHOTO_EDIT, instanceId(edit.id, 1))
  return { ok: true, edit: now }
}

export const getPhotoVersionsInput = photoLayerInput

type PhotoRef = { photoId: string; timeMs: number | null }

// created_at has whole seconds, so insertion order breaks a tie.
const NEWEST_ROW = sql`rowid desc`

/**
 * What the photo panel shows for a photo layer (`photoId`, as saved): its original frame, the newest No captions version of that frame, and
 * the newest edit asked for on it, so a reload resumes "Removing captions…" or shows the failure.
 */
export async function getPhotoVersions(
  actor: Actor,
  input: z.infer<typeof getPhotoVersionsInput>,
): Promise<{ ok: true; photoId: string; original: PhotoRef; noCaptions: PhotoRef | null; edit: PhotoEditView | null } | { ok: false; error: 'not_found' }> {
  const row = await owned(actor, input.carouselId)
  const photo = row && photoLayerOf(row.doc, input.slideId, input.layerId)
  if (!row || !photo) return { ok: false, error: 'not_found' }
  const shown = await db.select({ fromPhotoId: carouselPhoto.fromPhotoId, timeMs: carouselPhoto.timeMs }).from(carouselPhoto).where(eq(carouselPhoto.id, photo.photoId)).get()
  const originalId = shown?.fromPhotoId ?? photo.photoId
  const noCaptions = await db
    .select({ photoId: carouselPhoto.id, timeMs: carouselPhoto.timeMs })
    .from(carouselPhoto)
    .where(and(eq(carouselPhoto.fromPhotoId, originalId), eq(carouselPhoto.edit, 'remove_captions')))
    .orderBy(desc(carouselPhoto.createdAt), NEWEST_ROW)
    .get()
  const edit = await db
    .select(VIEW)
    .from(photoEdit)
    .where(and(eq(photoEdit.carouselId, row.id), eq(photoEdit.layerId, photo.id), inArray(photoEdit.sourcePhotoId, [photo.photoId, originalId])))
    .orderBy(desc(photoEdit.createdAt), NEWEST_ROW)
    .get()
  return { ok: true, photoId: photo.photoId, original: { photoId: originalId, timeMs: shown?.timeMs ?? null }, noCaptions: noCaptions ?? null, edit: edit ?? null }
}

// Row reads and writes for the PHOTO_EDIT Workflow.

export type PhotoEditParams = { editId: string; attempt: number }

/**
 * The edit as the Workflow needs it, or null when it is stale, finished, cancelled or deleted. The model edits the
 * original frame, so asking again on a No captions photo starts over from the frame instead of editing an edit.
 */
export async function photoEditForRun(editId: string, attempt: number) {
  const row = await db
    .select({ carouselId: photoEdit.carouselId, slideId: photoEdit.slideId, layerId: photoEdit.layerId, sourcePhotoId: photoEdit.sourcePhotoId, status: photoEdit.status, attempt: photoEdit.attempt })
    .from(photoEdit)
    .where(eq(photoEdit.id, editId))
    .get()
  if (!row || row.status !== 'working' || row.attempt !== attempt) return null
  const source = await db
    .select({
      id: carouselPhoto.id,
      fromPhotoId: carouselPhoto.fromPhotoId,
      conversionId: carouselPhoto.conversionId,
      brandId: carouselPhoto.brandId,
      userId: brand.ownerUserId,
      timeMs: carouselPhoto.timeMs,
    })
    .from(carouselPhoto)
    .innerJoin(brand, eq(brand.id, carouselPhoto.brandId))
    .where(eq(carouselPhoto.id, row.sourcePhotoId))
    .get()
  if (!source) return null
  const originalId = source.fromPhotoId ?? source.id
  const original = await db.select({ key: carouselPhoto.r2Key }).from(carouselPhoto).where(eq(carouselPhoto.id, originalId)).get()
  if (!original) return null
  return { ...row, originalId, originalKey: original.key, conversionId: source.conversionId, brandId: source.brandId, userId: source.userId, timeMs: source.timeMs }
}

type Run = NonNullable<Awaited<ReturnType<typeof photoEditForRun>>>

/** The result photo's id, fixed per edit so a retried step overwrites one file and one row. */
const resultId = (editId: string) => `ph_${editId.replaceAll('-', '')}`
const resultKey = (editId: string, run: Run) => photoKey(run.brandId, run.conversionId, resultId(editId))

/**
 * Has the image model remove the captions from the original frame and stores the JPEG at the edit's fixed key, then
 * returns its size. The model is paid per call, so a JPEG already stored there is used instead of asking again.
 */
export async function editPhoto(editId: string, run: Run) {
  const stored = await env.MEDIA.get(resultKey(editId, run))
  const storedSize = stored && jpegSize(new Uint8Array(await stored.arrayBuffer()))
  if (storedSize) return storedSize
  const original = await env.MEDIA.get(run.originalKey)
  if (!original) throw new Error(`photo ${run.originalId} is missing from R2`)
  const { bytes: jpeg, gatewayLogId } = await askToRemoveCaptions(new Uint8Array(await original.arrayBuffer()))
  await chargeAiCall({
    userId: run.userId,
    carouselId: run.carouselId,
    idempotencyKey: `ai:remove-captions:${editId}:${run.attempt}`,
    referenceId: editId,
    operation: 'remove_captions',
    model: IMAGE_MODEL,
    images: 1,
    gatewayLogId,
  })
  const size = jpegSize(jpeg)
  if (!size) throw new AiFailure('edit_failed', 'the image model returned something that is not a JPEG')
  await env.MEDIA.put(resultKey(editId, run), jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
  return size
}

/** Records the stored JPEG as a carousel_photo from the original frame, with its moment. */
export async function saveEditedPhoto(editId: string, run: Run, size: { width: number; height: number }) {
  const id = resultId(editId)
  const key = resultKey(editId, run)
  await db
    .insert(carouselPhoto)
    .values({ id, conversionId: run.conversionId, brandId: run.brandId, origin: 'edit', timeMs: run.timeMs, fromPhotoId: run.originalId, edit: 'remove_captions', r2Key: key, ...size })
    .onConflictDoNothing()
    .catch(orphaned(key, run.conversionId))
  return id
}

/**
 * Marks the edit ready and puts the result in the layer if it still shows the source photo. A cancelled edit gets
 * neither, and its result is deleted. Safe to rerun.
 */
export async function finishPhotoEdit(editId: string, run: Run, photoId: string): Promise<'ready' | 'cancelled'> {
  await db
    .update(photoEdit)
    .set({ status: 'ready', resultPhotoId: photoId, finishedAt: new Date() })
    .where(and(eq(photoEdit.id, editId), eq(photoEdit.status, 'working')))
  const now = await db.select({ status: photoEdit.status }).from(photoEdit).where(eq(photoEdit.id, editId)).get()
  if (now?.status !== 'ready') {
    await db.delete(carouselPhoto).where(eq(carouselPhoto.id, photoId))
    await env.MEDIA.delete(photoKey(run.brandId, run.conversionId, photoId))
    return 'cancelled'
  }
  const applied = await setLayerPhotoIfShowing({
    carouselId: run.carouselId,
    slideId: run.slideId,
    layerId: run.layerId,
    fromPhotoId: run.sourcePhotoId,
    photoId,
    batchId: `edit-${editId}`,
  })
  await db.update(photoEdit).set({ applied }).where(eq(photoEdit.id, editId))
  return 'ready'
}

/** Ends a working edit as failed. Never touches a cancelled or finished one. */
export async function failPhotoEdit(editId: string) {
  await db
    .update(photoEdit)
    .set({ status: 'failed', errorCode: 'edit_failed', finishedAt: new Date() })
    .where(and(eq(photoEdit.id, editId), eq(photoEdit.status, 'working')))
}
