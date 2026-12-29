// Videos an agent uploads to publish (MCP request_media_upload and finalize_media_upload). They take the composer's
// path, an R2 multipart upload through startUpload and uploadPart, with two differences: a signed URL stands in for the
// session, and the server keeps the part etags and reads the video itself, where the browser does both for the composer.
// A video at a public URL is downloaded instead (./import-video.ts), then finalized here too.
import { env } from 'cloudflare:workers'
import { and, eq, inArray, lt } from 'drizzle-orm'
import { z } from 'zod'
import { shellQuote } from '#/lib/format'
import { cutFrames, probe } from '#/server/carousel/media'
import { db } from '#/server/db/client'
import { brandAsset, media } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import { signUntil, verifyUntil } from '#/server/signing'
import type { Actor } from '#/server/social/connect'
import { sniffVideoType, videoDownload, type VideoContentType, type VideoDownload } from './import-video'
import { mediaKey, ownedMedia, partCount, posterKey, readMedia, savePoster, startUpload, uploadPart, type UploadPartResult } from './media'

/** Long enough for 1 GiB on a slow connection, and inside the day that staging/ keeps the part etags. */
const PART_URL_SECONDS = 6 * 3600
const PART_PURPOSE = 'glendy media part put v1'
/** R2 aborts an unfinished multipart upload after 7 days, so an older row can never finish. */
const KEEP_UNFINISHED_MS = 7 * 86_400_000
/** One sweep's share: D1 binds at most 100 parameters in a query. */
const PRUNE_BATCH = 90

export type SignedParts = {
  method: 'PUT'
  /** Where part {partNumber} goes, from 1. */
  partUrl: string
  partBytes: number
  partCount: number
  /** Uploads the whole file, a part at a time. */
  uploadCommand: string
  expiresAt: string
}
export type VideoSlot = { uploadToken: string } & SignedParts

/** Opens a video's upload and signs the URL its parts go to. One signature covers the file's parts, and nothing else. */
export async function requestVideoUpload(
  actor: Actor,
  file: { brandId: string; path: string; fileName: string; contentType: VideoContentType; sizeBytes: number },
  now: Date,
): Promise<VideoSlot> {
  const { path, ...input } = file
  // finalizeVideoUpload fills in the length and the size, read from the file.
  const opened = await startUpload(actor, { ...input, durationMs: null, width: null, height: null })
  if (!opened.ok) throw new Error(`video upload not opened: ${opened.error}`)
  return { uploadToken: opened.mediaId, ...(await signedParts(PART_PURPOSE, opened.mediaId, `/api/media/${opened.mediaId}/parts/`, path, opened, now.getTime())) }
}

/** The signed URL that takes a file's parts at `partsPath`, and the command that sends the file at the local `path` there, or only its `parts`. */
export async function signedParts(purpose: string, message: string, partsPath: string, path: string, opened: { partBytes: number; partCount: number }, now = Date.now(), parts?: number[]): Promise<SignedParts> {
  const { expires, sig } = await signUntil(purpose, message, PART_URL_SECONDS, now)
  const url = (part: string) => `${new URL(partsPath, env.BETTER_AUTH_URL)}${part}?${new URLSearchParams({ expires: String(expires), sig })}`
  return {
    method: 'PUT',
    partUrl: url('{partNumber}'),
    partBytes: opened.partBytes,
    partCount: opened.partCount,
    // curl reads each part from stdin, so it knows the part's length and can retry it. The subshell keeps `exit` from closing the agent's shell.
    uploadCommand: `(for n in ${parts ? parts.join(' ') : `$(seq 1 ${opened.partCount})`}; do dd if=${shellQuote(path)} bs=${opened.partBytes} skip=$((n-1)) count=1 2>/dev/null | curl -sS -f --retry 3 -o /dev/null -X PUT -H 'content-type: application/octet-stream' --data-binary @- "${url('${n}')}" || exit 1; done)`,
    expiresAt: new Date(expires * 1000).toISOString(),
  }
}

/** Each part's etag, as an empty object's metadata: a key per part, so parts sent at the same time never overwrite each other's. */
export const etagPrefix = (brandId: string, fileId: string) => `staging/${brandId}/${fileId}/`

export const saveEtag = (prefix: string, part: SentPart) => env.MEDIA.put(`${prefix}${part.partNumber}`, '', { customMetadata: { etag: part.etag } })

