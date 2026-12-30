// Signed uploads for agents with files on their own disk (MCP request_media_upload and finalize_media_upload). The
// agent PUTs each file to a short-lived Glendy URL (receiveMediaUpload), which stores it under staging/ in MEDIA, so the
// bytes never pass through a tool call and no Cloudflare credential beyond the MEDIA binding is needed. Each file is a
// library row from the start, `uploading` until finalize checks the real bytes, stores them where every upload lives
// and marks it ready (or `failed`), so the library's own reads, which show only ready rows, hide it until then. Staged
// files nobody finalizes expire by the bucket's lifecycle rule on staging/ (README). A video goes to the brand's files
// to publish instead of the library: in parts (../publish/agent-upload.ts), or from a public URL that Glendy downloads
// (../publish/import-video.ts).
import { env } from 'cloudflare:workers'
import { and, eq, inArray, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import { requireBrand, ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brandAsset } from '#/server/db/schema'
import { startAnalysis } from './analysis'
import { brandAssetRow, MAX_BRAND_ASSET_BYTES } from './assets'
import { signUntil, verifyUntil } from '#/server/signing'
import { baseName, shellQuote } from '#/lib/format'
import { AGENT_VIDEO_MAX_BYTES, MEDIA_TYPES } from '#/lib/publish'
import { finalizeVideoUpload, requestVideoUpload, type FinalizeVideoResult, type VideoSlot } from '#/server/publish/agent-upload'
import { startVideoImports, type VideoContentType } from '#/server/publish/import-video'
import { canFetchRemoteUrl } from '#/server/remote-file'
import { dropParts } from '#/server/videos/files'
import { MCP_IMAGE_TYPES, readStreamBounded, sniffImageType } from './upload-media'

type Actor = { userId: string }

/** How long an upload URL works. The agent PUTs right after asking. */
export const UPLOAD_URL_SECONDS = 15 * 60
/** How long finalize waits for a crashed finalize before it takes the token over. */
const CLAIM_MS = 2 * 60_000
/** Unfinished rows outlive their staging objects (one day, by the lifecycle rule) so a late finalize still answers. */
const KEEP_UNFINISHED_MS = 7 * 86_400_000
const MAX_FILES = 20
const MAX_VIDEO_URLS = 5
/** How long one finalize call waits for downloads, so a short video needs no second call. */
const DOWNLOAD_WAIT_MS = 20_000
/** Tokens finalized at once. Each holds its file (up to 10 MiB) in memory, and a Worker has 128 MB. */
const FINALIZE_AT_ONCE = 4
const VIDEO_TYPES = MEDIA_TYPES.video.contentTypes
const isVideo = (contentType: string): contentType is VideoContentType => (VIDEO_TYPES as readonly string[]).includes(contentType)

export const requestMediaUploadInput = z.object({
  brandId: z.string().min(1).optional().describe("Brand id. Omit to use the active brand."),
  files: z
    .array(
      z
        .object({
          fileName: z.string().trim().min(1).max(1024).describe('The local path of the file, or its name. The upload commands use it as the path to upload.'),
          contentType: z.enum([...MCP_IMAGE_TYPES, ...VIDEO_TYPES]).describe("The file's type. A video (MP4 or MOV) is for publishing with schedule_post; an image joins the Uploads library."),
          size: z.number().int().min(1).max(AGENT_VIDEO_MAX_BYTES).describe("The file's exact size in bytes (max 10 MiB for an image, 1 GiB for a video)."),
          name: z.string().trim().min(1).max(120).optional().describe('Optional display name for an image. Omit to let Glendy name it automatically.'),
        })
        .refine((file) => isVideo(file.contentType) || file.size <= MAX_BRAND_ASSET_BYTES, { message: 'An image can be at most 10 MiB', path: ['size'] }),
    )
    .max(MAX_FILES)
    .default([])
    .describe('Files on your local disk.'),
  videoUrls: z
    .array(z.string().trim().min(1).max(2048))
    .max(MAX_VIDEO_URLS)
    .default([])
    .describe('Public HTTPS links straight to MP4 or MOV files (max 1 GiB each), for Glendy to download. A page that plays a video, such as a YouTube link, is not a file.'),
})

export type UploadSlot = { fileName: string; uploadToken: string; uploadUrl: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string }

export type RequestMediaUploadResult =
  | { ok: true; brandId: string; uploads: (UploadSlot | ({ fileName: string } & VideoSlot) | { sourceUrl: string; uploadToken: string })[]; curlExample?: string }
  | { ok: false; error: 'not_found' | 'rate_limited' | 'invalid_source' }
  | { ok: false; error: 'blocked_url'; url: string }

export const finalizeMediaUploadInput = z.object({
  uploadTokens: z.array(z.string().min(1).max(100)).min(1).max(MAX_FILES + MAX_VIDEO_URLS).describe('The uploadTokens request_media_upload returned, for files you have PUT and for videoUrls.'),
})

export type FinalizeError = 'not_found' | 'not_uploaded' | 'expired' | 'in_progress' | 'size_mismatch' | 'invalid_image'
export type FinalizeResult = { uploadToken: string } & ({ ok: true; uploadId: string; brandId: string } | { ok: false; error: FinalizeError } | FinalizeVideoResult)
type Rejection = 'size_mismatch' | 'invalid_image'

const PUT_PURPOSE = 'glendy media upload put v1'

const stagingKey = (brandId: string, token: string) => `staging/${brandId}/${token}`

/**
 * Mints one signed PUT URL per file, to receiveMediaUpload. Each URL accepts only the file's declared content type and
 * exact size, until finalize claims it or UPLOAD_URL_SECONDS pass. A video gets a URL for its parts instead, and a video
 * at a public URL starts downloading.
 */
export async function requestMediaUpload(actor: Actor, raw: z.input<typeof requestMediaUploadInput>, now = new Date()): Promise<RequestMediaUploadResult> {
  const input = requestMediaUploadInput.parse(raw)
  if (!input.files.length && !input.videoUrls.length) return { ok: false, error: 'invalid_source' }
  const brand = await ownedBrand(actor, input.brandId)
  if (!brand) return { ok: false, error: 'not_found' }
  if (env.MEDIA_UPLOAD_LIMITER && !(await env.MEDIA_UPLOAD_LIMITER.limit({ key: actor.userId })).success) return { ok: false, error: 'rate_limited' }

  const blocked = input.videoUrls.find((url) => !canFetchRemoteUrl(url))
  if (blocked !== undefined) return { ok: false, error: 'blocked_url', url: blocked }
  // First, so a refusal opens no other upload.
  const imports = input.videoUrls.length ? await startVideoImports(actor, brand.id, input.videoUrls) : []
  if (!imports) return { ok: false, error: 'rate_limited' }

  const rows = input.files.map((file) =>
    isVideo(file.contentType) ? null : brandAssetRow(actor, { brandId: brand.id, fileName: baseName(file.fileName), contentType: file.contentType, sizeBytes: file.size, name: file.name }, 'uploading'),
  )
  // One statement per row: D1 caps a query at 100 bound parameters, and a row binds 12, so one multi-row insert fails past 8 files.
  const [insert, ...inserts] = rows.flatMap((row) => (row ? [db.insert(brandAsset).values({ ...row, createdAt: now, updatedAt: now })] : []))
  if (insert) await db.batch([insert, ...inserts])
  const uploads = await Promise.all(
    rows.map(async (row, i): Promise<UploadSlot | ({ fileName: string } & VideoSlot)> => {
      const file = input.files[i]
      if (!row) return { fileName: file.fileName, ...(await requestVideoUpload(actor, { brandId: brand.id, path: file.fileName, fileName: baseName(file.fileName).slice(-200), contentType: file.contentType as VideoContentType, sizeBytes: file.size }, now)) }
      const headers = { 'content-type': row.contentType, 'content-length': String(row.sizeBytes) }
      const { expires, sig } = await signUntil(PUT_PURPOSE, row.id, UPLOAD_URL_SECONDS, now.getTime())
      const url = new URL(`/api/media-uploads/${row.id}`, env.BETTER_AUTH_URL)
      url.search = new URLSearchParams({ expires: String(expires), sig }).toString()
      return { fileName: file.fileName, uploadToken: row.id, uploadUrl: url.toString(), method: 'PUT', headers, expiresAt: new Date(expires * 1000).toISOString() }
    }),
  )
  const first = uploads.find((upload) => 'uploadUrl' in upload)
  const curlExample = first && `curl -sS -f -X PUT ${Object.entries(first.headers).map(([k, v]) => `-H ${shellQuote(`${k}: ${v}`)}`).join(' ')} --upload-file ${shellQuote(first.fileName)} ${shellQuote(first.uploadUrl)}`
  return { ok: true, brandId: brand.id, uploads: [...uploads, ...imports], curlExample }
}

export type ReceiveResult = { ok: true } | { ok: false; error: 'forbidden' | 'not_found' | 'closed' | 'wrong_content_type' | 'size_mismatch' }

/**
 * Stores the body of a PUT to a request_media_upload URL under staging/, if the URL's signature holds and the body is
 * the declared type and exact size. It takes the file only while its row is `uploading`, so nothing replaces a file
 * once finalize has claimed it. A retried PUT overwrites the staged file.
 */
export async function receiveMediaUpload(token: string, request: Request, now = new Date()): Promise<ReceiveResult> {
  const query = new URL(request.url).searchParams
  if (!(await verifyUntil(PUT_PURPOSE, token, query.get('expires') ?? '', query.get('sig') ?? '', now.getTime()))) return { ok: false, error: 'forbidden' }
  const row = await db.select({ brandId: brandAsset.brandId, status: brandAsset.status, contentType: brandAsset.contentType, sizeBytes: brandAsset.sizeBytes }).from(brandAsset).where(eq(brandAsset.id, token)).get()
  if (!row) return { ok: false, error: 'not_found' }
  if (row.status !== 'uploading') return { ok: false, error: 'closed' }
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== row.contentType) return { ok: false, error: 'wrong_content_type' }
  const body = await readStreamBounded(request, row.sizeBytes)
  if (!body.ok || body.bytes.byteLength !== row.sizeBytes) return { ok: false, error: 'size_mismatch' }
  await env.MEDIA.put(stagingKey(row.brandId, token), body.bytes, { httpMetadata: { contentType: row.contentType } })
  return { ok: true }
}

