// Slide photos (docs/design/carousel-boards.md, "photo"): frames cut from a board's source video, stored as JPEGs in R2
// with a photo row each. A moment is cut once per board and every carousel on it reuses the frame.
import { env } from 'cloudflare:workers'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { newId } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { board, boardSource, brand, photo, post, postAsset, socialAccount } from '#/server/db/schema'
import { photoKey } from './keys'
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
  return row ? ({ ok: true, key: row.key, contentType: 'image/jpeg' } as const) : ({ ok: false, error: 'not_found' } as const)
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
