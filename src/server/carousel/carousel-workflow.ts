// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"): Glendy writes the draft as a tool loop,
// one model turn per step, so a crash or a retry resumes at the turn it was on. The conversation rows are the loop's
// only memory: each step reads them, rebuilds the draft from the tool calls they answered, asks the model once, runs
// its tool calls and appends both messages. The progress mirrors the draft for the loading screen and the render route:
// a change to one slide writes that slide and its status alone, and the outline, a delete or a move rewrites it whole.
// In a parallel draft (DRAFT_MODE), the lead hands slides to slide designers, each a SLIDE Workflow running the same
// loop in the slide role on its own conversation, and waits for their events ("Lead and slide designers").
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { z } from 'zod'
import { contactSheet, type CarouselError, type CarouselProgress } from '#/lib/carousel'
import { clamp, EXPORT_SIZE, type Aspect, type Slide } from '#/lib/carousel-doc'
import { brandStyles, styleSnapshot } from '#/server/styles/styles'
import { instanceId, outcome, RETRY, startOnce, stopIfRunning } from '#/server/workflows'
import { AiFailure, askDraftModel, DRAFT_MODEL } from './ai'
import { draftInput, styleReferences } from './analysis'
import { screenshotPages } from './browser'
import { carouselForRun, failCarousel, patchProgress, saveProgress, writeDraft, type CarouselParams } from './carousels'
import {
  appendMessage,
  conversationMessages,
  draftConversationId,
  note,
  openSlideThread,
  slideThreadId,
  startDraftConversation,
  toolCalls,
  type StoredImage,
  type StoredMessage,
  type StoredModelMessage,
} from './conversations'
import {
  checkCall,
  contextParts,
  draftRequest,
  finishedWith,
  imageKeys,
  lastStyle,
  replay,
  roleConfig,
  slideBrief,
  styleParts,
  stylesText,
  trimHistory,
  type DraftState,
  type Handoff,
  type Role,
  type SlideOutcome,
} from './draft-agent'
import { draftRenderKey, photoKey } from './keys'
import { snapToFrame } from './media'
import { framePhotos } from './photos'
import { draftRenderUrl, draftSheetUrl } from './render'

type Run = NonNullable<Awaited<ReturnType<typeof carouselForRun>>>
/** One loop's turn: the run, and whose conversation it is, in which role. `facts` is the lead's, for a whole rewrite. */
type Turn = { run: Run; carouselId: string; attempt: number; aspect: Aspect; facts: CarouselProgress['facts']; role: Role; conversationId: string }
/**
 * A lead's turn that called design_slides or revise_slide: the slides handed out, and the turn's other results, which
 * are saved with the handoff's answer once the slide designers finish, at `at`.
 */
// `results` is JSON: a step's value must be Serializable, and TanStack's message types do not say they are.
type Wait = { seq: number; callId: string; slides: Handoff[]; feedback: string | null; results: string; at: number }

/** A moment of the video, kept inside it and snapped to the start of a frame. */
export const momentOf = (timeMs: number, run: Pick<Run, 'durationMs' | 'fps'>) => Math.floor(snapToFrame(clamp(Math.round(timeMs), 0, run.durationMs - 1), run.fps))

/** Serial: the lead writes every slide. Parallel: it plans them and hands every slide to a slide designer. Serial when unset. */
export const draftMode = () => z.enum(['serial', 'parallel']).catch('serial').parse(env.DRAFT_MODE)

/** The note that tells the model how many turns it has left, once few are. */
const wrapUp = (role: Role, turn: number, done: boolean) => {
  const { maxTurns, wrapUp: within } = roleConfig(role)
  const left = maxTurns - turn
  return !done && left <= within ? [note(`${left} turns left. ${role.kind === 'slide' ? 'Finish your slide and call done.' : 'Finish the slides you have and call finish.'}`)] : []
}

/** Every image the history still shows, read from R2 as base64. One gone from R2, such as a deleted style's, is left out. */
async function images(history: StoredMessage[]) {
  const keys = new Set(history.flatMap((r) => r.content.flatMap(imageKeys)))
  const read = await Promise.all(
    [...keys].map(async (key) => {
      const object = await env.MEDIA.get(key)
      return object ? [[key, Buffer.from(await object.arrayBuffer()).toString('base64')] as const] : []
    }),
  )
  return new Map(read.flat())
}

