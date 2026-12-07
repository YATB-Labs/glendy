// CarouselWorkflow (docs/design/carousel-editor.md, "How the draft is written"): a create task's draft, or an edit
// task's edit (./edit-workflow.ts). Its turn starts it once Glendy saved the task (./turn-workflow.ts), and its end ends
// the task. Glendy writes the draft as a tool loop,
// one model turn per step, so a crash or a retry resumes at the turn it was on. The task's messages are the loop's only
// memory: each step reads them, rebuilds the draft from the tool calls they answered, asks the model once, runs its
// tool calls and appends both messages. The progress mirrors the draft for the loading screen and the render route:
// a change to one slide writes that slide and its status alone, and the outline, a delete or a move rewrites it whole.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { contactSheet, type BuildingSlide, type CarouselError } from '#/lib/carousel'
import { clamp, EXPORT_SIZE, type Aspect, type Slide } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { and, eq } from 'drizzle-orm'
import { carousel, glendyTask } from '#/server/db/schema'
import { brandStyles, styleSnapshot } from '#/server/styles/styles'
import { outcome, RETRY } from '#/server/workflows'
import { AiFailure, askDraftModel, DRAFT_MODEL } from './ai'
import { draftInput, styleReferences } from './analysis'
import { screenshotPages } from './browser'
import { attemptRunning, carouselForRun, failCarousel, patchProgress, saveProgress, writeDraft } from './carousels'
import {
  forModel,
  note,
  taskMessages,
  toolCalls,
  type LiveReply,
  type StoredImage,
  type StoredMessage,
  type StoredModelMessage,
} from './chat'
import { checkCall, contextParts, draftRequest, imageKeys, MAX_TURNS, replay, styleParts, stylesText, trimHistory, watchAnswer, type DraftState } from './draft-agent'
import { runEdit } from './edit-workflow'
import { draftRenderKey, photoKey } from './keys'
import { snapToFrame } from './media'
import { framePhotos, sourceVideos, type SourceVideo } from './photos'
import { draftRenderUrl } from './render'
import { appendTaskMessage, endDraftTask, nextTaskSeq, setTaskLive, type TaskParams } from './tasks'

/** A source video the draft reads and cuts frames from, with its probed length. */
type Video = SourceVideo & { durationMs: number }
/** The board the draft is on, and its source videos in order: none on a board started from scratch. */
type Run = { boardId: string; brandId: string; videos: Video[] }
type Turn = TaskParams & { run: Run; aspect: Aspect }

/** Matches while this draft attempt runs for its task, and nothing once either is stale, finished or cancelled. */
const draftRunning = ({ carouselId, attempt, taskId }: TaskParams) =>
  db
    .select({ id: carousel.id })
    .from(carousel)
    .innerJoin(glendyTask, eq(glendyTask.carouselId, carousel.id))
    .where(and(attemptRunning(carouselId, attempt), eq(glendyTask.id, taskId), eq(glendyTask.status, 'running')))

/** This draft attempt's writes to its task's chat: each one lands only while the attempt still runs for its task. */
function chatOf(t: TaskParams) {
  return {
    /** The task's messages the model reads, from Glendy's brief on. */
    history: async () => forModel(await taskMessages(t.taskId)),
    append: (message: StoredMessage) => appendTaskMessage(t.taskId, draftRunning(t), message),
    live: (live: LiveReply | null) => setTaskLive(t.taskId, draftRunning(t), live),
  }
}

/** A moment of the video, kept inside it and snapped to the start of a frame. */
const momentOf = (timeMs: number, video: Pick<Video, 'durationMs' | 'fps'>) => Math.floor(snapToFrame(clamp(Math.round(timeMs), 0, video.durationMs - 1), video.fps))

