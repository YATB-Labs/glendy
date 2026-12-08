// Slide photos (docs/design/carousel-editor.md, "Photos"): frames cut from the conversion's video, stored as JPEGs in
// R2 with a carousel_photo row each. A moment is cut once per conversion and every carousel of it reuses the frame.
import { env } from 'cloudflare:workers'
import { and, eq, inArray } from 'drizzle-orm'
import { newId } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { brand, carouselPhoto, postAsset, videoConversion } from '#/server/db/schema'
import { photoKey } from './keys'
import { cutFrames } from './media'

type Actor = { userId: string }

/** The conversion's downloaded video as the CAROUSEL Workflow and captureFrame need it, or undefined before it exists. */
export const sourceVideo = (conversionId: string) =>
  db
    .select({ key: postAsset.r2Key, durationMs: postAsset.durationMs, fps: postAsset.fps, assetId: postAsset.id })
    .from(postAsset)
    .innerJoin(videoConversion, eq(videoConversion.postId, postAsset.postId))
    .where(and(eq(videoConversion.id, conversionId), eq(postAsset.role, 'video'), eq(postAsset.ordinal, 0)))
    .get()

type Conversion = { conversionId: string; brandId: string; sourceKey: string }

const storedFrames = (conversionId: string, timesMs: number[]) =>
  db
    .select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs })
    .from(carouselPhoto)
    .where(and(eq(carouselPhoto.conversionId, conversionId), eq(carouselPhoto.origin, 'frame'), inArray(carouselPhoto.timeMs, timesMs)))

/**
 * The photo id of the frame at each of `timesMs` (snapped frame starts), cutting in one container call only the
 * moments the conversion has no frame for yet. Two callers cutting the same moment converge on one row: each inserts
 * or ignores, reads the winner back, and deletes its own file when it lost. A conversion deleted meanwhile fails the
 * insert on its foreign key, and the file goes too.
 */
export async function framePhotos({ conversionId, brandId, sourceKey }: Conversion, timesMs: number[]): Promise<Map<number, string>> {
  const wanted = [...new Set(timesMs)]
  const found = new Map((await storedFrames(conversionId, wanted)).map((r) => [r.timeMs as number, r.id]))
  const missing = wanted.filter((t) => !found.has(t))
  if (missing.length === 0) return found

  const frames = await cutFrames(sourceKey, missing)
  const mine = new Map<number, string>()
  for (const [i, frame] of frames.entries()) {
    const id = newId('ph')
    const key = photoKey(brandId, conversionId, id)
    await env.MEDIA.put(key, frame.jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
    await db
      .insert(carouselPhoto)
      .values({ id, conversionId, brandId, origin: 'frame', timeMs: missing[i], r2Key: key, width: frame.width, height: frame.height })
      .onConflictDoNothing()
      .catch(orphaned(key, conversionId))
    mine.set(missing[i], id)
  }
  const stored = new Map((await storedFrames(conversionId, wanted)).map((r) => [r.timeMs as number, r.id]))
  const lost = [...mine].filter(([t, id]) => stored.get(t) !== id).map(([, id]) => photoKey(brandId, conversionId, id))
  if (lost.length) await env.MEDIA.delete(lost)
  return stored
}

/** Every photo of a conversion with the video moment it shows (an edit shows its source's), oldest first. */
export const conversionPhotos = (conversionId: string) =>
  db.select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs }).from(carouselPhoto).where(eq(carouselPhoto.conversionId, conversionId)).orderBy(carouselPhoto.createdAt)

/** Where a photo of the actor's conversion lives in R2, for the route that streams it. */
export async function conversionPhotoKey(actor: Actor, input: { conversionId: string; photoId: string }) {
  const row = await db
    .select({ key: carouselPhoto.r2Key })
    .from(carouselPhoto)
    .innerJoin(brand, eq(brand.id, carouselPhoto.brandId))
    .where(and(eq(carouselPhoto.id, input.photoId), eq(carouselPhoto.conversionId, input.conversionId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return row ? ({ ok: true, key: row.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
}

/**
 * For a failed photo row insert: deletes the file it would have named when the conversion is gone, since nothing will
 * ever name it, then throws again. Any other failure keeps the file for the step's retry.
 */
export const orphaned = (key: string, conversionId: string) => async (error: unknown) => {
  const conversion = await db.select({ id: videoConversion.id }).from(videoConversion).where(eq(videoConversion.id, conversionId)).get()
  if (!conversion) await env.MEDIA.delete(key)
  throw error
}
