// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"). A turn starts it once the board's
// sources are processed (./turn-workflow.ts), and its end ends the turn. Glendy writes the draft as a tool loop, one
// model turn per step, so a crash or a retry resumes at the turn it was on. The turn's chat messages are the loop's
// only memory: each step reads them, rebuilds the draft from the tool calls they answered, asks the model once, runs
// its tool calls and appends both messages. The progress mirrors the draft for the loading screen and the render route:
// a change to one slide writes that slide and its status alone, and the outline, a delete or a move rewrites it whole.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { contactSheet, type BuildingSlide, type CarouselError } from '#/lib/carousel'
import { clamp, EXPORT_SIZE, type Aspect, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { and, eq } from 'drizzle-orm'
import { carousel, glendyTurn } from '#/server/db/schema'
import { brandStyles, styleSnapshot } from '#/server/styles/styles'
import { outcome, RETRY } from '#/server/workflows'
import { AiFailure, askDraftModel, DRAFT_MODEL } from './ai'
import { draftInput, styleReferences } from './analysis'
import { screenshotPages } from './browser'
import { attemptRunning, carouselForRun, failCarousel, patchProgress, saveProgress, writeDraft, type CarouselParams } from './carousels'
import {
  appendTurnMessage,
  forModel,
  nextSeq,
  note,
  setTurnLive,
  toolCalls,
  turnMessages,
  type LiveReply,
  type StoredImage,
  type StoredMessage,
  type StoredModelMessage,
} from './chat'
import { checkCall, contextParts, draftRequest, imageKeys, MAX_TURNS, replay, styleParts, stylesText, trimHistory, watchAnswer, type DraftState } from './draft-agent'
import { draftRenderKey, photoKey } from './keys'
import { snapToFrame } from './media'
import { framePhotos, sourceVideo } from './photos'
import { draftRenderUrl } from './render'
import { endDraftTurn } from './turns'

type Run = { boardId: string; brandId: string; sourceId: string; assetId: string; sourceKey: string; durationMs: number; fps: number | null }
type Turn = { run: Run; carouselId: string; attempt: number; turnId: string; aspect: Aspect }

/** Matches while this draft attempt runs for its turn, and nothing once either is stale, finished or cancelled. */
const draftRunning = ({ carouselId, attempt, turnId }: Pick<Turn, 'carouselId' | 'attempt' | 'turnId'>) =>
  db
    .select({ id: carousel.id })
    .from(carousel)
    .innerJoin(glendyTurn, eq(glendyTurn.carouselId, carousel.id))
    .where(and(attemptRunning(carouselId, attempt), eq(glendyTurn.id, turnId), eq(glendyTurn.status, 'running')))

/** This draft attempt's writes to its turn's chat: each one lands only while the attempt still runs for its turn. */
function chatOf(t: Pick<Turn, 'run' | 'carouselId' | 'attempt' | 'turnId'>) {
  return {
    /** The turn's messages the model reads, from the creator's message on. */
    history: async () => forModel(await turnMessages(t.turnId)),
    append: (message: StoredMessage) => appendTurnMessage({ boardId: t.run.boardId, turnId: t.turnId }, draftRunning(t), message),
    live: (live: LiveReply | null) => setTurnLive(t.turnId, draftRunning(t), live),
  }
}

/** A moment of the video, kept inside it and snapped to the start of a frame. */
const momentOf = (timeMs: number, run: Pick<Run, 'durationMs' | 'fps'>) => Math.floor(snapToFrame(clamp(Math.round(timeMs), 0, run.durationMs - 1), run.fps))

// Turns left when the model is told to wrap up.
const WRAP_UP_TURNS = 5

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
 * same against the same draft. `done` when the loop should stop.
 */
async function takeTurn({ run, carouselId, attempt, turnId, aspect }: Turn, turn: number): Promise<{ done: boolean }> {
  const chat = chatOf({ run, carouselId, attempt, turnId })
  let history: StoredMessage[] = await chat.history()
  // A turn whose creator's message is gone has nothing to answer.
  if (history.length === 0) return { done: true }
  let answer = history.at(-1)
  // The slides the progress shows Glendy writing in this answer, until each one's write replaces it.
  let building: BuildingSlide[] = []
  // What the panel shows while it lasts: a failed save leaves the draft as it is.
  const shows = (what: string) => (error: unknown) => console.error(`Draft ${what} save failed`, { carouselId, error: String(error) })
  if (answer?.role === 'assistant') history = history.slice(0, -1)
  else {
    // The turn is the board chat's only writer while it runs, so the next seq stays free until its answer is saved.
    const seq = await nextSeq(run.boardId)
    const [, shown, input] = await Promise.all([
      chat.live({ seq, thinking: true, parts: [], status: {} }).catch(shows('live reply')),
      images(trimHistory(history)),
      draftInput(run.assetId, run.durationMs),
    ])
    const context = contextParts(input, aspect)
    const watch = watchAnswer(seq, aspect, {
      live: (live) => chat.live(live).catch(shows('live reply')),
      building: (preview) => patchProgress(carouselId, attempt, { building: preview }).catch(shows('preview')),
    })
    const reply = await askDraftModel(draftRequest(turnId, context, history, (key) => shown.get(key)), watch.onChunk).finally(watch.done)
    building = watch.building
    console.log('Carousel draft turn', { carouselId, attempt, turn, finish: reply.finishReason, usage: reply.usage })
    if (reply.finishReason === 'content_filter') throw new AiFailure('script_failed', 'the model declined to write the draft')
    // A cut-off answer may hold a tool call with half its input, so none of it is kept or run.
    if (reply.finishReason === 'length') {
      await patchProgress(carouselId, attempt, { building: [] })
      const cut = note('Your answer was cut off at the length limit, so none of it was kept. Write it again with less markup.')
      return { done: !(await chat.append({ seq, role: 'user', content: [cut] })) }
    }
    answer = { seq, role: 'assistant', content: reply.messages }
    if (!(await chat.append(answer))) return { done: true }
  }

  const calls = toolCalls(answer)
  if (calls.length === 0) return { done: true }
  const replayed = replay(history, aspect, run.durationMs)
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
    return chat.live(live).catch(shows('live reply'))
  }
  let done = false
  for (const call of calls) {
    await mark(call.id, 'running')
    const checked = checkCall(state, call, aspect, usage, run.durationMs)
    const result = (text: string, image?: StoredImage) => results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }, ...(image ? [image] : [])] })
    const failure = (text: string) => results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }], error: text })
    /** Screenshots `url` once and keeps the JPEG in R2 under this call, for the conversation to show. */
    const shoot = async (url: string, size: { width: number; height: number }): Promise<StoredImage> => {
      const [jpeg] = await screenshotPages([url], size)
      const key = draftRenderKey({ ...run, carouselId }, attempt, call.id)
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
        result(`The video at ${moment} ms:`, { type: 'image', source: { type: 'r2', key: photoKey(run, photoId), mimeType: 'image/jpeg' } })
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
  const appended = await chat.append({ seq: answer.seq + 1, role: 'user', content: [...results, ...wrapUp] })
  return { done: done || !appended }
}

