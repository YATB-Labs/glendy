// ImageGenerateWorkflow: one image-model call, the picture in the brand's library, and the wallet settled to its cost.
// Whatever goes wrong, the last step gives the whole hold back.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { AiFailure } from '#/server/carousel/ai'
import { captureServerException } from '#/server/posthog'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { failImageGeneration, finishImageGeneration, generationForRun, makeImage, type GenerateParams } from './generate-image'

export class ImageGenerateWorkflow extends WorkflowEntrypoint<Env, GenerateParams> {
  async run(event: WorkflowEvent<GenerateParams>, step: WorkflowStep) {
    const { generationId } = event.payload
    try {
      const run = await step.do('load', RETRY, () => generationForRun(generationId))
      if (!run) return { status: 'skipped' }
      // A model failure is final: returned, not thrown, so it isn't retried and paid for again.
      const made = unwrap(await step.do('make', RETRY, () => outcome(() => makeImage(run), AiFailure)), AiFailure)
      return { status: await step.do('finish', RETRY, () => finishImageGeneration(run, made)) }
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      const errorCode = error instanceof AiFailure && error.code === 'refused' ? 'refused' : 'generation_failed'
      console.error('Image generation failed', { generationId, errorCode, detail: error instanceof AiFailure ? error.detail : String(error).slice(0, 500) })
      await step.do('refund', () => failImageGeneration(generationId, errorCode))
      return { status: 'failed', errorCode }
    }
  }
}
