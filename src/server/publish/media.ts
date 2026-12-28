// Uploading a file to publish, and serving it to the platforms that fetch media from a URL.
// Bytes go to the MEDIA bucket as an R2 multipart upload, one Worker request per part, so a file can be larger
// than a Worker request body. Meta fetches the file from a short-lived signed URL; the bucket stays private.
import { env } from 'cloudflare:workers'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { MEDIA_CONTENT_TYPES, MEDIA_TYPES, mediaKindOf } from '#/lib/publish'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, media } from '#/server/db/schema'
import { attachment } from '#/server/r2-response'
import { signUntil, verifyUntil } from '#/server/signing'
import type { Actor } from '#/server/social/connect'

/** R2 needs every part but the last to be the same size, and at least 5 MiB. Well under the Worker body limit. */
export const PART_BYTES = 25 * 1024 ** 2
// TikTok may spend an hour fetching after accepting the URL. Allow time for init and clock skew.
const URL_TTL_S = 65 * 60

// Grouped by brand, so deleting a brand's files is one prefix delete.
export const mediaKey = (brandId: string, mediaId: string) => `brands/${brandId}/media/${mediaId}`

/** A video's poster: one small JPEG frame the browser took at upload, for thumbnails. */
export const posterKey = (brandId: string, mediaId: string) => `${mediaKey(brandId, mediaId)}.poster.jpg`
export const POSTER_MAX_BYTES = 1024 ** 2

/** The media id of an export's slide. Fixed, so copying a slide twice finds the first copy, and a job's files show which
 *  export they came from. */
export const exportMediaId = (exportId: string, ordinal: number) => `${exportId}-${ordinal}`

export const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_BYTES))
export const partSize = (size: number, partNumber: number) =>
  partNumber < partCount(size) ? PART_BYTES : size - PART_BYTES * (partCount(size) - 1)

export type MediaView = Pick<
  typeof media.$inferSelect,
  'id' | 'kind' | 'status' | 'fileName' | 'contentType' | 'sizeBytes' | 'durationMs' | 'width' | 'height'
>

export const MEDIA_VIEW = {
  id: media.id,
  kind: media.kind,
  status: media.status,
  fileName: media.fileName,
  contentType: media.contentType,
  sizeBytes: media.sizeBytes,
  durationMs: media.durationMs,
  width: media.width,
  height: media.height,
}

/** The media row, if `userId` owns its brand. */
export function ownedMedia(userId: string, mediaId: string) {
  return db
    .select({ ...MEDIA_VIEW, brandId: media.brandId, uploadId: media.uploadId })
    .from(media)
    .innerJoin(brand, eq(brand.id, media.brandId))
    .where(and(eq(media.id, mediaId), eq(brand.ownerUserId, userId)))
    .get()
}

/** Ready files the actor owns, all of one brand, in the order asked for. */
export async function ownedFiles(actor: Actor, mediaIds: readonly string[]) {
  const rows = await db
    .select({ ...MEDIA_VIEW, brandId: media.brandId })
    .from(media)
    .innerJoin(brand, eq(brand.id, media.brandId))
    .where(and(inArray(media.id, [...mediaIds]), eq(brand.ownerUserId, actor.userId)))
  const files = mediaIds.flatMap((id) => rows.find((row) => row.id === id) ?? [])
  if (files.length !== mediaIds.length || files.some((file) => file.brandId !== files[0].brandId)) return { ok: false, error: 'not_found' } as const
  if (files.some((file) => file.status !== 'ready')) return { ok: false, error: 'media_not_ready' } as const
  return { ok: true, brandId: files[0].brandId, files } as const
}

const dimension = z.number().int().positive().max(100_000).nullable()

export const startUploadInput = z
  .object({
    brandId: z.string().min(1),
    fileName: z.string().trim().min(1).max(200),
    contentType: z.enum(MEDIA_CONTENT_TYPES),
    sizeBytes: z.number().int().positive(),
    durationMs: z.number().int().positive().nullable(),
    width: dimension,
    height: dimension,
  })
  .refine((i) => i.sizeBytes <= MEDIA_TYPES[mediaKindOf(i.contentType)].maxBytes, { message: 'too_large', path: ['sizeBytes'] })
  // The platforms' duration limits are checked against it, so a video must say how long it is.
  .refine((i) => mediaKindOf(i.contentType) === 'image' || i.durationMs !== null, { message: 'duration', path: ['durationMs'] })

