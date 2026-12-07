// Slide photos (docs/design/carousel-boards.md, "photo"): frames cut from a board's source video, stored as JPEGs in R2
// with a photo row each, and photos the creator uploads. A moment is cut once per board and every carousel on it reuses
// the frame.
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { Id, newId } from '#/lib/carousel-doc'
import { imageSize, isImageType, refusal } from '#/lib/styles'
import { db } from '#/server/db/client'
import { board, boardSource, brand, photo, post, postAsset, socialAccount } from '#/server/db/schema'
import { photoContentType, photoKey } from './keys'
import { cutFrames } from './media'

type Actor = { userId: string }

/**
 * The board's source videos as the CAROUSEL Workflow needs them, oldest first, each with who posted it. A source whose
 * video isn't downloaded yet is left out.
 */
export const sourceVideos = (boardId: string) =>
  db
    .select({
      sourceId: boardSource.id,
      assetId: postAsset.id,
      key: postAsset.r2Key,
      durationMs: postAsset.durationMs,
      fps: postAsset.fps,
      handle: socialAccount.handle,
      caption: post.caption,
    })
    .from(boardSource)
    .innerJoin(postAsset, and(eq(postAsset.postId, boardSource.postId), eq(postAsset.role, 'video'), eq(postAsset.ordinal, 0)))
    .innerJoin(post, eq(post.id, boardSource.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(eq(boardSource.boardId, boardId))
    .orderBy(asc(boardSource.createdAt), asc(boardSource.id))

export type SourceVideo = Awaited<ReturnType<typeof sourceVideos>>[number]

/** The board's first source video, which the editor's timeline shows and captureFrame cuts from, or undefined. */
export const sourceVideo = async (boardId: string) => (await sourceVideos(boardId))[0]

/** The board and the source video frames are cut from. */
export type FrameSource = { boardId: string; brandId: string; sourceId: string; assetId: string; sourceKey: string }

const storedFrames = (s: FrameSource, timesMs: number[]) =>
  db
    .select({ id: photo.id, timeMs: photo.timeMs })
    .from(photo)
    .where(and(eq(photo.boardId, s.boardId), eq(photo.assetId, s.assetId), eq(photo.origin, 'frame'), inArray(photo.timeMs, timesMs)))

/**
 * The photo id of the frame at each of `timesMs` (snapped frame starts), cutting in one container call only the
 * moments the board has no frame of yet. Two callers cutting the same moment converge on one row: each inserts or
 * ignores, reads the winner back, and deletes its own file when it lost. A board deleted meanwhile fails the insert on
 * its foreign key, and the file goes too.
 */
export async function framePhotos(s: FrameSource, timesMs: number[]): Promise<Map<number, string>> {
  const wanted = [...new Set(timesMs)]
  const found = new Map((await storedFrames(s, wanted)).map((r) => [r.timeMs as number, r.id]))
  const missing = wanted.filter((t) => !found.has(t))
  if (missing.length === 0) return found

  const frames = await cutFrames(s.sourceKey, missing)
  const mine = new Map<number, string>()
  for (const [i, frame] of frames.entries()) {
    const id = newId('ph')
    const key = photoKey(s, id)
    await env.MEDIA.put(key, frame.jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
    await db
      .insert(photo)
      .values({ id, boardId: s.boardId, brandId: s.brandId, origin: 'frame', sourceId: s.sourceId, assetId: s.assetId, timeMs: missing[i], r2Key: key, width: frame.width, height: frame.height })
      .onConflictDoNothing()
      .catch(orphaned(key, s.boardId))
    mine.set(missing[i], id)
  }
  const stored = new Map((await storedFrames(s, wanted)).map((r) => [r.timeMs as number, r.id]))
  const lost = [...mine].filter(([t, id]) => stored.get(t) !== id).map(([, id]) => photoKey(s, id))
  if (lost.length) await env.MEDIA.delete(lost)
  return stored
}

/** Every photo of a board with the video moment it shows (an edit shows its source's), oldest first. */
export const boardPhotos = (boardId: string) => db.select({ id: photo.id, timeMs: photo.timeMs }).from(photo).where(eq(photo.boardId, boardId)).orderBy(photo.createdAt)

/** Where a photo of the actor's board lives in R2, for the route that streams it. */
export async function boardPhotoKey(actor: Actor, input: { boardId: string; photoId: string }) {
  const row = await db
    .select({ key: photo.r2Key })
    .from(photo)
    .innerJoin(brand, eq(brand.id, photo.brandId))
    .where(and(eq(photo.id, input.photoId), eq(photo.boardId, input.boardId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return row ? ({ ok: true, key: row.key, contentType: photoContentType(row.key) } as const) : ({ ok: false, error: 'not_found' } as const)
}

export const uploadPhotoInput = z.object({
  boardId: z.string().min(1),
  /** Made by the client before the upload, so a retried upload is the same photo. */
  photoId: Id,
  contentType: z.string(),
  bytes: z.instanceof(Uint8Array),
})

export type UploadedPhoto = { id: string; width: number; height: number }

const storedPhoto = (photoId: string) => db.select({ id: photo.id, boardId: photo.boardId, width: photo.width, height: photo.height }).from(photo).where(eq(photo.id, photoId)).get()

/**
 * Saves a JPEG, PNG or WebP the creator uploaded as a photo of their board, which a slide's image layer can then show.
 * A retry with the same `photoId` returns the photo it saved. Glendy has no tool that lists or places uploads.
 */
export async function uploadPhoto(
  actor: Actor,
  input: z.infer<typeof uploadPhotoInput>,
): Promise<{ ok: true; photo: UploadedPhoto; created: boolean } | { ok: false; error: 'not_found' | 'unsupported_type' | 'too_large' }> {
  const owned = await db
    .select({ boardId: board.id, brandId: board.brandId })
    .from(board)
    .innerJoin(brand, eq(brand.id, board.brandId))
    .where(and(eq(board.id, input.boardId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!owned) return { ok: false, error: 'not_found' }
  const existing = await storedPhoto(input.photoId)
  if (existing) return existing.boardId === owned.boardId ? { ok: true, photo: { id: existing.id, width: existing.width, height: existing.height }, created: false } : { ok: false, error: 'not_found' }

  const type = input.contentType
  const refused = refusal({ type, size: input.bytes.byteLength })
  if (refused || !isImageType(type)) return { ok: false, error: refused ?? 'unsupported_type' }
  const size = imageSize(input.bytes, type)
  if (!size) return { ok: false, error: 'unsupported_type' }

  const key = photoKey(owned, input.photoId, type)
  await env.MEDIA.put(key, input.bytes, { httpMetadata: { contentType: type } })
  const inserted = await db
    .insert(photo)
    .values({ id: input.photoId, ...owned, origin: 'upload', r2Key: key, ...size })
    .onConflictDoNothing()
    .returning({ id: photo.id })
    .catch(orphaned(key, owned.boardId))
  const saved = await storedPhoto(input.photoId)
  if (saved?.boardId === owned.boardId) return { ok: true, photo: { id: saved.id, width: saved.width, height: saved.height }, created: inserted.length > 0 }
  // Another board took the id between the read and the insert, so nothing names this file.
  await env.MEDIA.delete(key)
  return { ok: false, error: 'not_found' }
}

/**
 * For a failed photo row insert: deletes the file it would have named when the board is gone, since nothing will ever
 * name it, then throws again. Any other failure keeps the file for the step's retry.
 */
export const orphaned = (key: string, boardId: string) => async (error: unknown) => {
  const found = await db.select({ id: board.id }).from(board).where(eq(board.id, boardId)).get()
  if (!found) await env.MEDIA.delete(key)
  throw error
}
