// Photos from the brand's Uploads on slides (docs/design/carousel-editor.md, "Photo layers"). A pick copies the upload
// into the conversion's photos once, so every carousel of the video shares the copy and deleting the upload never
// breaks a slide.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { newId } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { brandAsset, carouselPhoto } from '#/server/db/schema'
import { displayName } from '#/server/library/analysis'
import { missingCarousel, owned, type CarouselMiss } from './carousels'
import { photoKey } from './keys'
import { orphaned } from './photos'

type Actor = { userId: string }

const copyOf = (conversionId: string, assetId: string) =>
  db
    .select({ id: carouselPhoto.id })
    .from(carouselPhoto)
    .where(and(eq(carouselPhoto.conversionId, conversionId), eq(carouselPhoto.origin, 'library'), eq(carouselPhoto.assetId, assetId)))
    .get()

export const usePhotoForCarouselInput = z.object({ carouselId: z.string().min(1), assetId: z.string().min(1) })

/**
 * The carousel's copy of a ready photo from its brand's Uploads, as a photo id for a photo layer (timeMs null). The
 * first pick copies the file; a later or concurrent pick of the same upload gets the same copy.
 */
export async function usePhotoForCarousel(
  actor: Actor,
  input: z.infer<typeof usePhotoForCarouselInput>,
): Promise<{ ok: true; photoId: string } | { ok: false; error: 'not_ready' } | CarouselMiss> {
  const row = await owned(actor, input.carouselId)
  if (!row) return missingCarousel(actor, input.carouselId)
  const asset = await db
    .select({ key: brandAsset.r2Key, kind: brandAsset.kind, status: brandAsset.status, contentType: brandAsset.contentType, width: brandAsset.width, height: brandAsset.height })
    .from(brandAsset)
    .where(and(eq(brandAsset.id, input.assetId), eq(brandAsset.brandId, row.brandId)))
    .get()
  if (!asset) return { ok: false, error: 'not_found' }
  if (asset.kind !== 'photo' || asset.status !== 'ready') return { ok: false, error: 'not_ready' }
  const found = await copyOf(row.conversionId, input.assetId)
  if (found) return { ok: true, photoId: found.id }

  const file = await env.MEDIA.get(asset.key)
  if (!file) return { ok: false, error: 'not_found' }
  const id = newId('ph')
  // shortcut: the copy keeps the upload's format under a .jpg key, and the photo routes say image/jpeg; browsers sniff
  // images, so it draws. Convert to JPEG on copy if anything reads these bytes by their declared type.
  const key = photoKey(row.brandId, row.conversionId, id)
  await env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: asset.contentType } })
  await db
    .insert(carouselPhoto)
    // A width or height the upload never recorded is stored as 0: nothing reads a photo's size back yet.
    .values({ id, conversionId: row.conversionId, brandId: row.brandId, origin: 'library', assetId: input.assetId, r2Key: key, width: asset.width ?? 0, height: asset.height ?? 0 })
    .onConflictDoNothing()
    .catch(orphaned(key, row.conversionId))
  const stored = await copyOf(row.conversionId, input.assetId)
  if (!stored) throw new Error(`carousel ${row.id}: the copy of ${input.assetId} is missing`)
  if (stored.id !== id) await env.MEDIA.delete(key)
  return { ok: true, photoId: stored.id }
}

export const listCarouselPhotosInput = z.object({ carouselId: z.string().min(1) })

export type CarouselPhotoView = {
  photoId: string
  /** The video moment of a frame, or of an edit made from one. Null for a photo from Uploads. */
  timeMs: number | null
  /** The upload's name as it is now, for a photo from Uploads that still has its upload. */
  name: string | null
}

/** The photos a carousel's layers can show: every photo of its video, frames, edits and upload copies alike. */
export async function listCarouselPhotos(
  actor: Actor,
  input: z.infer<typeof listCarouselPhotosInput>,
): Promise<{ ok: true; photos: CarouselPhotoView[] } | CarouselMiss> {
  const row = await owned(actor, input.carouselId)
  if (!row) return missingCarousel(actor, input.carouselId)
  const photos = await db
    .select({ photoId: carouselPhoto.id, timeMs: carouselPhoto.timeMs, name: brandAsset.name, fileName: brandAsset.fileName })
    .from(carouselPhoto)
    .leftJoin(brandAsset, eq(brandAsset.id, carouselPhoto.assetId))
    .where(eq(carouselPhoto.conversionId, row.conversionId))
  return { ok: true, photos: photos.map(({ fileName, name, ...p }) => ({ ...p, name: fileName === null ? null : displayName(name, fileName) })) }
}
