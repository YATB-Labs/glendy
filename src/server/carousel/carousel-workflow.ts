// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"): Glendy writes the draft as a tool loop,
// one model turn per step, so a crash or a retry resumes at the turn it was on. The conversation rows are the loop's
// only memory: each step reads them, rebuilds the draft from the tool calls they answered, asks the model once, runs
// its tool calls and appends both messages. The progress mirrors the draft for the loading screen and the render route.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { CarouselError, CarouselProgress } from '#/lib/carousel'
import { clamp, EXPORT_SIZE, type Aspect, type Slide } from '#/lib/carousel-doc'
import { outcome, RETRY } from '#/server/workflows'
import { AiFailure, askDraftModel, DRAFT_MODEL } from './ai'
import { draftInput } from './analysis'
import { screenshotPages } from './browser'
import { carouselForRun, failCarousel, saveProgress, writeDraft, type CarouselParams } from './carousels'
import { appendDraftMessage, conversationMessages, draftConversationId, startDraftConversation, type StoredMessage, type StoredToolResult } from './conversations'
import { checkCall, contextBlocks, draftRequest, draftRequestText, MAX_TURNS, replay, storedAnswer, toolCalls, trimHistory } from './draft-agent'
import { draftRenderKey, photoKey } from './keys'
import { snapToFrame } from './media'
import { framePhotos } from './photos'
import { draftRenderUrl } from './render'

type Run = NonNullable<Awaited<ReturnType<typeof carouselForRun>>>
type Turn = { run: Run; carouselId: string; attempt: number; aspect: Aspect; facts: CarouselProgress['facts'] }

/** A moment of the video, kept inside it and snapped to the start of a frame. */
export const momentOf = (timeMs: number, run: Pick<Run, 'durationMs' | 'fps'>) => Math.floor(snapToFrame(clamp(Math.round(timeMs), 0, run.durationMs - 1), run.fps))

// Turns left when the model is told to wrap up.
const WRAP_UP_TURNS = 5

/** Every image the history still shows, read from R2 as base64. */
async function images(history: StoredMessage[]) {
  const keys = new Set(history.flatMap((m) => m.content.flatMap((b) => (b.type === 'tool_result' ? b.content.flatMap((c) => (c.type === 'image' ? [c.source.key] : [])) : []))))
  const read = await Promise.all(
    [...keys].map(async (key) => {
      const object = await env.MEDIA.get(key)
      if (!object) throw new Error(`${key} is missing from R2`)
      return [key, Buffer.from(await object.arrayBuffer()).toString('base64')] as const
    }),
  )
  return new Map(read)
}

/**
 * One turn: asks the model unless this turn's answer is already saved, runs its tool calls against the draft rebuilt
 * from the conversation, and appends their results. Safe to rerun: the answer is reused, and the calls work the
 * same against the same draft. `done` when the loop should stop.
 */
