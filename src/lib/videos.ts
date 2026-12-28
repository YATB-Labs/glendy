import type { VIDEO_ASSET_KINDS } from '#/server/db/schema'

export type VideoAssetKind = (typeof VIDEO_ASSET_KINDS)[number]

/** Which of a video's two lists a file is in. */
export const VIDEO_FILE_TYPES = ['asset', 'draft'] as const
export type VideoFileRef = { type: (typeof VIDEO_FILE_TYPES)[number]; fileId: string }

export const videoFilePath = ({ type, fileId }: VideoFileRef) => `/api/video-files/${type}/${fileId}`
export const videoPosterPath = (draftId: string) => `/api/video-files/draft/${draftId}/poster`

const DOCUMENT = /^(text\/|application\/(pdf|rtf|msword|vnd\.(openxmlformats-officedocument|oasis\.opendocument|ms-(excel|powerpoint))))/

/** What a file is to the video, read from its content type. */
export function assetKindOf(contentType: string): VideoAssetKind {
  if (contentType.startsWith('video/')) return 'raw_footage'
  if (contentType.startsWith('audio/')) return 'audio'
  if (contentType.startsWith('image/')) return 'image'
  return DOCUMENT.test(contentType) ? 'document' : 'other'
}