export type StartUploadResult =
  | { ok: true; mediaId: string; partBytes: number; partCount: number }
  | { ok: false; error: 'not_found' }

/** Opens an upload. The client then sends each part to `uploadPart` and finishes with `completeUpload`. */
export async function startUpload(actor: Actor, input: z.infer<typeof startUploadInput>): Promise<StartUploadResult> {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }
  const id = crypto.randomUUID()
  const upload = await env.MEDIA.createMultipartUpload(mediaKey(input.brandId, id), {
    httpMetadata: { contentType: input.contentType },
  })
  await db.insert(media).values({
    id,
    ...input,
    uploadedByUserId: actor.userId,
    kind: mediaKindOf(input.contentType),
    status: 'uploading',
    uploadId: upload.uploadId,
  })
  return { ok: true, mediaId: id, partBytes: PART_BYTES, partCount: partCount(input.sizeBytes) }
}

export const uploadPartInput = z.object({
  mediaId: z.string().min(1),
  partNumber: z.coerce.number().int().positive(),
  contentLength: z.coerce.number().int().nonnegative(),
})

export type UploadPartResult =
  | { ok: true; part: { partNumber: number; etag: string } }
  | { ok: false; error: 'not_found' | 'bad_part' | 'upload_expired' }

/** Stores one part. Sending a part again replaces it, so a retried request is safe. */
export async function uploadPart(
  actor: Actor,
  input: z.infer<typeof uploadPartInput>,
  body: ReadableStream,
): Promise<UploadPartResult> {
  const row = await ownedMedia(actor.userId, input.mediaId)
  if (!row || row.status !== 'uploading' || !row.uploadId) return { ok: false, error: 'not_found' }
  const { partNumber, contentLength } = input
  if (partNumber > partCount(row.sizeBytes) || contentLength !== partSize(row.sizeBytes, partNumber)) {
    return { ok: false, error: 'bad_part' }
  }
  const upload = env.MEDIA.resumeMultipartUpload(mediaKey(row.brandId, row.id), row.uploadId)
  const part = await upload.uploadPart(partNumber, body)
  return { ok: true, part: { partNumber: part.partNumber, etag: part.etag } }
}

export const completeUploadInput = z.object({
  mediaId: z.string().min(1),
  parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1) })).min(1),
})

export type CompleteUploadResult = { ok: true; media: MediaView } | { ok: false; error: 'not_found' | 'bad_part' }

/** Joins the parts into the file. Completing an upload that is already complete returns it again. */
export async function completeUpload(
  actor: Actor,
  input: z.infer<typeof completeUploadInput>,
): Promise<CompleteUploadResult> {
  const row = await ownedMedia(actor.userId, input.mediaId)
  if (!row) return { ok: false, error: 'not_found' }
  if (row.status === 'ready') return { ok: true, media: row }
  // Glendy is downloading it from a URL (./import-video.ts).
  if (!row.uploadId) return { ok: false, error: 'not_found' }
  const parts = [...input.parts].sort((a, b) => a.partNumber - b.partNumber)
  if (parts.length !== partCount(row.sizeBytes) || parts.some((p, i) => p.partNumber !== i + 1)) {
    return { ok: false, error: 'bad_part' }
  }
  // An agent's video, whose length only finalizeVideoUpload reads. The platforms' limits are checked against it.
  if (row.kind === 'video' && row.durationMs === null) return { ok: false, error: 'not_found' }
  const object = await env.MEDIA.resumeMultipartUpload(mediaKey(row.brandId, row.id), row.uploadId).complete(parts)
  if (object.size !== row.sizeBytes) {
    await env.MEDIA.delete(object.key)
    await db.delete(media).where(eq(media.id, row.id))
    return { ok: false, error: 'bad_part' }
  }
  await db.update(media).set({ status: 'ready', uploadId: null }).where(eq(media.id, row.id))
  return { ok: true, media: { ...row, status: 'ready' } }
}

const URL_PURPOSE = 'glendy media url v1'

/** A URL that serves the file to anyone holding it, for 65 minutes. For platforms that fetch media themselves. */
export async function signedMediaUrl(mediaId: string, now = Date.now()) {
  const { expires, sig } = await signUntil(URL_PURPOSE, mediaId, URL_TTL_S, now)
  const url = new URL(`/api/media/${mediaId}/file`, env.BETTER_AUTH_URL)
  url.search = new URLSearchParams({ expires: String(expires), sig }).toString()
  return url.toString()
}

