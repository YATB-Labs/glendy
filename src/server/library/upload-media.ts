// Headless media upload operation for MCP and future API clients: accepts either inline base64 image bytes
// (up to 4 MiB decoded) or a public HTTPS URL (up to 10 MiB, SSRF-guarded), verifies actual image bytes, and
// delegates to uploadBrandAsset so R2 storage, naming, AI description, and Vectorize indexing stay identical to web.
import { z } from 'zod'
import { ownedBrand } from '#/server/brands'
import { fetchRemote, fileNameFromUrl } from '#/server/remote-file'
import { MAX_BRAND_ASSET_BYTES, uploadBrandAsset, type BrandAssetView } from './assets'

type Actor = { userId: string }

export const MAX_INLINE_UPLOAD_BYTES = 4 * 1024 * 1024
const FETCH_TIMEOUT_MS = 15_000

export const MCP_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'] as const
export type McpImageType = (typeof MCP_IMAGE_TYPES)[number]

const EXT_FOR_TYPE: Record<McpImageType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}

export const uploadMediaInput = z.object({
  brandId: z.string().min(1).optional().describe("Brand id. Omit to use the account's first brand."),
  dataBase64: z
    .string()
    .min(1)
    .optional()
    .describe('Base64-encoded image bytes (raw base64 or data:image/...;base64,... URI, max 4 MiB decoded). Provide either dataBase64 or sourceUrl, not both.'),
  sourceUrl: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .optional()
    .describe('Public HTTPS URL of a JPEG, PNG, WebP, GIF, or AVIF file to fetch (max 10 MiB): the image itself, not a web page that shows it. Provide either sourceUrl or dataBase64, not both.'),
  fileName: z.string().trim().min(1).max(255).optional().describe('Original filename (e.g. "hero.jpg"). Derived from the URL or image type when omitted.'),
  contentType: z.string().trim().min(1).max(100).optional().describe('Optional MIME type hint (e.g. "image/png"). Verified against actual image bytes.'),
  name: z.string().trim().min(1).max(120).optional().describe('Optional display name for the upload. Omit to let Glendy name it automatically.'),
})

export type UploadMediaError =
  | 'not_found'
  | 'invalid_source'
  | 'invalid_base64'
  | 'blocked_url'
  | 'fetch_failed'
  | 'unsupported_type'
  | 'invalid_image'
  | 'empty_file'
  | 'too_large'

export type UploadMediaResult =
  | {
      ok: true
      uploadId: string
      brandId: string
      name: string
      kind: BrandAssetView['kind']
      contentType: string
      sizeBytes: number
      width: number | null
      height: number | null
      analysis: BrandAssetView['analysis']
    }
  /** `status` is what the host of sourceUrl answered. */
  | { ok: false; error: UploadMediaError; status?: number }

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const hasBytes = (bytes: Uint8Array, at: number, expected: readonly number[]) =>
  bytes.byteLength >= at + expected.length && expected.every((v, i) => bytes[at + i] === v)

const hasAscii = (bytes: Uint8Array, at: number, text: string) =>
  bytes.byteLength >= at + text.length && [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0))

/** Sniffs a supported raster image MIME type from leading magic bytes, or returns null. */
export function sniffImageType(bytes: Uint8Array): McpImageType | null {
  if (hasBytes(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (hasBytes(bytes, 0, PNG_SIG)) return 'image/png'
  if (hasAscii(bytes, 0, 'RIFF') && hasAscii(bytes, 8, 'WEBP')) return 'image/webp'
  if (hasAscii(bytes, 0, 'GIF87a') || hasAscii(bytes, 0, 'GIF89a')) return 'image/gif'
  if (hasAscii(bytes, 4, 'ftyp') && (hasAscii(bytes, 8, 'avif') || hasAscii(bytes, 8, 'avis'))) return 'image/avif'
  return null
}

function normalizeMime(raw: string | null | undefined): string | null {
  if (!raw) return null
  const clean = raw.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!clean) return null
  return clean === 'image/jpg' ? 'image/jpeg' : clean
}

function isSupportedMime(mime: string): mime is McpImageType {
  return (MCP_IMAGE_TYPES as readonly string[]).includes(mime)
}

function decodeBase64Image(
  raw: string,
): { ok: true; bytes: Uint8Array<ArrayBuffer>; declaredMime: string | null } | { ok: false; error: 'invalid_base64' | 'empty_file' | 'too_large' } {
  let declaredMime: string | null = null
  let payload = raw.trim()
  if (payload.startsWith('data:')) {
    const comma = payload.indexOf(',')
    if (comma === -1) return { ok: false, error: 'invalid_base64' }
    const header = payload.slice(5, comma)
    if (!/;base64$/i.test(header)) return { ok: false, error: 'invalid_base64' }
    declaredMime = normalizeMime(header.replace(/;base64$/i, ''))
    payload = payload.slice(comma + 1)
  }
  const compact = payload.replace(/\s+/g, '')
  if (compact.length === 0) return { ok: false, error: 'empty_file' }
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return { ok: false, error: 'invalid_base64' }
  }
  const padding = compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0
  const decodedLength = (compact.length / 4) * 3 - padding
  if (decodedLength === 0) return { ok: false, error: 'empty_file' }
  if (decodedLength > MAX_INLINE_UPLOAD_BYTES) return { ok: false, error: 'too_large' }

  const binary = atob(compact)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { ok: true, bytes, declaredMime }
}

