// Headless media upload operation for MCP and future API clients: accepts either inline base64 image bytes
// (up to 4 MiB decoded) or a public HTTPS URL (up to 10 MiB, SSRF-guarded), verifies actual image bytes, and
// delegates to uploadBrandAsset so R2 storage, naming, AI description, and Vectorize indexing stay identical to web.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { ownedBrand } from '#/server/brands'
import { MAX_BRAND_ASSET_BYTES, uploadBrandAsset, type BrandAssetView } from './assets'

type Actor = { userId: string }

export const MAX_INLINE_UPLOAD_BYTES = 4 * 1024 * 1024
const FETCH_TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 3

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
    .describe('Public HTTPS URL of a JPEG, PNG, WebP, GIF, or AVIF image to fetch (max 10 MiB). Provide either sourceUrl or dataBase64, not both.'),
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
  | { ok: false; error: UploadMediaError }

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Sniffs a supported raster image MIME type from leading magic bytes, or returns null. */
export function sniffImageType(bytes: Uint8Array): McpImageType | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.byteLength >= 8 && PNG_SIG.every((v, i) => bytes[i] === v)) return 'image/png'
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  if (bytes.byteLength >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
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

function ownHost(): string | null {
  const base = env.BETTER_AUTH_URL
  if (!base) return null
  try {
    return new URL(base).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Validates that a remote image URL is a public HTTPS URL safe to fetch from a Cloudflare Worker.
 * Note: Workers has no raw DNS resolution API, so hostnames resolving to private IPs rely on Cloudflare edge egress
 * in production; in local dev and production we block all IP literals, loopback/internal suffixes, and Glendy's own hosts.
 */
export function validateRemoteImageUrl(rawUrl: string): URL | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (url.port && url.port !== '443') return null

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return null
  // Reject IPv6 literals ([::1], [::ffff:127.0.0.1], [fe80::1], etc.)
  if (host.startsWith('[') || host.includes(':')) return null
  // Reject IPv4 literals (URL parser already normalizes decimal/hex/octal IPv4 forms to dotted quad)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null
  // Reject single-label hosts and local/internal namespaces
  if (!host.includes('.')) return null
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.localdomain')
  ) {
    return null
  }
  // Reject Glendy's own hosts to prevent self-referential fetches
  if (host === 'glendy.ai' || host.endsWith('.glendy.ai')) return null
  const self = ownHost()
  if (self && host === self) return null

  return url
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

async function readStreamBounded(
  response: Response,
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

function fileNameFromUrl(url: URL, type: McpImageType): string {
  const segment = url.pathname.split('/').filter(Boolean).pop()
  if (segment) {
    try {
      const decoded = decodeURIComponent(segment).trim()
      if (decoded && decoded.length <= 255) return decoded
    } catch {
      if (segment.length <= 255) return segment
    }
  }
  return `upload.${EXT_FOR_TYPE[type]}`
}

async function fetchRemoteImage(
  rawUrl: string,
  fetchImpl: typeof fetch,
): Promise<
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; responseMime: string | null; finalUrl: URL }
  | { ok: false; error: 'blocked_url' | 'fetch_failed' | 'too_large' | 'empty_file' }
> {
  let current = validateRemoteImageUrl(rawUrl)
  if (!current) return { ok: false, error: 'blocked_url' }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response
    try {
      response = await fetchImpl(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: { accept: MCP_IMAGE_TYPES.join(', ') },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
    } catch {
      return { ok: false, error: 'fetch_failed' }
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {})
      if (hop === MAX_REDIRECTS) return { ok: false, error: 'fetch_failed' }
      const location = response.headers.get('location')
      if (!location) return { ok: false, error: 'fetch_failed' }
      let nextUrl: URL
      try {
        nextUrl = new URL(location, current)
      } catch {
        return { ok: false, error: 'blocked_url' }
      }
      const validated = validateRemoteImageUrl(nextUrl.toString())
      if (!validated) return { ok: false, error: 'blocked_url' }
      current = validated
      continue
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return { ok: false, error: 'fetch_failed' }
    }

    const read = await readStreamBounded(response, MAX_BRAND_ASSET_BYTES)
    if (!read.ok) return read
    return { ok: true, bytes: read.bytes, responseMime: normalizeMime(response.headers.get('content-type')), finalUrl: current }
  }

  return { ok: false, error: 'fetch_failed' }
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

  const fileName = input.fileName ?? (finalUrl ? fileNameFromUrl(finalUrl, sniffed) : `upload.${EXT_FOR_TYPE[sniffed]}`)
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
