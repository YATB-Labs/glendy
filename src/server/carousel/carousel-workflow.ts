// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"): Glendy writes the draft as a tool loop,
// one model turn per step, so a crash or a retry resumes at the turn it was on. The conversation rows are the loop's
// only memory: each step reads them, rebuilds the draft from the tool calls they answered, asks the model once, runs
// its tool calls and appends both messages. The progress mirrors the draft for the loading screen and the render route:
// a change to one slide writes that slide and its status alone, and the outline, a delete or a move rewrites it whole.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { ASK_QUESTIONS } from '#/lib/questions'
import { contactSheet, type BuildingSlide, type CarouselError } from '#/lib/carousel'
import { clamp, EXPORT_SIZE, type Aspect, type Slide } from '#/lib/carousel-doc'
import { chargeAiCall } from '#/server/billing/ai-charges'
import { hasWalletFunds } from '#/server/billing/wallet'
import { captureServerException } from '#/server/posthog'
import { outcome, RETRY } from '#/server/workflows'
import { AiFailure, askDraftModel, DRAFT_MODEL } from './ai'
import { draftInput, getUploadAnswer, listUploadsAnswer, readImages, styleAnswer } from './analysis'
import { screenshotPages } from './browser'
import { carouselForRun, failCarousel, patchProgress, saveProgress, writeDraft, type CarouselParams } from './carousels'
import {
  appendDraftMessage,
  conversationMessages,
  draftConversationId,
  note,
  setLiveReply,
  startDraftConversation,
  toolCalls,
  type LiveReply,
  type StoredImage,
  type StoredMessage,
  type StoredModelMessage,
} from './conversations'
import { checkCall, contextParts, draftRequest, MAX_TURNS, photoSources, replay, trimHistory, watchAnswer, type DraftState } from './draft-agent'
import { draftRenderKey, photoKey } from './keys'
import { awaitAnswer, notAsked, openQuestions } from './questions'
import { snapToFrame } from './media'
import { framePhotos } from './photos'
import { draftRenderUrl } from './render'
import { resolvePhotos } from './tools'

type Run = NonNullable<Awaited<ReturnType<typeof carouselForRun>>>
type Turn = { run: Run; carouselId: string; attempt: number; aspect: Aspect }

/** A moment of the video, kept inside it and snapped to the start of a frame. */
const momentOf = (timeMs: number, run: Pick<Run, 'durationMs' | 'fps'>) => Math.floor(snapToFrame(clamp(Math.round(timeMs), 0, run.durationMs - 1), run.fps))

// Turns left when the model is told to wrap up.
const WRAP_UP_TURNS = 5

/** The photos the slides in `messages` name: frames of the video, cut once, and copies of the creator's uploads. */
const draftPhotos = (run: Run, carouselId: string, messages: StoredMessage[]) => resolvePhotos({ userId: run.userId }, { id: carouselId, conversionId: run.conversionId, brandId: run.brandId }, photoSources(messages))

/** The entries of `after` that differ from `before`, by index. */
const changed = <T>(before: readonly T[], after: readonly T[]) => Object.fromEntries(after.flatMap((v, i) => (v === before[i] ? [] : [[i, v] as const])))

/**
 * One turn: asks the model unless this turn's answer is already saved, runs its tool calls against the draft rebuilt
 * from the conversation, and appends their results. Safe to rerun: the answer is reused, and the calls work the
 * same against the same draft. `done` when the loop should stop.
 */
