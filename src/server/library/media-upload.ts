// Presigned uploads for agents with files on their own disk (MCP request_media_upload and finalize_media_upload). The
// agent PUTs each file straight to a private R2 staging bucket through its S3 API, so the bytes never pass through a tool
// call; finalize checks the real bytes and moves them into the brand's library through uploadBrandAsset, as upload_media
// does. Staging objects nobody finalizes expire by the bucket's lifecycle rule (README, UPLOAD_STAGING_BUCKET).
import { env } from 'cloudflare:workers'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import { newId } from '#/lib/carousel-doc'
import { requireBrand, ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brandAsset, mediaUpload } from '#/server/db/schema'
import { MAX_BRAND_ASSET_BYTES, uploadBrandAsset } from './assets'
import { presign } from './presign'
import { MCP_IMAGE_TYPES, readStreamBounded, sniffImageType } from './upload-media'

type Actor = { userId: string }

/** How long an upload URL works. The agent PUTs right after asking. */
export const UPLOAD_URL_SECONDS = 15 * 60
/** How long finalize waits for a crashed finalize before it takes the token over. */
const CLAIM_MS = 2 * 60_000
/** Token rows outlive their staging objects (one day, by the lifecycle rule) so a late finalize still answers. */
const KEEP_ROWS_MS = 7 * 86_400_000
const MAX_FILES = 20

export const requestMediaUploadInput = z.object({
  brandId: z.string().min(1).optional().describe("Brand id. Omit to use the account's first brand."),
  files: z
    .array(
      z.object({
        fileName: z.string().trim().min(1).max(1024).describe('The local path of the file, or its name. curlExample uses it as the path to upload.'),
        contentType: z.enum(MCP_IMAGE_TYPES).describe("The file's image type."),
        size: z.number().int().min(1).max(MAX_BRAND_ASSET_BYTES).describe("The file's exact size in bytes (max 10 MiB)."),
        name: z.string().trim().min(1).max(120).optional().describe('Optional display name for the upload. Omit to let Glendy name it automatically.'),
      }),
    )
    .min(1)
    .max(MAX_FILES),
})

export type UploadSlot = { fileName: string; uploadToken: string; uploadUrl: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string }

export type RequestMediaUploadResult =
  | { ok: true; brandId: string; uploads: UploadSlot[]; curlExample: string }
  | { ok: false; error: 'not_found' | 'rate_limited' | 'unavailable' }

export const finalizeMediaUploadInput = z.object({
  uploadTokens: z.array(z.string().min(1).max(100)).min(1).max(MAX_FILES).describe('The uploadTokens request_media_upload returned, for files you have PUT.'),
})

export type FinalizeError = 'not_found' | 'not_uploaded' | 'expired' | 'in_progress' | 'size_mismatch' | 'invalid_image'
export type FinalizeResult = { uploadToken: string } & ({ ok: true; uploadId: string; brandId: string } | { ok: false; error: FinalizeError })

/** The staging bucket's S3 API, or null when this build has no staging bucket (self-hosted). */
function staging() {
  const { UPLOAD_STAGING_ENDPOINT: endpoint, UPLOAD_STAGING_BUCKET: bucket, UPLOAD_STAGING_ACCESS_KEY_ID: accessKeyId, UPLOAD_STAGING_SECRET_ACCESS_KEY: secretAccessKey } = env
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null
  return {
    sign: (method: 'GET' | 'PUT' | 'DELETE', key: string, expiresInSeconds: number, headers?: Record<string, string>) =>
      presign({ method, url: new URL(`${endpoint.replace(/\/$/, '')}/${bucket}/${key}`), headers, expiresInSeconds, accessKeyId, secretAccessKey }),
  }
}

const stagingKey = (brandId: string, token: string) => `staging/${brandId}/${token}`
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path
const shellQuote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/**
 * Mints one presigned PUT URL per file into the staging bucket. Each URL signs the file's content type and exact size,
 * so it uploads only that file, and expires after UPLOAD_URL_SECONDS.
 */
export async function requestMediaUpload(actor: Actor, raw: z.input<typeof requestMediaUploadInput>, now = new Date()): Promise<RequestMediaUploadResult> {
  const input = requestMediaUploadInput.parse(raw)
  const bucket = staging()
  if (!bucket) return { ok: false, error: 'unavailable' }
  const brand = await ownedBrand(actor.userId, input.brandId)
  if (!brand) return { ok: false, error: 'not_found' }
  if (env.MEDIA_UPLOAD_LIMITER && !(await env.MEDIA_UPLOAD_LIMITER.limit({ key: actor.userId })).success) return { ok: false, error: 'rate_limited' }

  const expiresAt = new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000)
  const rows = input.files.map((file) => ({
    token: `mu_${crypto.randomUUID().replaceAll('-', '')}`,
    userId: actor.userId,
    brandId: brand.id,
    assetId: newId('as'),
    fileName: baseName(file.fileName),
    contentType: file.contentType,
    sizeBytes: file.size,
    name: file.name,
    expiresAt,
  }))
  await db.insert(mediaUpload).values(rows)
  const uploads = await Promise.all(
    rows.map(async (row, i): Promise<UploadSlot> => {
      const headers = { 'content-type': row.contentType, 'content-length': String(row.sizeBytes) }
      const uploadUrl = await bucket.sign('PUT', stagingKey(row.brandId, row.token), UPLOAD_URL_SECONDS, headers)
      return { fileName: input.files[i].fileName, uploadToken: row.token, uploadUrl, method: 'PUT', headers, expiresAt: expiresAt.toISOString() }
    }),
  )
  const [first] = uploads
  const curlExample = `curl -sS -f -X PUT ${Object.entries(first.headers).map(([k, v]) => `-H ${shellQuote(`${k}: ${v}`)}`).join(' ')} --upload-file ${shellQuote(first.fileName)} ${shellQuote(first.uploadUrl)}`
  return { ok: true, brandId: brand.id, uploads, curlExample }
}

