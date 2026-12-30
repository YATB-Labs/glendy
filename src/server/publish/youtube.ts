// YouTube Shorts. YouTube takes the file as an upload, unlike TikTok and Meta, which fetch it from a signed URL.
import { youtubeSettings } from '#/lib/youtube-publish'
import { platformError } from '#/server/log'
import { PlatformError } from '#/server/social/types'
import { YOUTUBE_UPLOAD_SCOPE, youtubeSetThumbnail, youtubeStartUpload, youtubeUploadUntil, youtubeVideoStatus } from '#/server/social/youtube'
import { readMedia } from './media'
import { errorFor, PublishFailure, type Publisher } from './platforms'

/** What one step holds in memory, because uploads can share a Worker's 128 MB. Google takes multiples of 256 KiB.
 *  shortcut: a Workflow's 10,000 steps end at about 78 GiB, far over any Short; stream bigger parts for long videos. */
export const UPLOAD_PART_BYTES = 8 * 1024 ** 2

/** Rethrows a Google error as a PublishFailure that keeps Google's reason. Transient errors and bugs of ours pass through. */
function refuse(error: unknown): never {
  if (!(error instanceof PlatformError) || error.kind === 'transient') throw error
  throw new PublishFailure(errorFor(error), { platformError: error.detail.code === undefined ? null : String(error.detail.code) })
}

export const youtubePublisher: Publisher = {
  scope: YOUTUBE_UPLOAD_SCOPE,
  settings: youtubeSettings,
  // Google's rule for apps with an MCP server: no uploads without the person's approval of each one.
  creatorOnly: true,
  async run(ctx) {
    const { job } = ctx
    const [file] = job.media
    const { cover, ...settings } = youtubeSettings.parse(JSON.parse(job.settings))
    await ctx.progress('uploading')
    // An upload is a draft until its last byte, so a retry safely opens a fresh one.
    const session = await ctx.do('session', (token) => youtubeStartUpload(token, { ...settings, description: job.caption }, file).catch(refuse))
    let videoId: string | null = null
    for (let part = 0; !videoId; part++) {
      const end = Math.min((part + 1) * UPLOAD_PART_BYTES, file.sizeBytes)
      videoId = await ctx.do(
        `upload:${part}`,
        (token) => youtubeUploadUntil(token, session, file, end, (offset) => readMedia(job.brandId, file.id, { offset, length: end - offset })).catch(refuse),
        { mayPost: end === file.sizeBytes },
      )
    }
    const id = videoId
    await ctx.progress('processing', id)
    await ctx.poll('video', async (token) => {
      const status = await youtubeVideoStatus(token, id).catch(refuse)
      if (status && ['failed', 'rejected', 'deleted'].includes(status.uploadStatus)) {
        throw new PublishFailure('platform_rejected', { platformError: status.failureReason ?? status.rejectionReason ?? status.uploadStatus, definite: true })
      }
      return status?.uploadStatus === 'processed' ? true : null
    })
    if (cover) {
      // The Short is live with YouTube's own thumbnail: a refused one, as on a channel without a verified phone number, is
      // logged and never fails the job.
      await ctx
        .do('thumbnail', async (token) => {
          try {
            await youtubeSetThumbnail(token, id, await readMedia(job.brandId, cover.mediaId))
            return true
          } catch (error) {
            console.warn('youtube thumbnail refused', platformError(error))
            return false
          }
        })
        .catch(() => false)
    }
    return { platformPostId: id, permalink: `https://www.youtube.com/shorts/${id}` }
  },
}
