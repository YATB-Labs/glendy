import type { VIDEO_ASSET_KINDS } from '#/server/db/schema'

export type VideoAssetKind = (typeof VIDEO_ASSET_KINDS)[number]

/** Which of a video's two lists a file is in. */
export const VIDEO_FILE_TYPES = ['asset', 'draft'] as const
export type VideoFileRef = { type: (typeof VIDEO_FILE_TYPES)[number]; fileId: string }

/** Replies to guests that go out in one send. */
export const MAX_REPLIES_SENT = 50

export const videoFilePath = ({ type, fileId }: VideoFileRef) => `/api/video-files/${type}/${fileId}`
/** A file attached to a review comment. It is in the brand's Uploads, and served here to the review page too. */
export const commentFilePath = (uploadId: string) => `/api/video-files/attachment/${uploadId}`
export const videoPosterPath = (draftId: string) => `/api/video-files/draft/${draftId}/poster`

/** What public/video-review.mjs adds to the requests it passes on: its key, and the ids of the files it has on disk, with commas between. */
export const REVIEW_KEY_HEADER = 'x-glendy-review-key'
export const ON_DISK_HEADER = 'x-glendy-on-disk'

const DOCUMENT = /^(text\/|application\/(pdf|rtf|msword|vnd\.(openxmlformats-officedocument|oasis\.opendocument|ms-(excel|powerpoint))))/

/** What a file is to the video, read from its content type. */
export function assetKindOf(contentType: string): VideoAssetKind {
  if (contentType.startsWith('video/')) return 'raw_footage'
  if (contentType.startsWith('audio/')) return 'audio'
  if (contentType.startsWith('image/')) return 'image'
  return DOCUMENT.test(contentType) ? 'document' : 'other'
}
