// PhotoEditWorkflow (docs/design/carousel-editor.md, "The Photo panel: Remove captions"): one image-model call on the
// slide's original frame, the result stored as a new photo, then put on the slide if the slide still shows the photo
// the creator asked about. No agent and no check step.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { AiFailure, removeCaptions } from './ai'
import { failPhotoEdit, finishPhotoEdit, photoEditForRun, saveEditedPhoto, type PhotoEditParams } from './photo-edits'
import { jpegSize } from './photos'

const RETRY = { retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' } } as const

type Outcome = { ok: true; photoId: string } | { ok: false; detail: string }

export class PhotoEditWorkflow extends WorkflowEntrypoint<Env, PhotoEditParams> {
  async run(event: WorkflowEvent<PhotoEditParams>, step: WorkflowStep) {
    const { editId, attempt } = event.payload
    try {
      const run = await step.do('load', RETRY, () => photoEditForRun(editId, attempt))
      if (!run) return { status: 'skipped' }

      // A model failure is final: returned, not thrown, so it isn't retried and paid for again.
      const edited = await step.do('edit', RETRY, async (): Promise<Outcome> => {
        const original = await env.MEDIA.get(run.originalKey)
        if (!original) throw new Error(`photo ${run.originalId} is missing from R2`)
        let jpeg: Uint8Array
        try {
          jpeg = await removeCaptions(new Uint8Array(await original.arrayBuffer()))
        } catch (error) {
          if (error instanceof AiFailure) return { ok: false, detail: error.detail.slice(0, 500) }
          throw error
        }
        const size = jpegSize(jpeg)
        if (!size) return { ok: false, detail: 'the image model returned something that is not a JPEG' }
        return { ok: true, photoId: await saveEditedPhoto(editId, run, jpeg, size) }
      })
      if (!edited.ok) return await this.fail(step, editId, edited.detail)

      return { status: await step.do('finish', RETRY, () => finishPhotoEdit(editId, run, edited.photoId)) }
    } catch (error) {
      return await this.fail(step, editId, String(error).slice(0, 500))
    }
  }

  private async fail(step: WorkflowStep, editId: string, detail: string) {
    // photo_edit has no detail column, so the provider's message goes to the logs for support.
    console.error('Remove captions failed', { editId, detail })
    await step.do('failed', () => failPhotoEdit(editId))
    return { status: 'failed', errorCode: 'edit_failed' }
  }
}
