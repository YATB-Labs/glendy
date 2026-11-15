// Video-to-carousel vocabulary shared by the operations (server) and the carousel pages (client).
// Design: docs/design/video-to-carousel.md.
import type { ASSET_ROLES, CONVERSION_STATUSES, POST_MEDIA_TYPES } from '#/server/db/schema'

export type ConversionStatus = (typeof CONVERSION_STATUSES)[number]
export type AssetRole = (typeof ASSET_ROLES)[number]
type PostMediaType = (typeof POST_MEDIA_TYPES)[number]

export const FINAL_CONVERSION_STATUSES: ReadonlySet<ConversionStatus> = new Set(['ready', 'failed'])
export const isFinal = (status: ConversionStatus) => FINAL_CONVERSION_STATUSES.has(status)

/** The Media Transformations binding's input limits. */
export const MAX_VIDEO_MS = 10 * 60_000
export const MAX_VIDEO_BYTES = 100 * 1024 ** 2

/** Why a post can't be converted. */
export const BLOCK_REASONS = ['already_carousel', 'photo', 'no_video', 'too_long'] as const
export type BlockReason = (typeof BLOCK_REASONS)[number]

export function blockReason(mediaType: PostMediaType, durationMs: number | null): BlockReason | null {
  if (mediaType === 'carousel') return 'already_carousel'
  if (mediaType === 'image') return 'photo'
  if (mediaType !== 'video') return 'no_video'
  return durationMs !== null && durationMs > MAX_VIDEO_MS ? 'too_long' : null
}

export const CONVERSION_ERRORS = [
  'post_unavailable',
  'not_a_video',
  'too_long',
  'too_large',
  'scrape_failed',
  'download_failed',
  'transcribe_failed',
  'storyboard_failed',
  'unknown',
] as const
export type ConversionError = (typeof CONVERSION_ERRORS)[number]
