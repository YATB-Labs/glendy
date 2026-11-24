// Video-to-carousel vocabulary shared by the operations (server) and the carousel pages (client).
// Design: docs/design/video-to-carousel.md.
import type { ASSET_ROLES, CAROUSEL_EXPORT_STATUSES, CAROUSEL_STATUSES, CONVERSION_STATUSES, PHOTO_EDIT_STATUSES, POST_MEDIA_TYPES } from '#/server/db/schema'

export type ConversionStatus = (typeof CONVERSION_STATUSES)[number]
export type CarouselStatus = (typeof CAROUSEL_STATUSES)[number]
export type PhotoEditStatus = (typeof PHOTO_EDIT_STATUSES)[number]
export type ExportStatus = (typeof CAROUSEL_EXPORT_STATUSES)[number]
export type AssetRole = (typeof ASSET_ROLES)[number]
type PostMediaType = (typeof POST_MEDIA_TYPES)[number]

export const isFinal = (status: ConversionStatus) => status === 'ready' || status === 'failed'

/** What a conversion takes on: 30 transcription chunks and 113 storyboard sheets at most, on a standard-1 container. */
export const MAX_VIDEO_MINUTES = 30
export const MAX_VIDEO_MS = MAX_VIDEO_MINUTES * 60_000
export const MAX_VIDEO_GB = 1
export const MAX_VIDEO_BYTES = MAX_VIDEO_GB * 1024 ** 3

/** Why a post can't be converted. */
export const BLOCK_REASONS = ['already_carousel', 'photo', 'no_video', 'too_long'] as const
export type BlockReason = (typeof BLOCK_REASONS)[number]

export function blockReason(mediaType: PostMediaType | null, durationMs: number | null): BlockReason | null {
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

/** Why a carousel draft failed (docs/design/carousel-editor.md, "States and failures"). */
export const CAROUSEL_ERRORS = ['script_failed', 'frames_failed', 'not_ready', 'unknown'] as const
export type CarouselError = (typeof CAROUSEL_ERRORS)[number]

/** Why Remove captions failed: the image model didn't finish. */
export const PHOTO_EDIT_ERRORS = ['edit_failed'] as const
export type PhotoEditError = (typeof PHOTO_EDIT_ERRORS)[number]

/** Why an export failed: a slide didn't render in the browser, or something else on Glendy's side. */
export const EXPORT_ERRORS = ['render_failed', 'unknown'] as const
export type ExportError = (typeof EXPORT_ERRORS)[number]
