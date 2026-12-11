// What Instagram and Facebook accept, shared by the settings form (client) and the publishers (server).
// https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
import type { MediaKind, PublishError } from './publish'

type File = { kind: MediaKind; sizeBytes: number; durationMs: number | null; width: number | null; height: number | null }

/** Why Instagram would refuse the file, or null. Photos go to the feed; videos go up as Reels. */
export function instagramProblem(file: File): Extract<PublishError, 'bad_aspect_ratio' | 'file_too_large' | 'video_too_short' | 'video_too_long'> | null {
  if (file.kind === 'image') {
    if (file.sizeBytes > 8 * 1024 ** 2) return 'file_too_large'
    const ratio = file.width && file.height ? file.width / file.height : 1
    return ratio < 0.8 || ratio > 1.91 ? 'bad_aspect_ratio' : null
  }
  if (file.sizeBytes > 300 * 1024 ** 2) return 'file_too_large'
  if (file.durationMs !== null && file.durationMs < 3000) return 'video_too_short'
  if (file.durationMs !== null && file.durationMs > 15 * 60_000) return 'video_too_long'
  return null
}

/** Why Facebook would refuse a single video, which goes up as a Reel of 3 to 90 seconds, or null. Photos pass.
 *  https://developers.facebook.com/documentation/video-api/guides/reels-publishing */
export function facebookProblem(file: File): Extract<PublishError, 'video_too_short' | 'video_too_long'> | null {
  if (file.kind !== 'video' || file.durationMs === null) return null
  if (file.durationMs < 3000) return 'video_too_short'
  return file.durationMs > 90_000 ? 'video_too_long' : null
}

/** Instagram and Facebook take no settings beyond the caption. */
export const NO_SETTINGS = {}