async function takeTurn({ run, carouselId, attempt, aspect }: Turn, turn: number): Promise<{ done: boolean; waiting?: string }> {
  let history: StoredMessage[] = await conversationMessages(draftConversationId(carouselId))
  // A stale attempt never started its conversation over.
  if (history.length === 0) return { done: true }
  let answer = history.at(-1)
  // The slides the progress shows Glendy writing in this answer, until each one's write replaces it.
  let building: BuildingSlide[] = []
  // What the panel shows while it lasts: a failed save leaves the draft as it is.
  const shows = (what: string) => (error: unknown) => console.error(`Draft ${what} save failed`, { carouselId, error: String(error) })
  if (answer?.role === 'assistant') history = history.slice(0, -1)
  else {
    // Allow turn 1 (pre-flight gated at start) to finish even if it dips below $0; stop cleanly between turns once depleted.
    if (turn > 1 && !(await hasWalletFunds({ userId: run.userId }))) return { done: true }
    const seq = history.length
    const [, shown, input] = await Promise.all([
      setLiveReply(carouselId, attempt, { seq, thinking: true, parts: [], status: {} }).catch(shows('live reply')),
      readImages(trimHistory(history)),
      draftInput(run.assetId, run.durationMs),
    ])
    const context = contextParts(input, aspect, run.brandKit)
    const watch = watchAnswer(seq, aspect, {
      live: (live) => setLiveReply(carouselId, attempt, live).catch(shows('live reply')),
      building: (preview) => patchProgress(carouselId, attempt, { building: preview }).catch(shows('preview')),
    })
    const reply = await askDraftModel(draftRequest(draftConversationId(carouselId), context, history, (key) => shown.get(key)), watch.onChunk).finally(watch.done)
    building = watch.building
    console.log('Carousel draft turn', { carouselId, attempt, turn, finish: reply.finishReason, usage: reply.usage })
    await chargeAiCall({
      userId: run.userId,
      carouselId,
      idempotencyKey: `ai:draft:${carouselId}:${attempt}:${seq}`,
      referenceId: `${carouselId}:attempt-${attempt}`,
      operation: 'draft_turn',
      model: DRAFT_MODEL,
      usage: reply.aiUsage,
      gatewayLogId: reply.gatewayLogId,
    })
    if (reply.finishReason === 'content_filter') throw new AiFailure('script_failed', 'the model declined to write the draft')
    // A cut-off answer may hold a tool call with half its input, so none of it is kept or run.
    if (reply.finishReason === 'length') {
      await patchProgress(carouselId, attempt, { building: [] })
      const cut = note('Your answer was cut off at the length limit, so none of it was kept. Write it again with less markup.')
      return { done: !(await appendDraftMessage(carouselId, attempt, { seq: history.length, role: 'user', content: [cut] })) }
    }
    answer = { seq: history.length, role: 'assistant', content: reply.messages }
    if (!(await appendDraftMessage(carouselId, attempt, answer))) return { done: true }
  }

  const calls = toolCalls(answer)
  if (calls.length === 0) return { done: true }
  const waiting = await openQuestions({ carouselId, conversationId: draftConversationId(carouselId), seq: answer.seq, askId: null, attempt }, calls)
  if (waiting) return { done: false, waiting }
  const photos = await draftPhotos(run, carouselId, [...history, answer])
  const replayed = replay(history, aspect, run.durationMs, photos)
  const { usage } = replayed
  let { state } = replayed
  /** Moves the draft to `next` and mirrors it in the progress. A slide it saves leaves `building` in the same write, so the preview turns into the slide without a gap. */
  const progress = async (next: DraftState) => {
    const before = state
    state = next
    building = building.filter((b) => !next.slides.some((s) => s?.id === b.slide.id))
    if (next.plan === before.plan && next.slides.length === before.slides.length)
      await patchProgress(carouselId, attempt, { slides: changed(before.slides, next.slides), slideStatus: changed(before.slideStatus, next.slideStatus), building })
    else await saveProgress(carouselId, attempt, { aspect, ...next, building })
  }
  const results: StoredModelMessage[] = []
  // Each call's status for the panel until the results are saved: a retried step starts every call over.
  const live: LiveReply = { seq: answer.seq, thinking: false, parts: [], status: {} }
  const mark = (id: string, status: LiveReply['status'][string]) => {
    live.status[id] = status
    return setLiveReply(carouselId, attempt, live).catch(shows('live reply'))
  }
  let done = false
  for (const call of calls) {
    await mark(call.id, 'running')
    const checked: ReturnType<typeof checkCall> = call.name === ASK_QUESTIONS ? { kind: 'error', text: notAsked(call, calls) } : checkCall(state, call, aspect, usage, run.durationMs, photos)
    const result = (text: string, image?: StoredImage) => results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }, ...(image ? [image] : [])] })
    const failure = (text: string) => results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }], error: text })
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
      case 'style': {
        const answer = await styleAnswer(run.brandId, checked.kind === 'style' ? checked.styleId : undefined)
        if (!answer.ok) failure(answer.text)
        else results.push({ role: 'tool', toolCallId: call.id, content: answer.content, ...(answer.styleTitle && { metadata: { styleTitle: answer.styleTitle } }) })
        break
      }
      case 'uploads': {
        const answer = await listUploadsAnswer({ userId: run.userId }, run.brandId, checked)
        if (!answer.ok) failure(answer.text)
        else results.push({ role: 'tool', toolCallId: call.id, content: answer.content })
        break
      }
      case 'upload': {
        const answer = await getUploadAnswer({ userId: run.userId }, run.brandId, checked.uploadId)
        if (!answer.ok) failure(answer.text)
        else {
          usage.uploads++
          results.push({ role: 'tool', toolCallId: call.id, content: answer.content, metadata: { uploadName: answer.uploadName } })
        }
        break
      }
      case 'edit':
        await progress(checked.state)
        result(checked.text)
        break
      case 'render': {
        await progress(checked.state)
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
          const image = await shoot(await draftRenderUrl(carouselId, attempt, 'sheet'), sheet)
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
      case 'finish':
        done = true
        result('Done.')
        break
    }
    await mark(call.id, results.find((r) => r.toolCallId === call.id)?.error === undefined ? 'done' : 'failed')
  }
  // Whatever no write replaced, such as a call that failed or a preview a crashed run of this step left.
  await patchProgress(carouselId, attempt, { building: [] })
  const left = MAX_TURNS - turn
  const wrapUp = !done && left <= WRAP_UP_TURNS ? [note(`${left} turns left. Finish the slides you have and call finish.`)] : []
  const appended = await appendDraftMessage(carouselId, attempt, { seq: answer.seq + 1, role: 'user', content: [...results, ...wrapUp] })
  return { done: done || !appended }
}

