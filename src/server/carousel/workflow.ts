// ConversionWorkflow (docs/design/video-to-carousel.md): a spoke of the post. It has the post processed (PostWorkflow
// downloads, transcribes and draws the storyboard, once for every brand), waits for that, checks the post is a video,
// and writes the first carousel.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { ConversionError } from '#/lib/carousel'
import { postProgress, processPost } from '#/server/posts/process'
import { pollSchedule, RETRY } from '#/server/workflows'
import { startFirstCarousel } from './carousels'
import { conversionForRun, updateConversion } from './conversions'
import { findAsset } from './download'

export type ConversionParams = { conversionId: string; attempt: number }

/** 10 seconds apart, long enough for a 30-minute video's 30 transcription chunks and 113 storyboard sheets. */
const POLLS = 360

export class ConversionWorkflow extends WorkflowEntrypoint<Env, ConversionParams> {
  async run(event: WorkflowEvent<ConversionParams>, step: WorkflowStep) {
    const { conversionId, attempt } = event.payload
    const conversion = await step.do('load', () => conversionForRun(conversionId, attempt))
    if (!conversion) return { status: 'skipped' }
    const { postId } = conversion
    const fail = async (errorCode: ConversionError, errorDetail: string | null) => {
      await step.do('finished', () => updateConversion(conversionId, attempt, { status: 'failed', errorCode, errorDetail }))
      return { status: 'failed', errorCode }
    }

    await step.do('process', RETRY, () => processPost(postId))
    let post = await step.do('post:0', () => postProgress(postId))
    const poll = pollSchedule(POLLS)
    for (let n = 1; n <= poll.checks && post && post.status !== 'ready' && post.status !== 'failed'; n++) {
      await step.sleep(`post:${n}:wait`, poll.waitMs)
      post = await step.do(`post:${n}`, () => postProgress(postId))
    }
    if (post?.status === 'failed') return fail(post.errorCode ?? 'unknown', post.errorDetail)
    if (post?.status !== 'ready') return fail('unknown', `post still ${post?.status ?? 'missing'}`)
    const video = await step.do('find-video', () => findAsset(postId, 'video', 0).then((v) => v?.id ?? null))
    if (post.mediaType !== 'video' || !video) return fail('not_a_video', `the post is a ${post.mediaType}`)

    await step.do('ready', () => updateConversion(conversionId, attempt, { status: 'ready' }))
    // The creator picked this video to get a carousel, so Glendy writes the first one now. Its own failures show on
    // the carousel; the conversion stays ready.
    await step.do('carousel', RETRY, () => startFirstCarousel(conversionId)).catch((error: unknown) =>
      console.error('Could not start the first carousel', { conversionId, error: String(error) }),
    )
    return { status: 'ready' }
  }
}
