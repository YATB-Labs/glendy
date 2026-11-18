// Slide photos (docs/design/carousel-editor.md, "Photos"): frames cut from the conversion's video, stored as JPEGs in
// R2 with a carousel_photo row each. A moment is cut once per conversion and every carousel of it reuses the frame.
import { env } from 'cloudflare:workers'
import { and, eq, inArray } from 'drizzle-orm'
import { newId } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { brand, carouselPhoto, postAsset, videoConversion } from '#/server/db/schema'
import { cutFrames } from './media'

type Actor = { userId: string }

export const photoKey = (brandId: string, conversionId: string, photoId: string) => `brands/${brandId}/conversions/${conversionId}/photos/${photoId}.jpg`
export const conversionPhotosPrefix = (brandId: string, conversionId: string) => `brands/${brandId}/conversions/${conversionId}/photos/`

/** The conversion's downloaded video as the CAROUSEL Workflow and captureFrame need it, or undefined before it exists. */
export const sourceVideo = (conversionId: string) =>
  db
    .select({ key: postAsset.r2Key, durationMs: postAsset.durationMs, fps: postAsset.fps, assetId: postAsset.id })
    .from(postAsset)
    .innerJoin(videoConversion, eq(videoConversion.postId, postAsset.postId))
    .where(and(eq(videoConversion.id, conversionId), eq(postAsset.role, 'video'), eq(postAsset.ordinal, 0)))
    .get()

/** A JPEG's pixel size from its start-of-frame marker, or null when the bytes aren't a JPEG. */
export function jpegSize(jpeg: Uint8Array): { width: number; height: number } | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null
  for (let at = 2; at + 9 < jpeg.length; ) {
    if (jpeg[at] !== 0xff) return null
    const marker = jpeg[at + 1]
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (jpeg[at + 5] << 8) | jpeg[at + 6], width: (jpeg[at + 7] << 8) | jpeg[at + 8] }
    }
    at += 2 + ((jpeg[at + 2] << 8) | jpeg[at + 3])
  }
  return null
}

/** Deletes every R2 object under `prefix`. */
export async function deleteAll(prefix: string) {
  let page: string | undefined
  do {
    const listed = await env.MEDIA.list({ prefix, cursor: page })
    if (listed.objects.length) await env.MEDIA.delete(listed.objects.map((o) => o.key))
    page = listed.truncated ? listed.cursor : undefined
  } while (page)
}

type Conversion = { conversionId: string; brandId: string; sourceKey: string }

const storedFrames = (conversionId: string, timesMs: number[]) =>
  db
    .select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs })
    .from(carouselPhoto)
    .where(and(eq(carouselPhoto.conversionId, conversionId), eq(carouselPhoto.origin, 'frame'), inArray(carouselPhoto.timeMs, timesMs)))

/**
 * The photo id of the frame at each of `timesMs` (snapped frame starts), cutting in one container call only the
 * moments the conversion has no frame for yet. Two callers cutting the same moment converge on one row: each inserts
 * or ignores, reads the winner back, and deletes its own file when it lost.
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
    mine.set(missing[i], id)
  }
  const stored = new Map((await storedFrames(conversionId, wanted)).map((r) => [r.timeMs as number, r.id]))
  const lost = [...mine].filter(([t, id]) => stored.get(t) !== id).map(([, id]) => photoKey(brandId, conversionId, id))
  if (lost.length) await env.MEDIA.delete(lost)
  return stored
}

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
