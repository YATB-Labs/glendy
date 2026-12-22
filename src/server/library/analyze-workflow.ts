// AssetAnalyzeWorkflow (docs/design/media-library.md): a small copy of a library picture, one describe-model call, a
// new name when the file name says nothing, then the asset's search vector. A failure leaves the asset as uploaded.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { AiFailure } from '#/server/carousel/ai'
import { captureServerException } from '#/server/posthog'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { analysisForRun, describeAsset, failAnalysis, indexAsset, makeSmallCopy, saveDescription, type AnalyzeParams } from './analysis'

export class AssetAnalyzeWorkflow extends WorkflowEntrypoint<Env, AnalyzeParams> {
  async run(event: WorkflowEvent<AnalyzeParams>, step: WorkflowStep) {
    const { assetId } = event.payload
    try {
      const run = await step.do('load', RETRY, () => analysisForRun(event.payload))
      if (!run) return { status: 'skipped' }
      const smallKey = await step.do('small copy', RETRY, () => makeSmallCopy(assetId, run))
      // A model failure is final: returned, not thrown, so it isn't retried and paid for again.
      const description = unwrap(await step.do('describe', RETRY, () => outcome(() => describeAsset(run, smallKey), AiFailure)), AiFailure)
      await step.do('save', RETRY, () => saveDescription(assetId, description))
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