/** Each source video's length, in order, which the draft's frame calls are checked against. */
const durationsOf = (run: Run) => run.videos.map((v) => v.durationMs)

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
async function takeTurn({ run, carouselId, attempt, taskId, aspect }: Turn, turn: number): Promise<{ done: boolean }> {
  const chat = chatOf({ carouselId, attempt, taskId })
  let history: StoredMessage[] = await chat.history()
  // A task whose brief is gone has nothing to answer.
  if (history.length === 0) return { done: true }
  let answer = history.at(-1)
  // The slides the progress shows Glendy writing in this answer, until each one's write replaces it.
  let building: BuildingSlide[] = []
  // What the panel shows while it lasts: a failed save leaves the draft as it is.
  const shows = (what: string) => (error: unknown) => console.error(`Draft ${what} save failed`, { carouselId, error: String(error) })
  if (answer?.role === 'assistant') history = history.slice(0, -1)
  else {
    // The task's run is its chat's only writer, so the next seq stays free until its answer is saved.
    const seq = await nextTaskSeq(taskId)
    const [, shown, input] = await Promise.all([
      chat.live({ seq, thinking: true, parts: [], status: {} }).catch(shows('live reply')),
      images(trimHistory(history)),
      draftInput(run.videos),
    ])
    const context = contextParts(input, aspect)
    const watch = watchAnswer(seq, aspect, {
      live: (live) => chat.live(live).catch(shows('live reply')),
      building: (preview) => patchProgress(carouselId, attempt, { building: preview }).catch(shows('preview')),
    })
    const reply = await askDraftModel(draftRequest(taskId, context, history, (key) => shown.get(key)), watch.onChunk).finally(watch.done)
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
  const replayed = replay(history, aspect, durationsOf(run))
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
    const checked = checkCall(state, call, aspect, usage, durationsOf(run))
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
        const video = run.videos[checked.source]
        const moment = momentOf(checked.ms, video)
        const photoId = (await framePhotos({ ...run, sourceId: video.sourceId, assetId: video.assetId, sourceKey: video.key }, [moment])).get(moment)
        if (!photoId) throw new Error(`no frame at ${moment} ms`)
        usage.frames++
        result(`Source ${checked.source + 1} at ${moment} ms:`, { type: 'image', source: { type: 'r2', key: photoKey(run, photoId), mimeType: 'image/jpeg' } })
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

/** Ends this draft attempt as failed, and the task it runs for with it, in one batch. */
async function endFailed(t: TaskParams, errorCode: CarouselError, errorDetail: string | null) {
  await db.batch([failCarousel(t.carouselId, t.attempt, errorCode, errorDetail), endDraftTask(t.taskId, t.carouselId, t.attempt, { errorCode, errorDetail })])
}

/**
 * Saves what the task's messages built as the draft, and ends the task. False, and both failed, when it built no slide:
 * with `failure`, why the model stopped, or else script_failed.
 */
async function saveDraft(t: Turn, failure: { code: CarouselError; detail: string | null } | null) {
  const chat = chatOf(t)
  await chat.live(null)
  const { state } = replay(await chat.history(), t.aspect, durationsOf(t.run))
  const slides = state.slides.filter((s): s is Slide => s !== null)
  if (slides.length === 0) {
    await endFailed(t, failure?.code ?? 'script_failed', failure?.detail ?? 'Glendy wrote no slides')
    return false
  }
  // The task ends done in the batch that saves the draft.
  await writeDraft(t.carouselId, t.attempt, { doc: { v: 1, title: state.plan?.title || 'Carousel', aspect: t.aspect, slides }, model: DRAFT_MODEL }, [
    endDraftTask(t.taskId, t.carouselId, t.attempt, null),
  ])
  return true
}

export class CarouselWorkflow extends WorkflowEntrypoint<Env, TaskParams> {
  async run(event: WorkflowEvent<TaskParams>, step: WorkflowStep) {
    if (event.payload.kind === 'edit') return runEdit(event.payload, step)
    const { carouselId, attempt, taskId } = event.payload
    // What a step that ran out of retries means.
    const stage: { error: CarouselError } = { error: 'unknown' }
    const fail = async (errorCode: CarouselError, errorDetail: string | null) => {
      await step.do('finished', RETRY, async () => {
        await setTaskLive(taskId, draftRunning({ carouselId, attempt, taskId }), null)
        await endFailed({ carouselId, attempt, taskId }, errorCode, errorDetail)
      })
      return { status: 'failed', errorCode }
    }
    try {
      const loaded = await step.do('load', RETRY, () => carouselForRun(carouselId, attempt))
      if (!loaded) return { status: 'skipped' }
      // The task's turn had the sources processed and checked each is a video. A board can have none.
      const videos = await step.do('find-videos', RETRY, () => sourceVideos(loaded.boardId))
      const unprobed = videos.find((v) => !v.durationMs)
      if (unprobed) return fail('unknown', `the video of source ${unprobed.sourceId} has no probed length`)
      const run: Run = { boardId: loaded.boardId, brandId: loaded.brandId, videos: videos as Video[] }
      const aspect = loaded.aspect

      await step.do('reading', RETRY, () => saveProgress(carouselId, attempt, { aspect, plan: null, slides: [], slideStatus: [] }))

      const turn: Turn = { run, carouselId, attempt, taskId, aspect }
      stage.error = 'script_failed'
      let failure: { code: CarouselError; detail: string | null } | null = null
      for (let n = 1; n <= MAX_TURNS; n++) {
        const taken = await step.do(`turn-${n}`, RETRY, () => outcome(() => takeTurn(turn, n), AiFailure))
        // A model that fails for good keeps the slides it wrote: the save fails the carousel only when there are none.
        if (!taken.ok) {
          console.error('Carousel draft turn failed', { carouselId, attempt, turn: n, detail: taken.detail })
          failure = { code: taken.code === 'context_too_large' ? taken.code : 'script_failed', detail: taken.detail }
        }
        if (!taken.ok || taken.value.done) break
      }

      stage.error = 'unknown'
      const saved = await step.do('save', RETRY, () => saveDraft(turn, failure))
      return saved ? { status: 'draft' } : { status: 'failed', errorCode: failure?.code ?? 'script_failed' }
    } catch (error) {
      return fail(stage.error, error instanceof AiFailure ? error.detail : String(error).slice(0, 500))
    }
  }
}
