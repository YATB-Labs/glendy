// Uploading a file to publish, and serving it to the platforms that fetch media from a URL.
// Bytes go to the MEDIA bucket as an R2 multipart upload, one Worker request per part, so a file can be larger
// than a Worker request body. Meta fetches the file from a short-lived signed URL; the bucket stays private.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { MEDIA_CONTENT_TYPES, MEDIA_TYPES, mediaKindOf } from '#/lib/publish'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, media } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'

/** R2 needs every part but the last to be the same size, and at least 5 MiB. Well under the Worker body limit. */
export const PART_BYTES = 25 * 1024 ** 2
const URL_TTL_S = 60 * 60

// Grouped by brand, so deleting a brand's files is one prefix delete.
const mediaKey = (brandId: string, mediaId: string) => `brands/${brandId}/media/${mediaId}`

const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_BYTES))
const partSize = (size: number, partNumber: number) =>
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
function ownedMedia(userId: string, mediaId: string) {
  return db
    .select({ ...MEDIA_VIEW, brandId: media.brandId, uploadId: media.uploadId })
    .from(media)
    .innerJoin(brand, eq(brand.id, media.brandId))
    .where(and(eq(media.id, mediaId), eq(brand.ownerUserId, userId)))
    .get()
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
  | { ok: false; error: 'not_found' | 'bad_part' }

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
  if (row.status === 'ready' || !row.uploadId) return { ok: true, media: { ...row, status: 'ready' } }
  const parts = [...input.parts].sort((a, b) => a.partNumber - b.partNumber)
  if (parts.length !== partCount(row.sizeBytes) || parts.some((p, i) => p.partNumber !== i + 1)) {
    return { ok: false, error: 'bad_part' }
  }
  const object = await env.MEDIA.resumeMultipartUpload(mediaKey(row.brandId, row.id), row.uploadId).complete(parts)
  if (object.size !== row.sizeBytes) {
    await env.MEDIA.delete(object.key)
    await db.delete(media).where(eq(media.id, row.id))
    return { ok: false, error: 'bad_part' }
  }
  await db.update(media).set({ status: 'ready', uploadId: null }).where(eq(media.id, row.id))
  return { ok: true, media: { ...row, status: 'ready' } }
}

let signingKey: Promise<CryptoKey> | undefined
/** An HMAC key derived from TOKEN_ENCRYPTION_KEY, so signed URLs need no secret of their own. */
function urlKey() {
  signingKey ??= crypto.subtle
    .importKey('raw', Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64'), 'HKDF', false, ['deriveKey'])
    .then((base) =>
      crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode('glendy media url v1') },
        base,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify'],
      ),
    )
  return signingKey
}

const signed = (mediaId: string, expires: number) => new TextEncoder().encode(`${mediaId}.${expires}`)

/** A URL that serves the file to anyone holding it, for an hour. For platforms that fetch media themselves. */
export async function signedMediaUrl(mediaId: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + URL_TTL_S
  const sig = Buffer.from(await crypto.subtle.sign('HMAC', await urlKey(), signed(mediaId, expires))).toString('base64url')
  const url = new URL(`/api/media/${mediaId}/file`, env.BETTER_AUTH_URL)
  url.search = new URLSearchParams({ expires: String(expires), sig }).toString()
  return url.toString()
}

async function validSignature(mediaId: string, expires: string, sig: string, now: number) {
  const at = Number(expires)
  if (!Number.isInteger(at) || at * 1000 < now) return false
  return crypto.subtle.verify('HMAC', await urlKey(), Buffer.from(sig, 'base64url'), signed(mediaId, at))
}

/** Serves a signed media URL, with Range support. Anything wrong is a bare 404, so a URL reveals nothing. */
export async function serveSignedMedia(mediaId: string, request: Request, now = Date.now()) {
  const query = new URL(request.url).searchParams
  const notFound = new Response('Not found', { status: 404 })
  if (!(await validSignature(mediaId, query.get('expires') ?? '', query.get('sig') ?? '', now))) return notFound
  const row = await db.select({ brandId: media.brandId, status: media.status }).from(media).where(eq(media.id, mediaId)).get()
  if (row?.status !== 'ready') return notFound
  const object = await env.MEDIA.get(mediaKey(row.brandId, mediaId), { range: request.headers })
  if (!object) return notFound
  const headers = new Headers({
    etag: object.httpEtag,
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  })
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