export async function readStreamBounded(
  response: Pick<Response, 'headers' | 'body' | 'arrayBuffer'>,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; error: 'too_large' | 'empty_file' }> {
  const lengthHeader = response.headers.get('content-length')
  if (lengthHeader !== null) {
    const declared = Number(lengthHeader)
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {})
      return { ok: false, error: 'too_large' }
    }
  }
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer())
    if (buf.byteLength === 0) return { ok: false, error: 'empty_file' }
    if (buf.byteLength > maxBytes) return { ok: false, error: 'too_large' }
    return { ok: true, bytes: buf }
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, error: 'too_large' }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) return { ok: false, error: 'empty_file' }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, bytes: out }
}

async function fetchRemoteImage(
  rawUrl: string,
  fetchImpl: typeof fetch,
): Promise<
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; responseMime: string | null; finalUrl: URL }
  | { ok: false; error: 'blocked_url' | 'fetch_failed' | 'too_large' | 'empty_file'; status?: number }
> {
  const fetched = await fetchRemote(rawUrl, { accept: MCP_IMAGE_TYPES.join(', '), timeoutMs: FETCH_TIMEOUT_MS, fetchImpl })
  if (!fetched.ok) return fetched
  const read = await readStreamBounded(fetched.response, MAX_BRAND_ASSET_BYTES)
  if (!read.ok) return read
  return { ok: true, bytes: read.bytes, responseMime: normalizeMime(fetched.response.headers.get('content-type')), finalUrl: fetched.finalUrl }
}

/**
 * Uploads an image into the actor's brand Uploads library from either inline base64 or a public HTTPS URL.
 * Reuses `uploadBrandAsset` directly so R2 storage, naming, AI description, and Vectorize indexing match web uploads.
 */
export async function uploadMedia(
  actor: Actor,
  rawInput: z.input<typeof uploadMediaInput>,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<UploadMediaResult> {
  const input = uploadMediaInput.parse(rawInput)
  const hasBase64 = Boolean(input.dataBase64)
  const hasUrl = Boolean(input.sourceUrl)
  if (hasBase64 === hasUrl) return { ok: false, error: 'invalid_source' }

  const brand = await ownedBrand(actor.userId, input.brandId)
  if (!brand) return { ok: false, error: 'not_found' }

  const hintMime = normalizeMime(input.contentType)
  if (hintMime && !isSupportedMime(hintMime)) return { ok: false, error: 'unsupported_type' }

  let bytes: Uint8Array<ArrayBuffer>
  let sourceMime: string | null
  let finalUrl: URL | null = null

  if (input.dataBase64) {
    const decoded = decodeBase64Image(input.dataBase64)
    if (!decoded.ok) return decoded
    if (decoded.declaredMime && !isSupportedMime(decoded.declaredMime)) return { ok: false, error: 'unsupported_type' }
    bytes = decoded.bytes
    sourceMime = decoded.declaredMime
  } else {
    const fetched = await fetchRemoteImage(input.sourceUrl as string, deps.fetchImpl ?? fetch)
    if (!fetched.ok) return fetched
    if (fetched.responseMime && fetched.responseMime !== 'application/octet-stream' && !isSupportedMime(fetched.responseMime)) {
      return { ok: false, error: 'unsupported_type' }
    }
    bytes = fetched.bytes
    sourceMime = fetched.responseMime === 'application/octet-stream' ? null : fetched.responseMime
    finalUrl = fetched.finalUrl
  }

  const sniffed = sniffImageType(bytes)
  if (!sniffed) return { ok: false, error: 'invalid_image' }
  if (hintMime && hintMime !== sniffed) return { ok: false, error: 'invalid_image' }
  if (sourceMime && sourceMime !== sniffed) return { ok: false, error: 'invalid_image' }

  const fileName = input.fileName ?? (finalUrl && fileNameFromUrl(finalUrl)) ?? `upload.${EXT_FOR_TYPE[sniffed]}`
  const stored = await uploadBrandAsset(actor, {
    brandId: brand.id,
    fileName,
    contentType: sniffed,
    bytes,
    name: input.name,
  })
  if (!stored.ok) return stored

  const { asset } = stored
  return {
    ok: true,
    uploadId: asset.id,
    brandId: asset.brandId,
    name: asset.name,
    kind: asset.kind,
    contentType: asset.contentType,
    sizeBytes: asset.sizeBytes,
    width: asset.width,
    height: asset.height,
    analysis: asset.analysis,
  }
}
