// PhotoEditWorkflow (docs/design/carousel-editor.md, "The slide panel: Remove captions"): one image-model call on the
// slide's original frame, the result stored as a new photo, then put on the slide if the slide still shows the photo
// the creator asked about. No agent and no check step.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { captureServerException } from '#/server/posthog'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { AiFailure } from './ai'
import { editPhoto, failPhotoEdit, finishPhotoEdit, photoEditForRun, saveEditedPhoto, type PhotoEditParams } from './photo-edits'

export class PhotoEditWorkflow extends WorkflowEntrypoint<Env, PhotoEditParams> {
  async run(event: WorkflowEvent<PhotoEditParams>, step: WorkflowStep) {
    const { editId, attempt } = event.payload
    try {
      const run = await step.do('load', RETRY, () => photoEditForRun(editId, attempt))
      if (!run) return { status: 'skipped' }
      // A model failure is final: returned, not thrown, so it isn't retried and paid for again. Once the JPEG is
      // stored, a retried step reuses it, and the row is written by the next step.
      const size = unwrap(await step.do('edit', RETRY, () => outcome(() => editPhoto(editId, run), AiFailure)), AiFailure)
      const photoId = await step.do('save', RETRY, () => saveEditedPhoto(editId, run, size))
      return { status: await step.do('finish', RETRY, () => finishPhotoEdit(editId, run, photoId)) }
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      // photo_edit has no detail column, so the provider's message goes to the logs for support.
      console.error('Remove captions failed', { editId, detail: error instanceof AiFailure ? error.detail : String(error).slice(0, 500) })
      await step.do('failed', () => failPhotoEdit(editId))
      return { status: 'failed', errorCode: 'edit_failed' }
    }
  }
}
