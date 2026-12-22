// Instagram (Content Publishing through Facebook Login for Business) and Facebook Pages. Both fetch the file
// from a signed Glendy URL. Docs and the review requirements: docs/app-review/meta.md.
import { facebookSettings, instagramSettings, type InstagramSettings } from '#/lib/meta-publish'
import {
  metaContainerStatus,
  metaInstagramCarousel,
  metaInstagramContainer,
  metaInstagramPermalink,
  metaInstagramPublish,
  metaPageMultiPhoto,
  metaPagePhoto,
  metaPageToken,
  metaPageUnpublishedPhoto,
  metaPageReelFinish,
  metaPageReelStart,
  metaPageReelStatus,
  metaPageReelUpload,
  metaPageVideoPermalink,
  metaPageVideoThumbnail,
  type ReelOptions,
} from '#/server/social/meta'
import { platformError } from '#/server/log'
import { captureServerException } from '#/server/posthog'
import { PlatformError } from '#/server/social/types'
import { readMedia, signedMediaUrl } from './media'
import { errorFor, PublishFailure, type PublishContext, type Publisher } from './platforms'


/** Rethrows a Graph error as a PublishFailure that keeps Meta's code and subcode. Transient errors pass through,
 *  for the Workflow to retry or, in a `once` call, to leave the job unconfirmed. So does a bug of ours, for its report. */
function refuse(error: unknown): never {
  if (!(error instanceof PlatformError) || error.kind === 'transient') throw error
  const { code, subcode } = error.detail
  const platformError = code === undefined ? null : subcode === undefined ? String(code) : `${code}/${subcode}`
  throw new PublishFailure(errorFor(error), { platformError })
}

/** The Page's token, before a call that posts: a failure here posted nothing, so it is definite even in a
 *  `once` step. */
const pageToken = (token: string, pageId: string) =>
  metaPageToken(token, pageId).catch((error: unknown) => {
    captureServerException(error, 'workflow')
    throw new PublishFailure(errorFor(error), { definite: true })
  })

/** Waits for Instagram to finish containers: a photo or video, a carousel, or all of a carousel's children at once,
 *  so a 20-slide carousel takes one poll, not 20. ERROR and EXPIRED are its verdict that nothing will post. */
const finished = (ctx: PublishContext, name: string, containerIds: readonly string[]) =>
  ctx.poll(name, async (token) => {
    const statuses = await Promise.all(containerIds.map((id) => metaContainerStatus(token, id).catch(refuse)))
    const failed = statuses.find(({ statusCode }) => statusCode === 'ERROR' || statusCode === 'EXPIRED')
    if (failed) throw new PublishFailure('platform_rejected', { platformError: failed.status ?? failed.statusCode, definite: true })
    return statuses.every(({ statusCode }) => statusCode === 'FINISHED') ? true : null
  })

/** A reel's cover and trial as Instagram takes them; an image cover is fetched from a signed URL. */
async function reelOptions({ cover, trial }: InstagramSettings): Promise<ReelOptions> {
  return {
    ...(cover?.kind === 'frame' ? { thumbOffsetMs: cover.ms } : cover ? { coverUrl: await signedMediaUrl(cover.mediaId) } : {}),
    ...(trial ? { graduation: trial.shareIfGood ? 'SS_PERFORMANCE' : 'MANUAL' } : {}),
  }
}

export const instagramPublisher: Publisher = {
  scope: 'instagram_content_publish',
  settings: instagramSettings,
  async run(ctx) {
    const { job } = ctx
    const [first] = job.media
    const igId = job.platformAccountId
    const settings = instagramSettings.parse(JSON.parse(job.settings))
    await ctx.progress('uploading')
    // A container is a draft: a retry that makes a second one is harmless, because only one is published.
    const containerId =
      job.media.length === 1
        ? await ctx.do('container', async (token) =>
            metaInstagramContainer(token, igId, { kind: first.kind, url: await signedMediaUrl(first.id), caption: job.caption, reel: await reelOptions(settings) }).catch(refuse),
          )
        : await carouselContainer(ctx, igId)
    await ctx.progress('processing', containerId)
    await finished(ctx, 'container', [containerId])
    const mediaId = await ctx.do('publish', async (token) => metaInstagramPublish(token, igId, containerId).catch(refuse), {
      once: true,
    })
    // The post is live; a failed permalink read must not fail the job.
    const permalink = await ctx.do('permalink', async (token) => metaInstagramPermalink(token, mediaId)).catch(() => null)
    return { platformPostId: mediaId, permalink }
  },
}

