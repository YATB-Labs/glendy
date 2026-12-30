// What each account gets for a set of files: the format the platform makes of it, or why it can't take it. One table,
// read by the composer's account chips (client) and checkAccount (server), so they never disagree.
// Instagram: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
// Facebook Reels: https://developers.facebook.com/documentation/video-api/guides/reels-publishing
// TikTok: https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
// YouTube Shorts: https://support.google.com/youtube/answer/15424877 and https://developers.google.com/youtube/v3/docs/videos
import type { Platform } from '#/server/social/types'
import type { MediaKind, PublishError } from './publish'

/** What the rules read about a file: an uploaded file's row, or a carousel slide as the export will draw it. */
export type MediaFacts = { kind: MediaKind; sizeBytes: number; durationMs: number | null; width: number | null; height: number | null }

export const POST_FORMATS = ['photo', 'carousel', 'reel', 'video', 'photo_post', 'multi_photo', 'short'] as const
/** photo: one feed photo. carousel: Instagram's. reel: one video on Instagram or Facebook. video: one TikTok video.
 *  photo_post: TikTok's photos. multi_photo: a Facebook Page post of several photos. short: one video on YouTube. */
export type PostFormat = (typeof POST_FORMATS)[number]

export type CaptionProblem = Extract<PublishError, 'caption_too_long' | 'angle_brackets'>

export type TargetReason = Extract<
  PublishError,
  | 'unsupported_media'
  | 'too_many_files'
  | 'file_too_large'
  | 'bad_aspect_ratio'
  | 'video_too_short'
  | 'video_too_long'
  | 'photo_too_large'
  | 'not_vertical'
  | CaptionProblem
>

export type WhatAccountGets = { ok: true; format: PostFormat; captionMax: number } | { ok: false; reason: TargetReason }

/** The shape of a set of files, which picks the format. */
type Shape = 'photo' | 'photos' | 'video' | 'videos' | 'mixed'

type FileRule = (file: MediaFacts, format: PostFormat, opts: { tiktokMaxDurationSec?: number }) => TargetReason | null

type PlatformRules = {
  maxItems: number
  /** The format each shape becomes, or null when the platform refuses it. */
  formats: Record<Shape, PostFormat | null>
  /** The longest caption, per format the platform makes. */
  captionMax: Partial<Record<PostFormat, number>>
  file: FileRule
}

const MB = 1024 ** 2
const GB = 1024 ** 3

/** Instagram takes an image from 4:5 to 1.91:1, width over height. */
export const instagramTakesRatio = (ratio: number) => ratio >= 0.8 && ratio <= 1.91

const instagramFile: FileRule = (file) => {
  if (file.kind === 'image') {
    if (file.sizeBytes > 8 * MB) return 'file_too_large'
    const ratio = file.width && file.height ? file.width / file.height : 1
    return instagramTakesRatio(ratio) ? null : 'bad_aspect_ratio'
  }
  if (file.sizeBytes > 300 * MB) return 'file_too_large'
  if (file.durationMs !== null && file.durationMs < 3000) return 'video_too_short'
  if (file.durationMs !== null && file.durationMs > 15 * 60_000) return 'video_too_long'
  return null
}

/** A Facebook Reel runs 3 to 90 seconds. */
const facebookFile: FileRule = (file, format) => {
  if (format !== 'reel' || file.durationMs === null) return null
  if (file.durationMs < 3000) return 'video_too_short'
  return file.durationMs > 90_000 ? 'video_too_long' : null
}

/** Photos up to 1080p, videos up to 4 GB. A video's longest length comes from creator_info, so only when it is known. */
const tiktokFile: FileRule = (file, _format, { tiktokMaxDurationSec }) => {
  if (file.kind === 'image') {
    const { width, height } = file
    const fits = width === null || height === null || (Math.min(width, height) <= 1080 && Math.max(width, height) <= 1920)
    return fits ? null : 'photo_too_large'
  }
  if (file.sizeBytes > 4 * GB) return 'file_too_large'
  return tiktokMaxDurationSec !== undefined && file.durationMs !== null && file.durationMs > tiktokMaxDurationSec * 1000 ? 'video_too_long' : null
}

/** YouTube makes a Short of a square or vertical video of up to three minutes. Anything else would post as a long video. */
const youtubeFile: FileRule = ({ durationMs, width, height }) => {
  if (width && height && width > height) return 'not_vertical'
  return durationMs !== null && durationMs > 3 * 60_000 ? 'video_too_long' : null
}

