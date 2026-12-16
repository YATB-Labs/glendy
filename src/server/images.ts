// Server-side R2 + Cloudflare Images helper for model-ready JPEG previews (used by MCP image tools).
// Reads directly from R2 and resizes/compresses through the IMAGES binding with no HTTP round-trips.
import { env } from 'cloudflare:workers'

export type ImageReadError = 'not_found' | 'unsupported_type' | 'too_large' | 'image_processing_failed'

export type ModelImage = {
  bytes: Uint8Array
  mimeType: 'image/jpeg'
}

export type ImageReadResult = { ok: true; image: ModelImage } | { ok: false; error: ImageReadError }

/** Largest source object we will feed into Cloudflare Images. */
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024

/** Target bounds for model-ready JPEGs: crisp enough to read slide copy while keeping MCP payloads small. */
export const PRIMARY_IMAGE_MAX_EDGE = 1280
export const PRIMARY_IMAGE_QUALITY = 80
export const FALLBACK_IMAGE_MAX_EDGE = 896
export const FALLBACK_IMAGE_QUALITY = 65
export const MAX_OUTPUT_IMAGE_BYTES = 512 * 1024

const NOT_AN_IMAGE_CODE = 9412

function isSupportedImageContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return true
  const normalized = contentType.split(';')[0].trim().toLowerCase()
  return normalized.startsWith('image/') && normalized !== 'image/svg+xml'
}

function isNotAnImageError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === NOT_AN_IMAGE_CODE
}

async function objectStream(object: R2ObjectBody): Promise<ReadableStream<Uint8Array>> {
  if (object.body) return object.body
  return new Blob([await object.arrayBuffer()]).stream()
}

async function transformToJpeg(object: R2ObjectBody, maxEdge: number, quality: number): Promise<Uint8Array> {
  const transformed = await env.IMAGES.input(await objectStream(object))
    .transform({ width: maxEdge, height: maxEdge, fit: 'scale-down' })
    .output({ format: 'image/jpeg', quality, background: 'white', anim: false })
  return new Uint8Array(await transformed.response().arrayBuffer())
}

async function getObject(key: string, fallbackKey?: string | null): Promise<{ key: string; object: R2ObjectBody } | null> {
  const primary = await env.MEDIA.get(key)
  if (primary) return { key, object: primary }
  if (fallbackKey && fallbackKey !== key) {
    const fallback = await env.MEDIA.get(fallbackKey)
    if (fallback) return { key: fallbackKey, object: fallback }
  }
  return null
}

/**
 * Reads an authorized R2 object and returns a resized, compressed JPEG suitable for MCP image content blocks.
 * If the first pass exceeds `MAX_OUTPUT_IMAGE_BYTES`, re-reads R2 once for a tighter fallback pass.
 */
export async function readImageForModel(file: {
  key: string
  contentType?: string | null
  fallbackKey?: string | null
}): Promise<ImageReadResult> {
  if (!isSupportedImageContentType(file.contentType)) {
    return { ok: false, error: 'unsupported_type' }
  }

  const found = await getObject(file.key, file.fallbackKey)
  if (!found) return { ok: false, error: 'not_found' }

  const headerType = found.object.httpMetadata?.contentType
  if (!isSupportedImageContentType(headerType)) {
    return { ok: false, error: 'unsupported_type' }
  }

  if (typeof found.object.size === 'number' && found.object.size > MAX_SOURCE_IMAGE_BYTES) {
    return { ok: false, error: 'too_large' }
  }

  try {
    const primary = await transformToJpeg(found.object, PRIMARY_IMAGE_MAX_EDGE, PRIMARY_IMAGE_QUALITY)
    if (primary.byteLength <= MAX_OUTPUT_IMAGE_BYTES) {
      return { ok: true, image: { bytes: primary, mimeType: 'image/jpeg' } }
    }

    const reread = await env.MEDIA.get(found.key)
    if (!reread) return { ok: false, error: 'not_found' }
    const fallback = await transformToJpeg(reread, FALLBACK_IMAGE_MAX_EDGE, FALLBACK_IMAGE_QUALITY)
    if (fallback.byteLength > MAX_OUTPUT_IMAGE_BYTES) {
      return { ok: false, error: 'too_large' }
    }
    return { ok: true, image: { bytes: fallback, mimeType: 'image/jpeg' } }
  } catch (error) {
    return { ok: false, error: isNotAnImageError(error) ? 'unsupported_type' : 'image_processing_failed' }
  }
}