/** The image's size if Cloudflare Images can decode all of it, or null for a corrupt or non-raster file. */
async function decodedSize(bytes: Uint8Array<ArrayBuffer>): Promise<{ width: number; height: number } | null> {
  try {
    // Re-encoding a thumbnail decodes every pixel, so a truncated or corrupt file fails here rather than on a slide.
    const decoded = async () => {
      const thumb = await env.IMAGES.input(new Blob([bytes]).stream()).transform({ width: 64, height: 64, fit: 'scale-down' }).output({ format: 'image/jpeg', anim: false })
      await thumb.response().arrayBuffer()
    }
    const [info] = await Promise.all([env.IMAGES.info(new Blob([bytes]).stream()), decoded()])
    if (!('width' in info)) return null
    return { width: info.width, height: info.height }
  } catch {
    return null
  }
}

async function finalizeOne(actor: Actor, token: string, now: Date, deadline: number): Promise<FinalizeResult> {
  // An image's token is its upload's id, "as_…"; a video's is its media id, a UUID.
  if (!token.startsWith('as_')) return { uploadToken: token, ...(await finalizeVideoUpload(actor, token, deadline)) }
  const fail = (error: FinalizeError) => ({ uploadToken: token, ok: false as const, error })
  const read = () =>
    db
      .select({ id: brandAsset.id, brandId: brandAsset.brandId, status: brandAsset.status, errorCode: brandAsset.errorCode, contentType: brandAsset.contentType, sizeBytes: brandAsset.sizeBytes, r2Key: brandAsset.r2Key, createdAt: brandAsset.createdAt })
      .from(brandAsset)
      .where(and(eq(brandAsset.id, token), eq(brandAsset.uploadedByUserId, actor.userId)))
      .get()
  const settled = (row: NonNullable<Awaited<ReturnType<typeof read>>>): FinalizeResult | null =>
    row.status === 'ready' ? { uploadToken: token, ok: true, uploadId: row.id, brandId: row.brandId } : row.status === 'failed' ? fail(row.errorCode as Rejection) : null

  const row = await read()
  if (!row || !(await requireBrand(actor.userId, row.brandId))) return fail('not_found')
  const known = settled(row)
  if (known) return known

  const mine = and(eq(brandAsset.id, token), or(eq(brandAsset.status, 'uploading'), and(eq(brandAsset.status, 'processing'), lt(brandAsset.updatedAt, new Date(now.getTime() - CLAIM_MS)))))
  const claimed = await db.update(brandAsset).set({ status: 'processing', updatedAt: now }).where(mine).returning({ id: brandAsset.id }).get()
  if (!claimed) {
    const again = await read()
    return (again && settled(again)) ?? fail('in_progress')
  }
  const settle = (set: Partial<typeof brandAsset.$inferInsert>) => db.update(brandAsset).set({ ...set, updatedAt: now }).where(eq(brandAsset.id, token))
  const key = stagingKey(row.brandId, token)
  const removeStaged = () => env.MEDIA.delete(key)
  const reject = async (error: Rejection) => {
    await settle({ status: 'failed', errorCode: error })
    await removeStaged()
    return fail(error)
  }

  const staged = await env.MEDIA.get(key)
  if (!staged) {
    await settle({ status: 'uploading' })
    return fail(now.getTime() > row.createdAt.getTime() + UPLOAD_URL_SECONDS * 1000 ? 'expired' : 'not_uploaded')
  }
  if (staged.size !== row.sizeBytes) return reject('size_mismatch')
  const bytes = new Uint8Array(await staged.arrayBuffer())
  if (sniffImageType(bytes) !== row.contentType) return reject('invalid_image')
  const size = await decodedSize(bytes)
  if (!size) return reject('invalid_image')

  // Where uploadBrandAsset puts every library picture; then the same analysis names it and indexes it for list_uploads.
  await env.MEDIA.put(row.r2Key, bytes, { httpMetadata: { contentType: row.contentType } })
  // createdAt becomes the moment it joins the library, so Uploads lists it newest-first like any fresh upload.
  await settle({ status: 'ready', createdAt: now, ...size })
  await Promise.all([startAnalysis(token), removeStaged()])
  return { uploadToken: token, ok: true, uploadId: token, brandId: row.brandId }
}