/** Ends this draft attempt as failed, and the turn it runs for with it, in one batch. */
async function endFailed(t: Pick<Turn, 'carouselId' | 'attempt' | 'turnId'>, errorCode: CarouselError, errorDetail: string | null) {
  await db.batch([failCarousel(t.carouselId, t.attempt, errorCode, errorDetail), endDraftTurn(t.turnId, t.carouselId, t.attempt, { errorCode, errorDetail })])
}

/** Saves what the turn's messages built as the draft, and ends the turn. False, and both failed, when it built no slide. */
async function saveDraft(t: Turn) {
  const chat = chatOf(t)
  await chat.live(null)
  const { state } = replay(await chat.history(), t.aspect, t.run.durationMs)
  const slides = state.slides.filter((s): s is Slide => s !== null)
  if (slides.length === 0) {
    await endFailed(t, 'script_failed', 'Glendy wrote no slides')
    return false
  }
  // The turn ends done in the batch that saves the draft.
  await writeDraft(t.carouselId, t.attempt, { doc: { v: 1, title: state.plan?.title || 'Carousel', aspect: t.aspect, slides }, model: DRAFT_MODEL }, [
    endDraftTurn(t.turnId, t.carouselId, t.attempt, null),
  ])
  return true
}

export class CarouselWorkflow extends WorkflowEntrypoint<Env, CarouselParams> {
  async run(event: WorkflowEvent<CarouselParams>, step: WorkflowStep) {
    const { carouselId, attempt, turnId } = event.payload
    // What a step that ran out of retries means.
    const stage: { error: CarouselError } = { error: 'unknown' }
    const fail = async (errorCode: CarouselError, errorDetail: string | null) => {
      await step.do('finished', RETRY, async () => {
        await setTurnLive(turnId, draftRunning({ carouselId, attempt, turnId }), null)
        await endFailed({ carouselId, attempt, turnId }, errorCode, errorDetail)
      })
      return { status: 'failed', errorCode }
    }
    try {
      const loaded = await step.do('load', RETRY, () => carouselForRun(carouselId, attempt))
      if (!loaded) return { status: 'skipped' }
      // The turn had the source processed and checked it is a video.
      const video = await step.do('find-video', RETRY, () => sourceVideo(loaded.boardId).then((v) => v ?? null))
      if (!video) return fail('not_a_video', 'the board has no source video')
      if (!video.durationMs) return fail('unknown', 'the video has no probed length')
      const run: Run = { boardId: loaded.boardId, brandId: loaded.brandId, sourceId: video.sourceId, assetId: video.assetId, sourceKey: video.key, durationMs: video.durationMs, fps: video.fps }
      const aspect = loaded.aspect

      await step.do('reading', RETRY, () => saveProgress(carouselId, attempt, { aspect, plan: null, slides: [], slideStatus: [] }))

      const turn: Turn = { run, carouselId, attempt, turnId, aspect }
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
      return fail(stage.error, error instanceof AiFailure ? error.detail : String(error).slice(0, 500))
    }
  }
}