async function takeTurn({ run, carouselId, attempt, aspect, facts }: Turn, turn: number): Promise<{ done: boolean }> {
  let history = await conversationMessages(draftConversationId(carouselId))
  // A stale attempt never started its conversation over.
  if (history.length === 0) return { done: true }
  let answer = history.at(-1)
  if (answer?.role === 'assistant') history = history.slice(0, -1)
  else {
    const shown = await images(trimHistory(history))
    const context = contextBlocks(await draftInput(run.assetId, run.durationMs, run.style), aspect)
    const message = await askDraftModel(draftRequest(context, history, (key) => shown.get(key) ?? ''))
    console.log('Carousel draft turn', { carouselId, attempt, turn, stop: message.stop_reason, usage: message.usage })
    if (message.stop_reason === 'refusal') throw new AiFailure('script_failed', 'the model declined to write the draft')
    answer = { seq: history.length, role: 'assistant', content: storedAnswer(message.content) }
    await appendDraftMessage(carouselId, attempt, answer)
    // A cut-off answer may hold a tool call with half its input: answer every call with an error instead of running it.
    if (message.stop_reason === 'max_tokens') {
      const cut = toolCalls(answer).map(
        (c): StoredToolResult => ({ type: 'tool_result', tool_use_id: c.id, is_error: true, content: [{ type: 'text', text: 'Your answer was cut off at the length limit. Write it again with less markup.' }] }),
      )
      if (cut.length) await appendDraftMessage(carouselId, attempt, { seq: answer.seq + 1, role: 'user', content: cut })
      return { done: cut.length === 0 }
    }
  }

  const calls = toolCalls(answer)
  if (calls.length === 0) return { done: true }
  const replayed = replay(history, aspect, run.durationMs)
  const { usage } = replayed
  let { state } = replayed
  const progress = (working: number | null) => saveProgress(carouselId, attempt, { phase: 'designing', aspect, facts, plan: state.plan, slides: state.slides, working })
  const results: StoredToolResult[] = []
  let done = false
  for (const call of calls) {
    const checked = checkCall(state, call, aspect, usage, run.durationMs)
    const result = (content: StoredToolResult['content'], error = false) => results.push({ type: 'tool_result', tool_use_id: call.id, ...(error && { is_error: true }), content })
    switch (checked.kind) {
      case 'error':
        result([{ type: 'text', text: checked.text }], true)
        break
      case 'edit':
        state = checked.state
        await progress(checked.index)
        result([{ type: 'text', text: checked.text }])
        break
      case 'render': {
        await progress(checked.index)
        const [width, height] = EXPORT_SIZE[aspect]
        try {
          const [jpeg] = await screenshotPages([await draftRenderUrl(carouselId, attempt, checked.index)], { width, height })
          const key = draftRenderKey(run.brandId, carouselId, attempt, call.id)
          await env.MEDIA.put(key, jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
          usage.renders.set(checked.index, (usage.renders.get(checked.index) ?? 0) + 1)
          result([
            { type: 'text', text: `Slide ${checked.index}, rendered at ${width} × ${height}:` },
            { type: 'image', source: { type: 'r2', key, media_type: 'image/jpeg' } },
          ])
        } catch (error) {
          console.error('Draft render failed', { carouselId, slide: checked.index, error: String(error) })
          result([{ type: 'text', text: `Slide ${checked.index} could not be rendered this time. Check its markup, or carry on.` }], true)
        }
        break
      }
      case 'frame': {
        const moment = momentOf(checked.ms, run)
        const photoId = (await framePhotos(run, [moment])).get(moment)
        if (!photoId) throw new Error(`no frame at ${moment} ms`)
        usage.frames++
        result([
          { type: 'text', text: `The video at ${moment} ms:` },
          { type: 'image', source: { type: 'r2', key: photoKey(run.brandId, run.conversionId, photoId), media_type: 'image/jpeg' } },
        ])
        break
      }
      case 'finish':
        done = true
        result([{ type: 'text', text: 'Done.' }])
        break
    }
  }
  const left = MAX_TURNS - turn
  const note = !done && left <= WRAP_UP_TURNS ? [{ type: 'text' as const, text: `${left} turns left. Finish the slides you have and call finish.` }] : []
  await appendDraftMessage(carouselId, attempt, { seq: answer.seq + 1, role: 'user', content: [...results, ...note] })
  return { done }
}

/** Saves what the conversation built as the draft. False, and the carousel failed, when it built no slide. */
async function saveDraft({ run, carouselId, attempt, aspect, facts }: Turn) {
  const history = await conversationMessages(draftConversationId(carouselId))
  const { state } = replay(history, aspect, run.durationMs)
  const slides = state.slides.filter((s): s is Slide => s !== null)
  if (slides.length === 0) {
    await failCarousel(carouselId, attempt, 'script_failed', 'Glendy wrote no slides')
    return false
  }
  await saveProgress(carouselId, attempt, { phase: 'saving', aspect, facts, plan: state.plan, slides: state.slides, working: null })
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
        const { segments, style } = await draftInput(run.assetId, run.durationMs, run.style)
        const words = segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0)
        const read = { durationMs: run.durationMs, words, styleTitle: style?.title ?? null, references: style?.images.length ?? 0 }
        await startDraftConversation(carouselId, attempt, draftRequestText(read.styleTitle))
        await saveProgress(carouselId, attempt, { phase: 'reading', aspect, facts: read, plan: null, slides: [], working: null })
        return read
      })

      const turn: Turn = { run, carouselId, attempt, aspect, facts }
      stage.error = 'script_failed'
      for (let n = 1; n <= MAX_TURNS; n++) {
        const taken = await step.do(`turn-${n}`, RETRY, () => outcome(() => takeTurn(turn, n), AiFailure))
        // A model that fails for good keeps the slides it wrote: the save fails the carousel only when there are none.
        if (!taken.ok) console.error('Carousel draft turn failed', { carouselId, attempt, turn: n, detail: taken.detail })
        if (!taken.ok || taken.value.done) break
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
