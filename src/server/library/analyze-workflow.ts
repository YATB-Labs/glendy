// AssetAnalyzeWorkflow (docs/design/media-library.md): a small copy of a library picture, one describe-model call, a
// new name when the file name says nothing, then the asset's search vector. A video gets these from one of its frames,
// and the transcript and storyboard that PostWorkflow makes for a post. A failure leaves the asset as uploaded.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { MAX_VIDEO_BYTES, MAX_VIDEO_MS } from '#/lib/carousel'
import { AiFailure } from '#/server/carousel/ai'
import { LIBRARY_VIDEO, storyboardVideo, transcribeVideo } from '#/server/carousel/analysis'
import { captureServerException } from '#/server/posthog'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { analysisForRun, describeAsset, failAnalysis, indexAsset, makeSmallCopy, probeAsset, saveDescription, storyboardPrefix, type AnalyzeParams } from './analysis'

export class AssetAnalyzeWorkflow extends WorkflowEntrypoint<Env, AnalyzeParams> {
  async run(event: WorkflowEvent<AnalyzeParams>, step: WorkflowStep) {
    const { assetId } = event.payload
    try {
      const run = await step.do('load', RETRY, () => analysisForRun(event.payload))
      if (!run) return { status: 'skipped' }
      // The media container has no room for a larger video, so it is found by its name, as any other file is.
      const video = run.kind === 'video' && run.sizeBytes <= MAX_VIDEO_BYTES ? await step.do('probe', RETRY, () => probeAsset(assetId, run)) : null
      if (video || run.kind === 'photo') {
        const smallKey = await step.do('small copy', RETRY, () => makeSmallCopy(assetId, run, video?.durationMs))
        // A model failure is final: returned, not thrown, so it isn't retried and paid for again.
        const described = await step.do('describe', RETRY, () => outcome(() => describeAsset(run, smallKey), AiFailure))
        if (described.ok) await step.do('save', RETRY, () => saveDescription(assetId, described.value))
        if (video && video.durationMs <= MAX_VIDEO_MS) {
          const source = { assetId, r2Key: run.r2Key, ...video }
          await transcribeVideo(step, source, LIBRARY_VIDEO)
          await storyboardVideo(step, source, LIBRARY_VIDEO, (sheet) => `${storyboardPrefix(run.r2Key)}${sheet}.jpg`)
        }
        // Only now: a video that can't be described still has its transcript and storyboard.
        unwrap(described, AiFailure)
      }
      await step.do('index', RETRY, () => indexAsset(assetId))
      return { status: 'ready' }
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      console.error('Library analysis failed', { assetId, detail: error instanceof AiFailure ? error.detail : String(error).slice(0, 500) })
      await step.do('failed', () => failAnalysis(assetId, error instanceof AiFailure ? 'describe_failed' : 'analysis_failed'))
      return { status: 'failed' }
    }
  }
}