export const PLATFORM_RULES: Record<Platform, PlatformRules> = {
  instagram: {
    maxItems: 20,
    formats: { photo: 'photo', photos: 'carousel', video: 'reel', videos: 'carousel', mixed: 'carousel' },
    captionMax: { photo: 2200, carousel: 2200, reel: 2200 },
    file: instagramFile,
  },
  facebook: {
    // The Pages API states no limit for a multi-photo post; this matches Instagram's carousel.
    maxItems: 20,
    // More than one file goes up as attached photos, so it takes no video.
    formats: { photo: 'photo', photos: 'multi_photo', video: 'reel', videos: null, mixed: null },
    // shortcut: Meta documents no Page caption limit; glendy keeps Instagram's until one is found.
    captionMax: { photo: 2200, multi_photo: 2200, reel: 2200 },
    file: facebookFile,
  },
  tiktok: {
    // A photo post takes up to 35 photos.
    maxItems: 35,
    formats: { photo: 'photo_post', photos: 'photo_post', video: 'video', videos: null, mixed: null },
    // A video's title takes 2200; a photo post's description 4000.
    captionMax: { video: 2200, photo_post: 4000 },
    file: tiktokFile,
  },
  // Shorts only. The caption is the video's description; its title is one of the settings.
  youtube: {
    maxItems: 1,
    formats: { photo: null, photos: null, video: 'short', videos: null, mixed: null },
    // In bytes (captionLength).
    captionMax: { short: 5000 },
    file: youtubeFile,
  },
}

/** The longest caption any account takes: the cap on a request before each account checks its own. */
export const LONGEST_CAPTION = Math.max(...Object.values(PLATFORM_RULES).flatMap((r) => Object.values(r.captionMax)))

/** A caption's length as the platform counts it: YouTube in UTF-8 bytes. */
export const captionLength = (platform: Platform, caption: string) =>
  platform === 'youtube' ? new TextEncoder().encode(caption).length : caption.length

/** YouTube refuses a title or a description with either. */
export const ANGLE_BRACKETS = /[<>]/

/** Why the platform refuses the caption, or null. */
export function captionProblem(platform: Platform, caption: string, max: number): CaptionProblem | null {
  if (captionLength(platform, caption) > max) return 'caption_too_long'
  return platform === 'youtube' && ANGLE_BRACKETS.test(caption) ? 'angle_brackets' : null
}

const shapeOf = (kinds: readonly MediaKind[]): Shape => {
  const videos = kinds.filter((k) => k === 'video').length
  if (videos === 0) return kinds.length === 1 ? 'photo' : 'photos'
  if (videos === kinds.length) return videos === 1 ? 'video' : 'videos'
  return 'mixed'
}

/** The format a platform makes of files of these kinds, in order, or null when it refuses the mix. */
export const formatOf = (platform: Platform, kinds: readonly MediaKind[]): PostFormat | null =>
  kinds.length === 0 ? null : PLATFORM_RULES[platform].formats[shapeOf(kinds)]

/** The format of a post already made, from its first file's kind and its count: every platform's posts of several files
 *  share one format, whatever the mix. */
export const formatOfJob = (job: { platform: Platform; mediaKind: MediaKind; mediaCount: number }) =>
  formatOf(job.platform, Array.from({ length: job.mediaCount }, () => job.mediaKind))

/** What a creator should know before posting, though it stops nothing. */
export type PostNotice = 'instagram_carousel_no_music'

/** Instagram's API adds music to reels only, and says carousels "may also appear in the Reels tab" when they have audio:
 *  https://creators.instagram.com/blog/the-latest-with-instagram */
export const noticesFor = (platform: Platform, format: PostFormat | null): PostNotice[] =>
  platform === 'instagram' && format === 'carousel' ? ['instagram_carousel_no_music'] : []

/** What `platform` makes of `media`, in order, with `caption` if given; or the first reason it can't. */
export function whatAccountGets(
  platform: Platform,
  media: readonly MediaFacts[],
  opts: { caption?: string; tiktokMaxDurationSec?: number } = {},
): WhatAccountGets {
  const rules = PLATFORM_RULES[platform]
  const format = formatOf(platform, media.map((file) => file.kind))
  if (!format) return { ok: false, reason: 'unsupported_media' }
  if (media.length > rules.maxItems) return { ok: false, reason: 'too_many_files' }
  const problem = media.map((file) => rules.file(file, format, opts)).find((reason) => reason !== null)
  if (problem) return { ok: false, reason: problem }
  const captionMax = rules.captionMax[format] ?? 0
  const refused = opts.caption === undefined ? null : captionProblem(platform, opts.caption, captionMax)
  if (refused) return { ok: false, reason: refused }
  return { ok: true, format, captionMax }
}
