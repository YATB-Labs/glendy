import type { I18n, PlainKey } from '#/i18n/translate'
import type { POST_MEDIA_TYPES } from '#/server/db/schema'
import type { ExportStatus, PostProcessStatus } from './carousel'
import { jpegSize } from './jpeg'

export const MAX_TITLE = 60
export const MAX_INSTRUCTIONS = 4000
export const MAX_IMAGES = 20
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_STYLES = 50
export const MAX_CAROUSELS = 10
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type ImageType = (typeof IMAGE_TYPES)[number]
export const UNTITLED = 'Untitled style'

export const STYLE_ERRORS = [
  'not_found',
  'too_many_styles',
  'too_long',
  'unsupported_type',
  'too_large',
  'too_many_images',
  'invalid_order',
  'unsupported_url',
  'too_many_carousels',
  'not_draft',
  'bad_slides',
] as const
export type StyleError = (typeof STYLE_ERRORS)[number]
type PostMediaType = (typeof POST_MEDIA_TYPES)[number]

export const isImageType = (type: string): type is ImageType => (IMAGE_TYPES as readonly string[]).includes(type)

export function refusal(file: { type: string; size: number }): 'unsupported_type' | 'too_large' | null {
  if (!isImageType(file.type)) return 'unsupported_type'
  if (file.size < 1 || file.size > MAX_IMAGE_BYTES) return 'too_large'
  return null
}

/** A style's name on screen: the one stored for a style without a name is English. */
export const styleName = (title: string, t: I18n['t']) => (title === UNTITLED ? t('styles.untitled') : title)

export const STYLE_ERROR_KEY = {
  not_found: 'styles.errorNotFound',
  too_many_styles: 'styles.errorTooManyStyles',
  too_long: 'styles.errorTooLong',
  unsupported_type: 'styles.errorUnsupportedType',
  too_large: 'styles.errorTooLarge',
  too_many_images: 'styles.errorTooManyImages',
  invalid_order: 'styles.errorInvalidOrder',
  unsupported_url: 'styles.errorUnsupportedUrl',
  too_many_carousels: 'styles.errorTooManyCarousels',
  not_draft: 'styles.errorNotDraft',
  bad_slides: 'styles.errorBadSlides',
} as const satisfies Record<StyleError, PlainKey>

/** Where an inspiration carousel stands, from its post: still downloading, failed, ready, or a post that isn't a carousel. */
export type InspirationState = 'processing' | 'failed' | 'ready' | 'not_a_carousel'

export function inspirationState(post: { processStatus: PostProcessStatus | null; mediaType: PostMediaType | null }): InspirationState {
  // The scrape says what the post is before its files are down, so a video shows as one at once.
  if (post.mediaType && post.mediaType !== 'carousel') return 'not_a_carousel'
  if (post.processStatus === 'failed') return 'failed'
  return post.processStatus === 'ready' ? 'ready' : 'processing'
}

/** Where a carousel made in Glendy stands in a style, from its export: still drawing, ready, or failed (or never started). */
export type MadeCarouselState = 'drawing' | 'ready' | 'failed'

export const madeCarouselState = (exportStatus: ExportStatus | null): MadeCarouselState =>
  exportStatus === 'rendering' ? 'drawing' : exportStatus === 'ready' ? 'ready' : 'failed'

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`

export function fileRefusalCopy(t: I18n['t'], file: { name: string; size: number }, error: StyleError) {
  return error === 'too_large' ? t('styles.fileTooLarge', { name: file.name, size: megabytes(file.size) }) : t('styles.fileRefused', { name: file.name, reason: t(STYLE_ERROR_KEY[error]) })
}

type Size = { width: number; height: number }

const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8)
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0
const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0))

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function pngSize(b: Uint8Array): Size | null {
  if (b.length < 24 || !PNG_SIGNATURE.every((v, i) => b[i] === v) || !ascii(b, 12, 'IHDR')) return null
  return { width: u32be(b, 16), height: u32be(b, 20) }
}

function webpSize(b: Uint8Array): Size | null {
  if (b.length < 25 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) return null
  // Lossy: a key frame's start code, then 14-bit sizes.
  if (ascii(b, 12, 'VP8 ') && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  }
  // Lossless: a signature byte, then width - 1 and height - 1 in 14 bits each.
  if (ascii(b, 12, 'VP8L') && b[20] === 0x2f) {
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  // Extended: the canvas size, width - 1 and height - 1 in 24 bits each.
  if (ascii(b, 12, 'VP8X') && b.length >= 30) return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 }
  return null
}

export function imageSize(bytes: Uint8Array, contentType: string): Size | null {
  const size = contentType === 'image/jpeg' ? jpegSize(bytes) : contentType === 'image/png' ? pngSize(bytes) : contentType === 'image/webp' ? webpSize(bytes) : null
  return size && size.width > 0 && size.height > 0 ? size : null
}