/** Saves what the conversation built as the draft. False, and the carousel failed, when it built no slide. */
async function saveDraft({ run, carouselId, attempt, aspect }: Turn) {
  await setLiveReply(carouselId, attempt, null)
  const history = await conversationMessages(draftConversationId(carouselId))
  const { state } = replay(history, aspect, run.durationMs, await draftPhotos(run, carouselId, history))
  const slides = state.slides.filter((s): s is Slide => s !== null)
  if (slides.length === 0) {
    await failCarousel(carouselId, attempt, 'script_failed', 'Glendy wrote no slides')
    return false
  }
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

      await step.do('reading', RETRY, async () => {
        await startDraftConversation(carouselId, attempt)
        await saveProgress(carouselId, attempt, { aspect, plan: null, slides: [], slideStatus: [] })
      })

      const turn: Turn = { run, carouselId, attempt, aspect }
      stage.error = 'script_failed'
      for (let n = 1; n <= MAX_TURNS; n++) {
        const taken = await step.do(`turn-${n}`, RETRY, () => outcome(() => takeTurn(turn, n), AiFailure))
        // A model that fails for good keeps the slides it wrote: the save fails the carousel only when there are none.
        if (!taken.ok) console.error('Carousel draft turn failed', { carouselId, attempt, turn: n, detail: taken.detail })
        if (!taken.ok || taken.value.done) break
        // Creators watch the draft being written: a question nobody answers soon gets Glendy's best guess.
        if (taken.value.waiting) await awaitAnswer(step, taken.value.waiting, n, '10 minutes')
      }

      stage.error = 'unknown'
      const saved = await step.do('save', RETRY, () => saveDraft(turn))
      return saved ? { status: 'draft' } : { status: 'failed', errorCode: 'script_failed' }
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      const detail = error instanceof AiFailure ? error.detail : String(error).slice(0, 500)
      await step.do('finished', async () => {
        await setLiveReply(carouselId, attempt, null)
        await failCarousel(carouselId, attempt, stage.error, detail)
      })
      return { status: 'failed', errorCode: stage.error }
    }
  }
}