/**
 * Moves each uploaded image from staging into its brand's library, and makes each video ready to post, with its own
 * result: one bad file doesn't fail the rest. Finalizing a token again returns the same uploadId, or the same error for a file rejected for good.
 */
export async function finalizeMediaUpload(
  actor: Actor,
  raw: z.input<typeof finalizeMediaUploadInput>,
  now = new Date(),
): Promise<{ ok: true; results: FinalizeResult[] }> {
  const { uploadTokens } = finalizeMediaUploadInput.parse(raw)
  const deadline = Date.now() + DOWNLOAD_WAIT_MS
  const tokens = [...new Set(uploadTokens)]
  // One at a time, a batch of large photos took 17 to 42 seconds: each spends seconds in R2 and Cloudflare Images.
  const results: FinalizeResult[] = []
  let next = 0
  const worker = async () => {
    while (next < tokens.length) {
      const i = next++
      results[i] = await finalizeOne(actor, tokens[i], now, deadline)
    }
  }
  await Promise.all(Array.from({ length: Math.min(FINALIZE_AT_ONCE, tokens.length) }, worker))
  return { ok: true, results }
}

/** Removes uploads never finalized, never sent on a comment, or rejected, past their keep window (called from the scheduled Worker cron). */
export async function pruneMediaUploads(now = new Date()) {
  const stale = await db
    .delete(brandAsset)
    .where(and(inArray(brandAsset.status, ['uploading', 'processing', 'failed']), lt(brandAsset.createdAt, new Date(now.getTime() - KEEP_UNFINISHED_MS))))
    .returning({ r2Key: brandAsset.r2Key, uploadId: brandAsset.uploadId, sizeBytes: brandAsset.sizeBytes })
  // A finalize that stopped between storing the picture and marking it ready leaves it in R2.
  if (stale.length) await env.MEDIA.delete(stale.map((row) => row.r2Key))
  // R2 drops the parts of an unfinished upload by itself, but not their etags.
  for (const { r2Key: objectKey, uploadId, sizeBytes } of stale) if (uploadId) await dropParts({ objectKey, sizeBytes })
}
