// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"): one model call plans the carousel,
// one container call cuts each slide's base photo, then one model call per slide designs it as layers of html, in
// order, and plain code saves the document as revision 1. A fixed pipeline, not an agent loop. Each step writes the
// carousel's progress for the loading screen and is safe to rerun: photos are reused per moment and the draft saves once.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { CarouselError } from '#/lib/carousel'
import { ASPECT_RATIO, clamp, defaultTextLayer, DESIGN_WIDTH, MAX_DOC_BYTES, MAX_HTML, newId, type Aspect, type HtmlLayer, type Photo, type Slide } from '#/lib/carousel-doc'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { AiFailure, designSlide, DRAFT_MODEL, planDraft, type DesignLayer, type Plan } from './ai'
import { draftInput } from './analysis'
import { carouselForRun, failCarousel, saveProgress, saveProgressSlide, writeDraft, type CarouselParams } from './carousels'
import { sanitizeHtml } from './html'
import { snapToFrame } from './media'
import { framePhotos } from './photos'

type Run = NonNullable<Awaited<ReturnType<typeof carouselForRun>>>

/** A moment of the video, kept inside it and snapped to the start of a frame. */
export const momentOf = (timeMs: number, run: Pick<Run, 'durationMs' | 'fps'>) => Math.floor(snapToFrame(clamp(Math.round(timeMs), 0, run.durationMs - 1), run.fps))

const FRAME_REF = /src="frame:(\d+)"/g
const round = (n: number) => Math.round(n * 1e4) / 1e4

/**
 * The model's layers placed on the slide: each `frame:MS` cut from the video and named by its photo id, each box kept
 * inside the slide at its size, and px turned into fractions. Markup too long for a layer is left out.
 */
export async function placeLayers(run: Run, layers: DesignLayer[], aspect: Aspect): Promise<HtmlLayer[]> {
  const height = DESIGN_WIDTH / ASPECT_RATIO[aspect]
  const moments = layers.flatMap((l) => Array.from(l.html.matchAll(FRAME_REF), (m) => momentOf(Number(m[1]), run)))
  const photos = moments.length ? await framePhotos(run, moments) : new Map<number, string>()
  return layers
    .map((l): HtmlLayer => {
      const w = clamp(l.width, 1, DESIGN_WIDTH)
      const h = clamp(l.height, 1, height)
      const html = sanitizeHtml(l.html.replace(FRAME_REF, (_, ms: string) => `src="photo:${photos.get(momentOf(Number(ms), run))}"`))
      const at = { x: round(clamp(l.left, 0, DESIGN_WIDTH - w) / DESIGN_WIDTH), y: round(clamp(l.top, 0, height - h) / height) }
      return { id: newId('ly'), type: 'html', ...at, w: round(w / DESIGN_WIDTH), h: round(h / DESIGN_WIDTH), rotation: 0, opacity: 1, name: l.name.slice(0, 80) || 'Layer', html }
    })
    .filter((l) => l.html.length <= MAX_HTML)
}

/** A slide as it is built: the document's slide, and the layers as the model wrote them, which the next slide matches. */
type Built = { slide: Slide; layers: DesignLayer[] | null }

/**
 * Designs slide `index` and saves it into the progress. A model answer that fails its schema, or a slide too big for
 * its share of the document, becomes a plain slide with the beat as its text instead of failing the carousel.
 */
async function buildSlide(run: Run, carouselId: string, attempt: number, plan: Plan, index: number, aspect: Aspect, photo: Photo, previous: DesignLayer[] | null): Promise<Built> {
  const plain: Built = { slide: { id: newId('sl'), photo, layers: [defaultTextLayer({ text: plan.slides[index].beat })] }, layers: null }
  let built = plain
  try {
    const written = await designSlide(await draftInput(run.assetId, run.durationMs, run.style), { plan, index, aspect, previous })
    const layers = written.map((l) => ({ ...l, html: sanitizeHtml(l.html, { frames: true }) }))
    built = { slide: { ...plain.slide, layers: await placeLayers(run, layers, aspect) }, layers }
  } catch (error) {
    if (!(error instanceof AiFailure)) throw error
  }
  if (JSON.stringify(built.slide).length > MAX_DOC_BYTES / plan.slides.length) built = plain
  await saveProgressSlide(carouselId, attempt, index, built.slide, index === plan.slides.length - 1 ? 'saving' : 'building')
  return built
}

export class CarouselWorkflow extends WorkflowEntrypoint<Env, CarouselParams> {
  async run(event: WorkflowEvent<CarouselParams>, step: WorkflowStep) {
    const { carouselId, attempt, aspect = '4:5' } = event.payload
    // What a step that ran out of retries means, by stage.
    const stage: { error: CarouselError } = { error: 'unknown' }
    try {
      const c = await step.do('load', RETRY, () => carouselForRun(carouselId, attempt))
      if (!c) return { status: 'skipped' }
      const input = () => draftInput(c.assetId, c.durationMs, c.style)

      const facts = await step.do('reading', RETRY, async () => {
        const { segments, style } = await input()
        const words = segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0)
        const read = { durationMs: c.durationMs, words, styleTitle: style?.title ?? null, references: style?.images.length ?? 0 }
        await saveProgress(carouselId, attempt, { phase: 'reading', facts: read, plan: null, slides: [] })
        return read
      })

      stage.error = 'script_failed'
      const plan = unwrap(
        await step.do('plan', RETRY, () =>
          outcome(async () => {
            await saveProgress(carouselId, attempt, { phase: 'planning', facts, plan: null, slides: [] })
            const planned = await planDraft(await input())
            const beats = planned.slides.map((s) => ({ text: s.beat, timeMs: momentOf(s.timeMs, c), needsPerson: s.needsPerson }))
            await saveProgress(carouselId, attempt, { phase: 'building', facts, plan: { title: planned.title, beats }, slides: [] })
            return planned
          }, AiFailure),
        ),
        AiFailure,
      )
      const moments = plan.slides.map((s) => momentOf(s.timeMs, c))

      // The base photos come before the slides, so each slide shows on its photo the moment it is built.
      stage.error = 'frames_failed'
      const photos = new Map(await step.do('photos', RETRY, async () => [...(await framePhotos(c, moments))]))

      stage.error = 'script_failed'
      const built: Built[] = []
      for (const [i, timeMs] of moments.entries()) {
        const photo = { photoId: photos.get(timeMs) ?? '', timeMs, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }
        // A plain slide has no layers to match, so the next one matches the last designed slide.
        const previous = [...built].reverse().find((b) => b.layers)?.layers ?? null
        built.push(await step.do(`slide-${i}`, RETRY, () => buildSlide(c, carouselId, attempt, plan, i, aspect, photo, previous)))
      }

      stage.error = 'unknown'
      const doc = { v: 1 as const, title: plan.title, aspect, slides: built.map((b) => b.slide) }
      await step.do('save', () => writeDraft(carouselId, attempt, { doc, model: DRAFT_MODEL }))
      return { status: 'draft' }
    } catch (error) {
      const detail = error instanceof AiFailure ? error.detail : String(error).slice(0, 500)
      await step.do('finished', () => failCarousel(carouselId, attempt, stage.error, detail))
      return { status: 'failed', errorCode: stage.error }
    }
  }
}