/** A carousel's container: one child container per file, each finished, then the container that holds them in order. */
async function carouselContainer(ctx: PublishContext, igId: string) {
  const { job } = ctx
  const children: string[] = []
  for (const [n, file] of job.media.entries()) {
    children.push(
      await ctx.do(`child:${n}`, async (token) =>
        metaInstagramContainer(token, igId, { kind: file.kind, url: await signedMediaUrl(file.id), carouselItem: true }).catch(refuse),
      ),
    )
  }
  await finished(ctx, 'children', children)
  return ctx.do('carousel', async (token) => metaInstagramCarousel(token, igId, children, job.caption).catch(refuse))
}

export const facebookPublisher: Publisher = {
  scope: 'pages_manage_posts',
  settings: facebookSettings,
  async run(ctx) {
    const { job } = ctx
    const [file] = job.media
    const pageId = job.platformAccountId
    await ctx.progress('uploading')
    if (job.media.length > 1) {
      // An unpublished photo is a draft: a retry that uploads a second one is harmless, because Facebook deletes
      // the ones no post attaches after about 24 hours.
      const photoIds: string[] = []
      for (const [n, photo] of job.media.entries()) {
        photoIds.push(
          await ctx.do(`photo:${n}`, async (token) =>
            metaPageUnpublishedPhoto(await pageToken(token, pageId), pageId, await signedMediaUrl(photo.id)).catch(refuse),
          ),
        )
      }
      const postId = await ctx.do(
        'post',
        async (token) => metaPageMultiPhoto(await pageToken(token, pageId), pageId, photoIds, job.caption).catch(refuse),
        { once: true },
      )
      return { platformPostId: postId, permalink: `https://www.facebook.com/${postId}` }
    }
    if (file.kind === 'image') {
      const { postId } = await ctx.do(
        'photo',
        async (token) =>
          metaPagePhoto(await pageToken(token, pageId), pageId, await signedMediaUrl(file.id), job.caption).catch(refuse),
        { once: true },
      )
      return { platformPostId: postId, permalink: `https://www.facebook.com/${postId}` }
    }
    // An upload session is a draft until finish publishes it, so a retry safely opens a fresh one rather than
    // reusing a session Meta may still be fetching into.
    const reel = await ctx.do('reel:upload', async (token) => {
      const page = await pageToken(token, pageId)
      const session = await metaPageReelStart(page, pageId).catch(refuse)
      await metaPageReelUpload(page, session.uploadUrl, await signedMediaUrl(file.id)).catch(refuse)
      return session
    })
    await ctx.do(
      'reel:finish',
      async (token) => {
        await metaPageReelFinish(await pageToken(token, pageId), pageId, reel.videoId, job.caption).catch(refuse)
        return true
      },
      { once: true },
    )
    await ctx.progress('processing', reel.videoId)
    await ctx.poll('reel', async (token) => {
      const status = await metaPageReelStatus(await metaPageToken(token, pageId).catch(refuse), reel.videoId).catch(refuse)
      if (status.state === 'failed') throw new PublishFailure('platform_rejected', { platformError: status.reason, definite: true })
      return status.state === 'ready' ? true : null
    })
    const { cover } = facebookSettings.parse(JSON.parse(job.settings))
    if (cover) {
      // The Reel is live with its default cover: a refused thumbnail is logged and never fails the job. Meta documents
      // the edge for videos, not Reels, and with permissions beyond pages_manage_posts, so a refusal is expected.
      await ctx
        .do('reel:thumbnail', async (token) => {
          try {
            await metaPageVideoThumbnail(await metaPageToken(token, pageId), reel.videoId, await readMedia(job.brandId, cover.mediaId))
            return true
          } catch (error) {
            console.warn('facebook reel thumbnail refused', platformError(error))
            return false
          }
        })
        .catch(() => false)
    }
    // The Reel is live; a failed permalink read must not fail the job.
    const permalink = await ctx
      .do('reel:permalink', async (token) => metaPageVideoPermalink(await metaPageToken(token, pageId), reel.videoId))
      .catch(() => null)
    return { platformPostId: reel.videoId, permalink }
  },
}
