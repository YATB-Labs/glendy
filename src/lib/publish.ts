// Publishing vocabulary shared by the operations (server) and the publish page (client).
import type { MEDIA_KINDS, PUBLISH_STATUSES } from '#/server/db/schema'

export type MediaKind = (typeof MEDIA_KINDS)[number]
export type PublishStatus = (typeof PUBLISH_STATUSES)[number]

/** What a file may be. Images are converted to JPEG in the browser, because Instagram takes only JPEG. */
export const MEDIA_TYPES = {
  video: { contentTypes: ['video/mp4', 'video/quicktime'], maxBytes: 1024 ** 3 },
  image: { contentTypes: ['image/jpeg'], maxBytes: 8 * 1024 ** 2 },
} as const satisfies Record<MediaKind, { contentTypes: readonly string[]; maxBytes: number }>

export const MEDIA_CONTENT_TYPES = [...MEDIA_TYPES.video.contentTypes, ...MEDIA_TYPES.image.contentTypes] as const
export type MediaContentType = (typeof MEDIA_CONTENT_TYPES)[number]

export const mediaKindOf = (contentType: MediaContentType): MediaKind =>
  (MEDIA_TYPES.image.contentTypes as readonly string[]).includes(contentType) ? 'image' : 'video'

export const PUBLISH_ERRORS = [
  'not_found',
  'media_not_ready',
  // The platform refuses this mix of files (Facebook and TikTok take more than one file only as photos).
  'unsupported_media',
  'too_many_files',
  'caption_too_long',
  'invalid_settings',
  // TikTok: creator_info says the creator can't post now (daily cap, ban, or the app's active-user cap).
  'cannot_post_now',
  // The platform is still reviewing glendy's app, so posting to it is locked for now.
  'pending_review',
  // TikTok: an unaudited app can post only to a private account.
  'account_must_be_private',
  'privacy_not_allowed',
  'interaction_disabled',
  'video_too_long',
  // TikTok takes photos up to 1080p.
  'photo_too_large',
  // Instagram's limits on what it takes.
  'video_too_short',
  'file_too_large',
  'bad_aspect_ratio',
  'missing_scope',
  'needs_reauth',
  'rate_limited',
  'platform_unavailable',
  'platform_rejected',
  'timed_out',
  // A carousel's slides didn't render, so nothing was posted.
  'render_failed',
  // The jobId is already a job of another post or account.
  'job_conflict',
  'unknown',
] as const
export type PublishError = (typeof PUBLISH_ERRORS)[number]

/** Where a post's files came from: a carousel made in glendy, or files the creator uploaded. */
export const POST_SOURCES = ['carousel', 'upload'] as const
export type PostSource = (typeof POST_SOURCES)[number]

/** A post's status, from the newest job of each account: any actively going is `posting`; any waiting for its
 *  scheduled time is `scheduled`; all published is `published`; some published and some not is `partial`; none
 *  published is `unconfirmed` if any may have posted, else `failed`. */
export const POST_STATUSES = ['scheduled', 'posting', 'published', 'partial', 'unconfirmed', 'failed'] as const
export type PostStatus = (typeof POST_STATUSES)[number]

/** Statuses after which the job never changes again. */
export const FINAL_STATUSES: ReadonlySet<PublishStatus> = new Set(['published', 'failed', 'unconfirmed'])