/** The entries of `after` that differ from `before`, by index. */
const changed = <T>(before: readonly T[], after: readonly T[]) => Object.fromEntries(after.flatMap((v, i) => (v === before[i] ? [] : [[i, v] as const])))

/**
 * One turn: asks the model unless this turn's answer is already saved, runs its tool calls against the draft rebuilt
 * from the conversation, and appends their results. Safe to rerun: the answer is reused, and the calls work the
 * same against the same draft. `done` when the loop should stop; `wait` when the lead handed slides out, whose
 * results the Workflow saves once the slide designers finish.
 */
async function takeTurn({ run, carouselId, attempt, aspect, facts, role, conversationId }: Turn, turn: number): Promise<{ done: boolean; wait?: Wait }> {
  let history = await conversationMessages(conversationId)
  // A stale attempt never started its conversation over, and a stale slide thread is gone.
  if (history.length === 0) return { done: true }
  let answer = history.at(-1)
  if (answer?.role === 'assistant') history = history.slice(0, -1)
  else {
    const shown = await images(trimHistory(history))
    const context = contextParts(await draftInput(run.assetId, run.durationMs), aspect)
    const reply = await askDraftModel(draftRequest(conversationId, context, history, (key) => shown.get(key), roleConfig(role)))
    console.log('Carousel draft turn', { carouselId, attempt, conversationId, turn, finish: reply.finishReason, usage: reply.usage })
    if (reply.finishReason === 'content_filter') throw new AiFailure('script_failed', 'the model declined to write the draft')
    // A cut-off answer may hold a tool call with half its input, so none of it is kept or run.
    if (reply.finishReason === 'length') {
      const cut = note('Your answer was cut off at the length limit, so none of it was kept. Write it again with less markup.')
      return { done: !(await appendMessage(conversationId, carouselId, attempt, { seq: history.length, role: 'user', content: [cut] })) }
    }
    answer = { seq: history.length, role: 'assistant', content: reply.messages }
    if (!(await appendMessage(conversationId, carouselId, attempt, answer))) return { done: true }
  }

  const calls = toolCalls(answer)
  if (calls.length === 0) return { done: true }
  const replayed = replay(history, aspect, run.durationMs, role)
  const { usage } = replayed
  let { state } = replayed
  /** Moves the draft to `next` and mirrors it in the progress, with `latest` the slide it touched (undefined keeps it). */
  const progress = async (next: DraftState, latest?: number | null) => {
    const before = state
    state = next
    if (next.plan === before.plan && next.slides.length === before.slides.length)
      await patchProgress(carouselId, attempt, { slides: changed(before.slides, next.slides), slideStatus: changed(before.slideStatus, next.slideStatus), latest })
    else await saveProgress(carouselId, attempt, { phase: 'designing', aspect, facts, ...next, latest: latest ?? null })
  }
  const results: StoredModelMessage[] = []
  let done = false
  let wait: Omit<Wait, 'seq' | 'results'> | undefined
  for (const call of calls) {
    const result = (text: string, image?: StoredImage) => results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }, ...(image ? [image] : [])] })
    const failure = (text: string) => results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }], error: text })
    // The draft changes under the designers, so nothing after a handoff runs before its answer.
    if (wait) {
      failure(`Not run: wait for the answer to ${calls.find((c) => c.id === wait?.callId)?.name}, then call ${call.name} again.`)
      continue
    }
    const checked = checkCall(state, call, aspect, usage, run.durationMs, role)
    /** Screenshots `url` once and keeps the JPEG in R2 under this call, for the conversation to show. */
    const shoot = async (url: string, size: { width: number; height: number }): Promise<StoredImage> => {
      const [jpeg] = await screenshotPages([url], size)
      const key = draftRenderKey(run.brandId, carouselId, attempt, call.id)
      await env.MEDIA.put(key, jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
      return { type: 'image', source: { type: 'r2', key, mimeType: 'image/jpeg' } }
    }
    switch (checked.kind) {
      case 'error':
        failure(checked.text)
        break
      case 'styles':
        result(stylesText(await brandStyles(run.brandId)))
        break
      case 'style': {
        const style = await styleSnapshot(run.brandId, checked.styleId)
        if (!style) {
          failure(`There is no style with the id ${checked.styleId}. Call list_styles for the creator's styles.`)
          break
        }
        results.push({ role: 'tool', toolCallId: call.id, content: styleParts(style, await styleReferences(style)), metadata: { styleTitle: style.title } })
        break
      }
      case 'edit':
        await progress(checked.state, checked.index)
        result(checked.text)
        break
      case 'render': {
        await progress(checked.state, checked.index)
        const [width, height] = EXPORT_SIZE[aspect]
        try {
          const image = await shoot(await draftRenderUrl(carouselId, attempt, checked.index), { width, height })
          usage.renders.set(checked.index, (usage.renders.get(checked.index) ?? 0) + 1)
          result(`Slide ${checked.index}, rendered at ${width} × ${height}:`, image)
        } catch (error) {
          console.error('Draft render failed', { carouselId, slide: checked.index, error: String(error) })
          failure(`Slide ${checked.index} could not be rendered this time. Check its markup, or carry on.`)
        }
        break
      }
      case 'sheet': {
        await progress(checked.state)
        const sheet = contactSheet(aspect, state.slides.filter(Boolean).length)
        try {
          const image = await shoot(await draftSheetUrl(carouselId, attempt), sheet)
          usage.sheets++
          result(`Every written slide in order, each under its index, ${sheet.tile.width} px wide:`, image)
        } catch (error) {
          console.error('Draft sheet render failed', { carouselId, error: String(error) })
          failure('The carousel could not be rendered this time. Carry on.')
        }
        break
      }
      case 'frame': {
        const moment = momentOf(checked.ms, run)
        const photoId = (await framePhotos(run, [moment])).get(moment)
        if (!photoId) throw new Error(`no frame at ${moment} ms`)
        usage.frames++
        result(`The video at ${moment} ms:`, { type: 'image', source: { type: 'r2', key: photoKey(run.brandId, run.conversionId, photoId), mimeType: 'image/jpeg' } })
        break
      }
      case 'spawn':
        await progress(checked.state)
        wait = { callId: call.id, slides: checked.slides, feedback: checked.feedback, at: results.length }
        break
      case 'finish':
        done = true
        result('Done.')
        break
    }
  }
  if (wait) return { done: false, wait: { ...wait, seq: answer.seq + 1, results: JSON.stringify(results) } }
  const appended = await appendMessage(conversationId, carouselId, attempt, { seq: answer.seq + 1, role: 'user', content: [...results, ...wrapUp(role, turn, done)] })
  return { done: done || !appended }
}