/** The image's size if Cloudflare Images can decode all of it, or null for a corrupt or non-raster file. */
async function decodedSize(bytes: Uint8Array<ArrayBuffer>): Promise<{ width: number; height: number } | null> {
  try {
    const info = await env.IMAGES.info(new Blob([bytes]).stream())
    if (!('width' in info)) return null
    // Re-encoding a thumbnail decodes every pixel, so a truncated or corrupt file fails here rather than on a slide.
    const thumb = await env.IMAGES.input(new Blob([bytes]).stream()).transform({ width: 64, height: 64, fit: 'scale-down' }).output({ format: 'image/jpeg', anim: false })
    await thumb.response().arrayBuffer()
    return { width: info.width, height: info.height }
  } catch {
    return null
  }
}

type Row = typeof mediaUpload.$inferSelect

async function finalizeOne(actor: Actor, token: string, deps: { fetchImpl: typeof fetch; now: Date }): Promise<FinalizeResult> {
  const { fetchImpl, now } = deps
  const done = (row: Row) => ({ uploadToken: token, ok: true as const, uploadId: row.assetId, brandId: row.brandId })
  const fail = (error: FinalizeError) => ({ uploadToken: token, ok: false as const, error })
  const read = () => db.select().from(mediaUpload).where(and(eq(mediaUpload.token, token), eq(mediaUpload.userId, actor.userId))).get()

  const row = await read()
  if (!row || !(await requireBrand(actor.userId, row.brandId))) return fail('not_found')
  if (row.finalizedAt) return done(row)
  if (row.errorCode) return fail(row.errorCode as FinalizeError)
  const bucket = staging()
  if (!bucket) return fail('not_found')

  const claimed = await db
    .update(mediaUpload)
    .set({ claimedAt: now })
    .where(and(eq(mediaUpload.token, token), isNull(mediaUpload.finalizedAt), isNull(mediaUpload.errorCode), or(isNull(mediaUpload.claimedAt), lt(mediaUpload.claimedAt, new Date(now.getTime() - CLAIM_MS)))))
    .returning()
    .get()
  if (!claimed) {
    const again = await read()
    return again?.finalizedAt ? done(again) : fail(again?.errorCode ? (again.errorCode as FinalizeError) : 'in_progress')
  }
  const release = () => db.update(mediaUpload).set({ claimedAt: null }).where(eq(mediaUpload.token, token))
  const key = stagingKey(row.brandId, token)
  const removeStaged = async () => {
    await fetchImpl(await bucket.sign('DELETE', key, 60), { method: 'DELETE' }).catch(() => {})
  }
  const reject = async (error: 'size_mismatch' | 'invalid_image') => {
    await db.update(mediaUpload).set({ errorCode: error, claimedAt: null }).where(eq(mediaUpload.token, token))
    await removeStaged()
    return fail(error)
  }
  const finish = async () => {
    await db.update(mediaUpload).set({ finalizedAt: now, claimedAt: null }).where(eq(mediaUpload.token, token))
    await removeStaged()
    return done(row)
  }

  // A finalize that stopped after adding the asset left nothing else to do.
  if (await db.select({ id: brandAsset.id }).from(brandAsset).where(eq(brandAsset.id, row.assetId)).get()) return finish()

  const response = await fetchImpl(await bucket.sign('GET', key, 60))
  if (response.status === 404) {
    await response.body?.cancel()
    await release()
    return fail(now > row.expiresAt ? 'expired' : 'not_uploaded')
  }
  if (!response.ok) {
    await response.body?.cancel()
    await release()
    throw new Error(`staging GET failed: ${response.status}`)
  }
  const body = await readStreamBounded(response, MAX_BRAND_ASSET_BYTES)
  if (!body.ok || body.bytes.byteLength !== row.sizeBytes) return reject('size_mismatch')
  const { bytes } = body
  if (sniffImageType(bytes) !== row.contentType) return reject('invalid_image')
  const size = await decodedSize(bytes)
  if (!size) return reject('invalid_image')

  const stored = await uploadBrandAsset(actor, { id: row.assetId, brandId: row.brandId, fileName: row.fileName, contentType: row.contentType, bytes, name: row.name ?? undefined, ...size })
  if (!stored.ok) {
    await release()
    return fail('not_found')
  }
  return finish()
}

/**
 * Moves each uploaded file from staging into its brand's library, with its own result: one bad file doesn't fail the
 * rest. Finalizing a token again returns the same uploadId, or the same error for a file rejected for good.
 */
export async function finalizeMediaUpload(
  actor: Actor,
  raw: z.input<typeof finalizeMediaUploadInput>,
  deps: { fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<{ ok: true; results: FinalizeResult[] }> {
  const { uploadTokens } = finalizeMediaUploadInput.parse(raw)
  const opts = { fetchImpl: deps.fetchImpl ?? fetch, now: deps.now ?? new Date() }
  const results: FinalizeResult[] = []
  for (const token of new Set(uploadTokens)) results.push(await finalizeOne(actor, token, opts))
  return { ok: true, results }
}

/** Removes upload rows past their keep window (called from the scheduled Worker cron). */
export async function pruneMediaUploads(now = new Date()) {
  await db.delete(mediaUpload).where(lt(mediaUpload.createdAt, new Date(now.getTime() - KEEP_ROWS_MS)))
}