/** Serves a signed media URL, with Range support. Anything wrong is a bare 404, so a URL reveals nothing. */
export async function serveSignedMedia(mediaId: string, request: Request, now = Date.now()) {
  const query = new URL(request.url).searchParams
  if (!(await verifyUntil(URL_PURPOSE, mediaId, query.get('expires') ?? '', query.get('sig') ?? '', now))) return notFound()
  const row = await db.select({ brandId: media.brandId, status: media.status }).from(media).where(eq(media.id, mediaId)).get()
  if (row?.status !== 'ready') return notFound()
  return mediaResponse(mediaKey(row.brandId, mediaId), request, { 'cache-control': 'private, no-store' })
}

/** Serves a ready file to its owner, with Range support so a <video> can seek; `?download=1` sends it as its file name.
 *  A file never changes, so it caches. */
export async function serveOwnedMedia(actor: Actor | null, mediaId: string, request: Request) {
  const row = actor && (await ownedMedia(actor.userId, mediaId))
  if (row?.status !== 'ready') return notFound()
  const download = new URL(request.url).searchParams.get('download') === '1'
  return mediaResponse(mediaKey(row.brandId, mediaId), request, {
    'cache-control': 'private, max-age=31536000, immutable',
    ...(download ? { 'content-disposition': attachment(row.fileName) } : {}),
  })
}

/** Whether these bytes are a poster: a JPEG up to POSTER_MAX_BYTES. */
export function isPosterJpeg(jpeg: ArrayBuffer) {
  const head = new Uint8Array(jpeg, 0, Math.min(2, jpeg.byteLength))
  return jpeg.byteLength <= POSTER_MAX_BYTES && head[0] === 0xff && head[1] === 0xd8
}

export type SavePosterResult = { ok: true } | { ok: false; error: 'not_found' | 'bad_poster' }

/** Saves a video's poster, a JPEG up to POSTER_MAX_BYTES. Saving it again replaces it. */
export async function savePoster(actor: Actor, mediaId: string, jpeg: ArrayBuffer): Promise<SavePosterResult> {
  const row = await ownedMedia(actor.userId, mediaId)
  if (row?.kind !== 'video') return { ok: false, error: 'not_found' }
  if (!isPosterJpeg(jpeg)) return { ok: false, error: 'bad_poster' }
  await env.MEDIA.put(posterKey(row.brandId, mediaId), jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
  return { ok: true }
}

/** Serves a video's poster to its owner; a 404 when it has none, and the thumbnail shows a play tile instead. */
export async function serveOwnedPoster(actor: Actor | null, mediaId: string, request: Request) {
  const row = actor && (await ownedMedia(actor.userId, mediaId))
  if (!row) return notFound()
  return mediaResponse(posterKey(row.brandId, mediaId), request, { 'cache-control': 'private, max-age=3600' })
}

const notFound = () => new Response('Not found', { status: 404 })

async function mediaResponse(key: string, request: Request, extra: Record<string, string>) {
  const object = await env.MEDIA.get(key, { range: request.headers })
  if (!object) return notFound()
  const headers = new Headers({ etag: object.httpEtag, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', ...extra })
  object.writeHttpMetadata(headers)
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined
  const partial = request.headers.has('range') && range !== undefined
  const offset = !partial ? 0 : range.suffix !== undefined ? Math.max(0, object.size - range.suffix) : (range.offset ?? 0)
  const length = !partial ? object.size : (range.length ?? object.size - offset)
  headers.set('content-length', String(length))
  if (partial) headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`)
  if (request.method === 'HEAD') {
    await object.body.cancel()
    return new Response(null, { status: partial ? 206 : 200, headers })
  }
  return new Response(object.body, { status: partial ? 206 : 200, headers })
}

/** A ready file's bytes, or the range [offset, offset + length). For platforms that take an upload. */
export async function readMedia(brandId: string, mediaId: string, range?: { offset: number; length: number }) {
  const object = await env.MEDIA.get(mediaKey(brandId, mediaId), range ? { range } : {})
  if (!object) throw new Error('media missing from the bucket')
  return object.arrayBuffer()
}