// How long the lead waits for a slide designer, and how far ahead of the others the first one starts, so its
// request writes the prefix they share to the cache before theirs read it.
const SLIDE_TIMEOUT = '6 minutes'
const CACHE_WARM_UP = '5 seconds'

/** The event a slide designer sends the lead when it stops. */
export const slideDoneEvent = ({ index, round }: Handoff) => `slide-done-${index}-r${round}`
export type SlideDone = { status: SlideOutcome['status']; summary: string }
export type SlideParams = { carouselId: string; attempt: number; aspect: Aspect; slideIndex: number; round: number; parentInstanceId: string }
const slideInstanceId = (carouselId: string, attempt: number, { index, round }: Handoff) => `${instanceId(carouselId, attempt)}-s${index}-r${round}`

/** Opens each slide's thread with its handoff, from the lead's history, and starts its SLIDE Workflow. Idempotent. */
async function startSlides({ run, carouselId, attempt, aspect, conversationId }: Turn, wait: Wait, slides: Handoff[]) {
  // The turn's own results so far count, such as a write of the slide in the same answer as its revise_slide.
  const history = [...(await conversationMessages(conversationId)), { seq: wait.seq, role: 'user' as const, content: JSON.parse(wait.results) as StoredModelMessage[] }]
  const { state } = replay(history, aspect, run.durationMs, { kind: 'lead', parallel: true })
  if (!state.plan) throw new Error(`carousel ${carouselId}: a handoff with no outline`)
  const style = lastStyle(history)
  for (const handoff of slides) {
    const content = slideBrief({ plan: state.plan, aspect, index: handoff.index, style, current: state.slides[handoff.index] ?? null, feedback: wait.feedback })
    await openSlideThread(carouselId, attempt, handoff, content)
    await startOnce(env.SLIDE, slideInstanceId(carouselId, attempt, handoff), { carouselId, attempt, aspect, slideIndex: handoff.index, round: handoff.round, parentInstanceId: instanceId(carouselId, attempt) })
  }
}

/**
 * Brings the slide designers' work into the lead's conversation: each thread's slide as it stands, with the status and
 * summary its event gave, or failed when none came in time (that designer is stopped). The answer keeps the outcomes
 * in its metadata, which the replay applies, and the progress shows them.
 */