/** The parts of a file that have arrived, in order, and the numbers of those that haven't. */
export async function sentParts(prefix: string, count: number) {
  const etags = new Map<number, string>()
  let cursor: string | undefined
  do {
    const page = await env.MEDIA.list({ prefix, include: ['customMetadata'], cursor })
    for (const o of page.objects) etags.set(Number(o.key.slice(prefix.length)), o.customMetadata?.etag ?? '')
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  const numbers = Array.from({ length: count }, (_, i) => i + 1)
  const parts: SentPart[] = numbers.flatMap((partNumber) => (etags.has(partNumber) ? [{ partNumber, etag: etags.get(partNumber) as string }] : []))
  return { parts, missingParts: numbers.filter((n) => !etags.has(n)) }
}
type SentPart = { partNumber: number; etag: string }

/** Stores one part PUT to a signed part URL, for the user who asked for the URL. */
export async function receiveVideoPart(mediaId: string, partNumber: string, request: Request, now = Date.now()): Promise<UploadPartResult | { ok: false; error: 'forbidden' }> {
  const query = new URL(request.url).searchParams
  if (!(await verifyUntil(PART_PURPOSE, mediaId, query.get('expires') ?? '', query.get('sig') ?? '', now))) return { ok: false, error: 'forbidden' }
  const row = await db.select({ brandId: media.brandId, userId: media.uploadedByUserId }).from(media).where(eq(media.id, mediaId)).get()
  const input = partInput.safeParse({ partNumber, contentLength: request.headers.get('content-length') })
  if (!row) return { ok: false, error: 'not_found' }
  if (!input.success || !request.body) return { ok: false, error: 'bad_part' }
  const stored = await uploadPart({ userId: row.userId }, { mediaId, ...input.data }, request.body)
  if (stored.ok) await saveEtag(etagPrefix(row.brandId, mediaId), stored.part)
  return stored
}
const partInput = z.object({ partNumber: z.coerce.number(), contentLength: z.coerce.number() })

export type FinalizedVideo = { mediaId: string; brandId: string; kind: 'video'; sizeBytes: number; durationMs: number | null; width: number | null; height: number | null }
export type FinalizeVideoResult =
  | ({ ok: true } & FinalizedVideo)
  | { ok: false; error: 'not_found' | 'bad_part' | 'in_progress' | 'invalid_video' | 'processing_failed' }
  | Extract<VideoDownload, { ok: false }>
  | { ok: false; error: 'not_uploaded'; missingParts: number[] }

/**
 * Joins a video's parts, or waits until `deadline` for its download, then reads its length, size and poster frame from
 * the file and marks it ready to post. Safe to repeat at any point: a file already joined is only read again, and a ready
 * one is returned as it is. A file ffmpeg can't read stays unfinished, so asking again gives the same answer until
 * pruneVideoUploads removes it.
 */
export async function finalizeVideoUpload(actor: Actor, mediaId: string, deadline: number): Promise<FinalizeVideoResult> {
  const row = await ownedMedia(actor.userId, mediaId)
  if (row?.kind !== 'video') return { ok: false, error: 'not_found' }
  const { brandId } = row
  let { sizeBytes, contentType } = row
  const done = (facts: Pick<FinalizedVideo, 'durationMs' | 'width' | 'height'>): FinalizeVideoResult => ({ ok: true, mediaId, brandId, kind: 'video', sizeBytes, durationMs: facts.durationMs, width: facts.width, height: facts.height })
  if (row.status === 'ready') return done(row)

  const key = mediaKey(brandId, mediaId)
  const etags = etagPrefix(brandId, mediaId)
  if (!row.uploadId) {
    const download = await videoDownload(mediaId, deadline)
    if (!download.ok) return download
    ;({ sizeBytes, contentType } = download)
  } else if (!(await env.MEDIA.head(key))) {
    const { parts, missingParts } = await sentParts(etags, partCount(sizeBytes))
    const joined =
      !missingParts.length &&
      (await env.MEDIA.resumeMultipartUpload(key, row.uploadId)
        .complete(parts)
        .catch((error: unknown) => console.error('video parts did not join', { mediaId, error: String(error) })))
    // Another finalize may have joined them, and removed their etags, since the first look.
    if (!joined && !(await env.MEDIA.head(key))) return missingParts.length ? { ok: false, error: 'not_uploaded', missingParts } : { ok: false, error: 'bad_part' }
  }

  let facts: Awaited<ReturnType<typeof readVideo>>
  try {
    facts = sniffVideoType(new Uint8Array(await readMedia(brandId, mediaId, { offset: 0, length: 12 }))) && (await readVideo(key))
  } catch (error) {
    console.error('video not read', { mediaId, error: String(error) })
    captureServerException(error, 'mcp_tool')
    return { ok: false, error: 'processing_failed' }
  }
  if (!facts) return { ok: false, error: 'invalid_video' }
  const { poster, ...size } = facts
  // Thumbnails show a play tile without a poster.
  await toJpeg(poster, 480).then((jpeg) => savePoster(actor, mediaId, jpeg)).catch((error: unknown) => console.warn('video poster not saved', { mediaId, error: String(error) }))
  await db.update(media).set({ ...size, sizeBytes, contentType, status: 'ready', uploadId: null }).where(eq(media.id, mediaId))
  await env.MEDIA.delete(Array.from({ length: partCount(sizeBytes) }, (_, i) => `${etags}${i + 1}`))
  return done(size)
}

/** The video's length, and its first frame, whose size is the video's as shown (ffprobe gives a phone video's unrotated). Null when it isn't a video ffmpeg can read. */
export async function readVideo(key: string) {
  try {
    const { durationMs } = await probe(key)
    const [frame] = await cutFrames(key, [Math.min(100, Math.floor(durationMs / 2))])
    return { durationMs, width: frame.width, height: frame.height, poster: frame.jpeg }
  } catch (error) {
    // probe refuses a file with no length; the container names these two when ffmpeg ran and found no picture.
    if (error instanceof z.ZodError || /"(ffmpeg_failed|no_frame)"/.test(String(error))) return null
    throw error
  }
}

export const toJpeg = async (bytes: Uint8Array<ArrayBuffer>, width: number) =>
  (await env.IMAGES.input(new Blob([bytes]).stream()).transform({ width, fit: 'scale-down' }).output({ format: 'image/jpeg', quality: 85, anim: false })).response().arrayBuffer()

/**
 * A picture of the brand's Uploads as a JPEG a Reel's cover can use, or null when the brand has no such picture. Its media
 * id is fixed by the upload, so every target and every retry shares one copy.
 */
async function coverFromUpload(actor: Actor, brandId: string, uploadId: string): Promise<string | null> {
  const id = `cover-${uploadId}`
  if (await db.select({ id: media.id }).from(media).where(and(eq(media.id, id), eq(media.brandId, brandId))).get()) return id
  const upload = await db
    .select({ r2Key: brandAsset.r2Key, fileName: brandAsset.fileName })
    .from(brandAsset)
    .where(and(eq(brandAsset.id, uploadId), eq(brandAsset.brandId, brandId), eq(brandAsset.kind, 'photo'), eq(brandAsset.status, 'ready')))
    .get()
  const object = upload && (await env.MEDIA.get(upload.r2Key))
  if (!object) return null
  const jpeg = await toJpeg(new Uint8Array(await object.arrayBuffer()), 1080)
  await env.MEDIA.put(mediaKey(brandId, id), jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
  await db
    .insert(media)
    .values({ id, brandId, uploadedByUserId: actor.userId, kind: 'image', status: 'ready', fileName: upload.fileName, contentType: 'image/jpeg', sizeBytes: jpeg.byteLength })
    .onConflictDoNothing()
  return id
}

/** A target's settings, with a Reel cover that names a picture in Uploads ("as_…") swapped for its media copy. */
export async function withUploadedCover(actor: Actor, brandId: string, settings: Record<string, unknown>) {
  const cover = coverOfUpload.safeParse(settings.cover)
  // Left as it is when the brand has no such picture, so the post's own check refuses it.
  const mediaId = cover.success && (await coverFromUpload(actor, brandId, cover.data.mediaId))
  return mediaId ? { ...settings, cover: { kind: 'image', mediaId } } : settings
}
const coverOfUpload = z.object({ kind: z.literal('image'), mediaId: z.string().startsWith('as_') })

/** Removes files whose upload never finished, from an agent or the composer (called from the scheduled Worker cron). */
export async function pruneVideoUploads(now = new Date()) {
  const stale = await db
    .select({ id: media.id, brandId: media.brandId })
    .from(media)
    .where(and(eq(media.status, 'uploading'), lt(media.createdAt, new Date(now.getTime() - KEEP_UNFINISHED_MS))))
    .limit(PRUNE_BATCH)
  if (!stale.length) return
  // A finalize that stopped after joining the parts leaves the file in R2. Files go first, so a failed delete is tried again.
  await env.MEDIA.delete(stale.flatMap((row) => [mediaKey(row.brandId, row.id), posterKey(row.brandId, row.id)]))
  await db.delete(media).where(inArray(media.id, stale.map((row) => row.id)))
}
