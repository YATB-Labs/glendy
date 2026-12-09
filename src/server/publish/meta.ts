// Instagram (Content Publishing through Facebook Login for Business) and Facebook Pages. Both fetch the file
// from a signed Glendy URL. Docs and the review requirements: docs/app-review/meta.md.
import { z } from 'zod'
import { instagramProblem } from '#/lib/meta-publish'
import {
  metaContainerStatus,
  metaInstagramContainer,
  metaInstagramPermalink,
  metaInstagramPublish,
  metaPagePhoto,
  metaPageToken,
  metaPageVideo,
  metaPageVideoStatus,
} from '#/server/social/meta'
import { PlatformError } from '#/server/social/types'
import { signedMediaUrl } from './media'
import { errorFor, PublishFailure, type Publisher } from './platforms'

const settings = z.object({}).strict()

/** Rethrows a Graph error as a PublishFailure that keeps Meta's code and subcode. Transient errors pass through,
 *  for the Workflow to retry or, in a `once` call, to leave the job unconfirmed. */
function refuse(error: unknown): never {
  if (error instanceof PlatformError && error.kind === 'transient') throw error
  const { code, subcode } = error instanceof PlatformError ? error.detail : {}
  const platformError = code === undefined ? null : subcode === undefined ? String(code) : `${code}/${subcode}`
  throw new PublishFailure(errorFor(error), { platformError })
}

/** The Page's token, before a call that posts: a failure here posted nothing, so it is definite even in a
 *  `once` step. */
const pageToken = (token: string, pageId: string) =>
  metaPageToken(token, pageId).catch((error: unknown) => {
    throw new PublishFailure(errorFor(error), { definite: true })
  })

export const instagramPublisher: Publisher = {
  scope: 'instagram_content_publish',
  kinds: ['image', 'video'],
  maxItems: 1,
  settings,
  check: async (_token, { media }) => media.map(instagramProblem).find((problem) => problem !== null) ?? null,
  async run(ctx) {
    const { job } = ctx
    const [file] = job.media
    const igId = job.platformAccountId
    await ctx.progress('uploading')
    // A container is a draft: a retry that makes a second one is harmless, because only one is published.
    const containerId = await ctx.do('container', async (token) =>
      metaInstagramContainer(token, igId, {
        kind: file.kind,
        url: await signedMediaUrl(file.id),
        caption: job.caption,
      }).catch(refuse),
    )
    await ctx.progress('processing', containerId)
    await ctx.poll('container', async (token) => {
      const { statusCode, status } = await metaContainerStatus(token, containerId).catch(refuse)
      if (statusCode === 'FINISHED') return true
      if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
        throw new PublishFailure('platform_rejected', { platformError: status ?? statusCode, definite: true })
      }
      return null
    })
    const mediaId = await ctx.do('publish', async (token) => metaInstagramPublish(token, igId, containerId).catch(refuse), {
      once: true,
    })
    // The post is live; a failed permalink read must not fail the job.
    const permalink = await ctx.do('permalink', async (token) => metaInstagramPermalink(token, mediaId)).catch(() => null)
    return { platformPostId: mediaId, permalink }
  },
}

export const facebookPublisher: Publisher = {
  scope: 'pages_manage_posts',
  kinds: ['image', 'video'],
  maxItems: 1,
  settings,
  async run(ctx) {
    const { job } = ctx
    const [file] = job.media
    const pageId = job.platformAccountId
    await ctx.progress('uploading')
    if (file.kind === 'image') {
      const { postId } = await ctx.do(
        'photo',
        async (token) =>
          metaPagePhoto(await pageToken(token, pageId), pageId, await signedMediaUrl(file.id), job.caption).catch(refuse),
        { once: true },
      )
      return { platformPostId: postId, permalink: `https://www.facebook.com/${postId}` }
    }
    const videoId = await ctx.do(
      'video',
      async (token) =>
        metaPageVideo(await pageToken(token, pageId), pageId, await signedMediaUrl(file.id), job.caption).catch(refuse),
      { once: true },
    )
    await ctx.progress('processing', videoId)
    const { permalink } = await ctx.poll('video', async (token) => {
      const status = await metaPageVideoStatus(await metaPageToken(token, pageId).catch(refuse), videoId).catch(refuse)
      if (status.state === 'failed') {
        throw new PublishFailure('platform_rejected', { platformError: status.videoStatus, definite: true })
      }
      return status.state === 'ready' ? { permalink: status.permalink } : null
    })
    return { platformPostId: videoId, permalink }
  },
}