async function finishHandoff(turn: Turn, n: number, wait: Wait, events: (SlideDone | null)[]) {
  const { run, carouselId, attempt, aspect, conversationId, role } = turn
  const outcomes = await Promise.all(
    wait.slides.map(async (handoff, i): Promise<SlideOutcome> => {
      const id = slideThreadId(carouselId, attempt, handoff.index, handoff.round)
      const event = events[i]
      if (!event) await stopIfRunning(env.SLIDE, slideInstanceId(carouselId, attempt, handoff))
      const { state } = replay(await conversationMessages(id), aspect, run.durationMs, { kind: 'slide', index: handoff.index })
      const slide = state.slides[handoff.index] ?? null
      return { ...handoff, status: event?.status ?? 'failed', summary: event?.summary ?? 'Its designer ran out of time.', slide }
    }),
  )
  await patchProgress(carouselId, attempt, {
    slides: Object.fromEntries(outcomes.flatMap((o) => (o.slide ? [[o.index, o.slide]] : []))),
    slideStatus: Object.fromEntries(outcomes.map((o) => [o.index, o.status])),
  })
  const text = ['The slide designers finished. Their slides are in the draft:', ...outcomes.map((o) => `Slide ${o.index}: ${o.status}. ${o.summary}`)].join('\n')
  const answer: StoredModelMessage = { role: 'tool', toolCallId: wait.callId, content: [{ type: 'text', content: text }], metadata: { outcomes } }
  const results = JSON.parse(wait.results) as StoredModelMessage[]
  results.splice(wait.at, 0, answer)
  await appendMessage(conversationId, carouselId, attempt, { seq: wait.seq, role: 'user', content: [...results, ...wrapUp(role, n, false)] })
}

/** Hands the slides out, waits for each slide designer's event, and saves the handoff's answer. */
async function handOff(step: WorkflowStep, turn: Turn, n: number, wait: Wait) {
  const [first, ...rest] = wait.slides
  await step.do(`handoff-${n}`, RETRY, () => startSlides(turn, wait, [first]))
  if (rest.length) {
    await step.sleep(`warm-up-${n}`, CACHE_WARM_UP)
    await step.do(`handoff-${n}-rest`, RETRY, () => startSlides(turn, wait, rest))
  }
  const events = await Promise.all(
    wait.slides.map((handoff) =>
      step.waitForEvent<SlideDone>(`wait-${n}-s${handoff.index}`, { type: slideDoneEvent(handoff), timeout: SLIDE_TIMEOUT }).then(
        (event) => event.payload,
        () => null,
      ),
    ),
  )
  await step.do(`turn-${n}-handoff`, RETRY, () => finishHandoff(turn, n, wait, events))
}

/** Saves what the conversation built as the draft. False, and the carousel failed, when it built no slide. */
async function saveDraft({ run, carouselId, attempt, aspect, facts, role, conversationId }: Turn) {
  const history = await conversationMessages(conversationId)
  const { state } = replay(history, aspect, run.durationMs, role)
  const slides = state.slides.filter((s): s is Slide => s !== null)
  if (slides.length === 0) {
    await failCarousel(carouselId, attempt, 'script_failed', 'Glendy wrote no slides')
    return false
  }
  const slideStatus = state.slides.map((s) => (s ? ('done' as const) : ('queued' as const)))
  await saveProgress(carouselId, attempt, { phase: 'saving', aspect, facts, plan: state.plan, slides: state.slides, slideStatus, latest: null })
  await writeDraft(carouselId, attempt, { doc: { v: 1, title: state.plan?.title || 'Carousel', aspect, slides }, model: DRAFT_MODEL })
  return true
}

