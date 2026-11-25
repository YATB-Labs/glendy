// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"): one model call writes the slides,
// one container call cuts every slide's photo, and plain code builds the document and saves it as revision 1. A fixed
// pipeline, not an agent. Each step is safe to rerun: photos are reused per moment and the draft saves once.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { CarouselError } from '#/lib/carousel'
import { clamp, defaultTextLayer, newId, type Aspect, type CarouselDoc } from '#/lib/carousel-doc'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { AiFailure, DRAFT_MODEL, writeDraft as askForDraft, type Draft } from './ai'
import { draftInput } from './analysis'
import { carouselForRun, failCarousel, writeDraft, type CarouselParams } from './carousels'
import { snapToFrame } from './media'
import { framePhotos } from './photos'

/** Each slide's moment, kept inside the video and snapped to the start of a frame. */
export const slideMoments = (draft: Draft, durationMs: number, fps: number | null) =>
  draft.slides.map((s) => Math.floor(snapToFrame(clamp(Math.round(s.timeMs), 0, durationMs - 1), fps)))

/** The model's draft as a document: its texts in the default style at its positions, each slide on its photo. */
export function buildDoc(draft: Draft, aspect: Aspect, moments: number[], photoOf: Map<number, string>): CarouselDoc {
  return {
    v: 1,
    title: draft.title.slice(0, 120),
    aspect,
    slides: draft.slides.map((slide, i) => {
      const photoId = photoOf.get(moments[i])
      if (!photoId) throw new Error(`no photo for ${moments[i]} ms`)
      return {
        id: newId('sl'),
        photo: { photoId, timeMs: moments[i], crop: { zoom: 1, cx: 0.5, cy: 0.5 } },
        layers: slide.texts.map((t) => {
          // A position or size the model got wrong still lands on the slide, at a readable size.
          const x = clamp(t.x, 0, 0.8)
          return defaultTextLayer({ text: t.text, x, y: clamp(t.y, 0, 0.95), w: Math.min(0.84, 1 - x), size: clamp(t.size, 0.02, 0.2) })
        }),
      }
    }),
  }
}

export class CarouselWorkflow extends WorkflowEntrypoint<Env, CarouselParams> {
  async run(event: WorkflowEvent<CarouselParams>, step: WorkflowStep) {
    const { carouselId, attempt, aspect = '4:5' } = event.payload
    // What a step that ran out of retries means, by stage.
    const stage: { error: CarouselError } = { error: 'unknown' }
    try {
      const c = await step.do('load', RETRY, () => carouselForRun(carouselId, attempt))
      if (!c) return { status: 'skipped' }

      stage.error = 'script_failed'
      const draft = unwrap(await step.do('draft', RETRY, () => outcome(async () => askForDraft(await draftInput(c.assetId, c.durationMs, c.style)), AiFailure)), AiFailure)
      const moments = slideMoments(draft, c.durationMs, c.fps)

      stage.error = 'frames_failed'
      const photos = await step.do('photos', RETRY, async () => [...(await framePhotos(c, moments))])

      stage.error = 'unknown'
      await step.do('save', () => writeDraft(carouselId, attempt, { doc: buildDoc(draft, aspect, moments, new Map(photos)), model: DRAFT_MODEL }))
      return { status: 'draft' }
    } catch (error) {
      const detail = error instanceof AiFailure ? error.detail : String(error).slice(0, 500)
      await step.do('finished', () => failCarousel(carouselId, attempt, stage.error, detail))
      return { status: 'failed', errorCode: stage.error }
    }
  }
}