export class CarouselWorkflow extends WorkflowEntrypoint<Env, CarouselParams> {
  async run(event: WorkflowEvent<CarouselParams>, step: WorkflowStep) {
    const { carouselId, attempt, aspect = '4:5' } = event.payload
    // What a step that ran out of retries means.
    const stage: { error: CarouselError } = { error: 'unknown' }
    try {
      const run = await step.do('load', RETRY, () => carouselForRun(carouselId, attempt))
      if (!run) return { status: 'skipped' }

      const facts = await step.do('reading', RETRY, async () => {
        const { segments } = await draftInput(run.assetId, run.durationMs)
        const words = segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0)
        const read = { durationMs: run.durationMs, words }
        await startDraftConversation(carouselId, attempt)
        await saveProgress(carouselId, attempt, { phase: 'reading', aspect, facts: read, plan: null, slides: [], slideStatus: [], latest: null })
        return read
      })

      // In a step, so a replay after DRAFT_MODE changed keeps the mode the run started with.
      const parallel = await step.do('mode', async () => draftMode() === 'parallel')
      const role: Role = { kind: 'lead', parallel }
      const turn: Turn = { run, carouselId, attempt, aspect, facts, role, conversationId: draftConversationId(carouselId) }
      stage.error = 'script_failed'
      for (let n = 1; n <= roleConfig(role).maxTurns; n++) {
        const taken = await step.do(`turn-${n}`, RETRY, () => outcome(() => takeTurn(turn, n), AiFailure))
        // A model that fails for good keeps the slides it wrote: the save fails the carousel only when there are none.
        if (!taken.ok) console.error('Carousel draft turn failed', { carouselId, attempt, turn: n, detail: taken.detail })
        if (!taken.ok || taken.value.done) break
        if (taken.value.wait) await handOff(step, turn, n, taken.value.wait)
      }

      stage.error = 'unknown'
      const saved = await step.do('save', RETRY, () => saveDraft(turn))
      return saved ? { status: 'draft' } : { status: 'failed', errorCode: 'script_failed' }
    } catch (error) {
      const detail = error instanceof AiFailure ? error.detail : String(error).slice(0, 500)
      await step.do('finished', () => failCarousel(carouselId, attempt, stage.error, detail))
      return { status: 'failed', errorCode: stage.error }
    }
  }
}

/**
 * A slide designer (docs/design/carousel-editor.md, "Lead and slide designers"): the draft loop in the slide role, on
 * its own thread, writing its slide into the progress. However it stops (done, its turn limit, or a failure), it marks
 * its slide done or failed and tells the lead with a `slide-done-{index}-r{round}` event. A stale attempt stops
 * without writing anything.
 */
export class SlideWorkflow extends WorkflowEntrypoint<Env, SlideParams> {
  async run(event: WorkflowEvent<SlideParams>, step: WorkflowStep) {
    const { carouselId, attempt, aspect, slideIndex: index, round, parentInstanceId } = event.payload
    const run = await step.do('load', RETRY, () => carouselForRun(carouselId, attempt))
    if (!run) return { status: 'skipped' }
    const role: Role = { kind: 'slide', index }
    const turn: Turn = { run, carouselId, attempt, aspect, facts: null, role, conversationId: slideThreadId(carouselId, attempt, index, round) }
    let summary: string | null = null
    try {
      for (let n = 1; n <= roleConfig(role).maxTurns; n++) {
        const taken = await step.do(`turn-${n}`, RETRY, () => outcome(() => takeTurn(turn, n), AiFailure))
        if (!taken.ok) {
          console.error('Slide designer turn failed', { carouselId, attempt, index, round, turn: n, detail: taken.detail })
          summary = 'Its model failed.'
          break
        }
        if (taken.value.done) break
      }
    } catch (error) {
      console.error('Slide designer failed', { carouselId, attempt, index, round, error: String(error).slice(0, 500) })
      summary = 'It failed.'
    }
    return step.do('finished', RETRY, () => finishSlide(turn, round, parentInstanceId, summary))
  }
}

/** Marks the slide done when its designer wrote it, else failed, and sends the lead the event it waits for. */
async function finishSlide({ run, carouselId, attempt, aspect, role, conversationId }: Turn, round: number, parentInstanceId: string, failure: string | null): Promise<SlideDone> {
  if (role.kind !== 'slide') throw new Error('finishSlide is for a slide designer')
  const history = await conversationMessages(conversationId)
  const { state } = replay(history, aspect, run.durationMs, role)
  const status = state.slides[role.index] ? 'done' : 'failed'
  const summary = failure ?? finishedWith(history)?.slice(0, 1000) ?? 'It stopped without calling done.'
  await patchProgress(carouselId, attempt, { slideStatus: { [role.index]: status } })
  const payload: SlideDone = { status, summary }
  // A lead that is gone, or stopped waiting, has no use for the event.
  await env.CAROUSEL.get(parentInstanceId)
    .then((lead) => lead.sendEvent({ type: slideDoneEvent({ index: role.index, round }), payload }))
    .catch((error: unknown) => console.warn('Slide designer could not reach its lead', { carouselId, attempt, index: role.index, round, error: String(error) }))
  return payload
}
