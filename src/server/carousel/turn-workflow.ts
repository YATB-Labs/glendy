// TurnWorkflow (docs/design/carousel-boards.md, "Glendy on a board"): Glendy's answer to one message. Its first step is
// the server's, not the model's: it has each of the board's sources processed (PostWorkflow downloads, transcribes and
// draws the storyboard, once for every board) and shows each as a call in the chat until it is ready or failed. A
// failed or unsupported source fails the turn; a board with no sources skips the step. Then Glendy answers, reading
// every source, one model turn per step, and each create_carousel,
// edit_carousel and vary_slide call saves a task. The turn starts its tasks' runs, at most MAX_RUNNING_TASKS at a time, and ends
// once they all have ended.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { CREATE_CAROUSEL, EDIT_CAROUSEL, VARY_SLIDE } from '#/lib/carousel'
import { postProgress, processPost, type PostProgress } from '#/server/posts/process'
import { brandStyles } from '#/server/styles/styles'
import { outcome, RETRY } from '#/server/workflows'
import { AiFailure, askDraftModel } from './ai'
import { draftInput } from './analysis'
import { boardRequest, carouselsText, CreateCarousel, EditCarousel, MAX_BOARD_TURNS, MAX_VARY, varyBrief, varyTarget, VarySlide } from './board-agent'
import { listCarousels } from './carousels'
import { appendTurnMessage, chatBefore, forModel, nextSeq, setTurnLive, toolCalls, turnMessages, type StoredMessage, type StoredModelMessage, type TurnParams } from './chat'
import { sourceParts, stylesText } from './draft-agent'
import { sourceVideos } from './photos'
import { boardTags, withTags } from './refs'
import {
  addTasks,
  beginSources,
  claimTasks,
  endSources,
  endTurn,
  failTurn,
  startAnswer,
  startTasks,
  turnForRun,
  turnRunningRow,
  type NewTask,
  type SourceOutcome,
} from './turns'

const POLL_INTERVAL = '10 seconds'
/** Long enough for a 30-minute video's 30 transcription chunks and 113 storyboard sheets. */
const POLLS = 360

const TASK_POLL_INTERVAL = '5 seconds'
/** About three hours of drafts, six at a time. */
const TASK_POLLS = 2000

const settled = (p: PostProgress | null) => p?.status === 'ready' || p?.status === 'failed'

/** How a source's processing ended, from its post: failed with the post's error, not a video, or ready. */
function outcomeOf(sourceId: string, p: PostProgress | null): SourceOutcome {
  if (p?.status === 'failed') return { sourceId, error: { code: p.errorCode ?? 'unknown', detail: p.errorDetail } }
  if (p?.status !== 'ready') return { sourceId, error: { code: 'unknown', detail: `post still ${p?.status ?? 'missing'}` } }
  if (p.mediaType !== 'video') return { sourceId, error: { code: 'not_a_video', detail: `the post is a ${p.mediaType}` } }
  return { sourceId, error: null }
}

type Run = TurnParams & { boardId: string; brandId: string; userId: string }

/**
 * One model turn of Glendy's answer: asks the model unless this turn's answer is already saved, saves a task per
 * create_carousel, edit_carousel and vary_slide call, and appends the calls' results. Glendy reads each creator message with what
 * it tags. Safe to rerun: the answer is reused and the tasks' ids are derived from the calls. `done` once Glendy answers
 * without a call.
 */
async function takeBoardTurn(run: Run, n: number): Promise<{ done: boolean }> {
  const running = turnRunningRow(run.turnId, run.attempt)
  const own = forModel(await turnMessages(run.turnId))
  if (own.length === 0) return { done: true }
  let answer: StoredMessage = own.at(-1)!
  const listing = () => listCarousels({ userId: run.userId }, { boardId: run.boardId, limit: 100 }).then((l) => (l.ok ? l.carousels : []))
  if (answer.role !== 'assistant') {
    // The turn is the board chat's only writer while it runs.
    const seq = await nextSeq(run.boardId)
    await setTurnLive(run.turnId, running, { seq, thinking: true, parts: [], status: {} })
    const [earlier, styles, carousels, tags, sources] = await Promise.all([
      chatBefore(run.boardId, own[0].seq),
      brandStyles(run.brandId),
      listing(),
      boardTags(run.boardId),
      sourceVideos(run.boardId).then(draftInput),
    ])
    const context = [stylesText(styles), carouselsText(carousels)]
    const reply = await askDraftModel(boardRequest(run.turnId, sourceParts(sources), context, withTags([...earlier, ...own], tags)))
    console.log('Board turn', { turnId: run.turnId, attempt: run.attempt, turn: n, finish: reply.finishReason, usage: reply.usage })
    if (reply.finishReason === 'content_filter' || reply.finishReason === 'length') throw new AiFailure('script_failed', `the model stopped: ${reply.finishReason}`)
    answer = { seq, role: 'assistant', content: reply.messages }
    if (!(await appendTurnMessage(run, running, answer))) return { done: true }
  }
  const calls = toolCalls(answer)
  if (calls.length === 0) return { done: true }
  // Only a drafted carousel on this board can be edited.
  const drafted = calls.some((c) => c.name === EDIT_CAROUSEL) ? new Set((await listing()).flatMap((c) => (c.status === 'draft' ? [c.id] : []))) : new Set()
  // A slide is varied on the board as it is now.
  const tags = calls.some((c) => c.name === VARY_SLIDE) ? await boardTags(run.boardId) : null
  const tasks: NewTask[] = []
  const reserved = new Map<string, number>()
  const results: StoredModelMessage[] = calls.map((call) => {
    const failed = (text: string): StoredModelMessage => ({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }], error: text })
    if (call.name === CREATE_CAROUSEL) {
      const input = CreateCarousel.safeParse(call.input)
      if (!input.success || !input.data.brief) return failed('The input needs a brief, a style title or null, and an aspect or null.')
      tasks.push({ key: call.id, kind: 'create', input: input.data })
      return { role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: 'Started. The carousel shows on the board once its designer starts.' }] }
    }
    if (call.name === EDIT_CAROUSEL) {
      const input = EditCarousel.safeParse(call.input)
      if (!input.success || !input.data.brief) return failed('The input needs a carousel id and a brief.')
      if (!drafted.has(input.data.carouselId)) return failed(`There is no drafted carousel with the id ${input.data.carouselId} on this board.`)
      tasks.push({ key: call.id, kind: 'edit', input: input.data })
      return { role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: 'Started. The carousel changes on the board as its editor works.' }] }
    }
    if (call.name === VARY_SLIDE && tags) {
      const input = VarySlide.safeParse(call.input)
      if (!input.success || !input.data.brief) return failed(`The input needs a carousel id, a slide id, a count from 1 to ${MAX_VARY}, and a brief.`)
      const target = varyTarget(tags, input.data, reserved)
      if (!target.ok) return failed(target.text)
      reserved.set(target.input.slideId, (reserved.get(target.input.slideId) ?? 0) + target.input.count)
      tasks.push({ key: call.id, kind: 'vary', input: target.input, brief: varyBrief(target) })
      // The step names the slide by its number when Glendy called.
      const started = `Started. The versions show under slide ${target.number} on the board as its designer adds them.`
      return { role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: started }], metadata: { slide: target.number } }
    }
    return failed(`There is no tool ${call.name}.`)
  })
  await addTasks(run, tasks)
  const appended = await appendTurnMessage(run, running, { seq: answer.seq + 1, role: 'user', content: results })
  return { done: !appended || n >= MAX_BOARD_TURNS }
}

export class TurnWorkflow extends WorkflowEntrypoint<Env, TurnParams> {
  async run(event: WorkflowEvent<TurnParams>, step: WorkflowStep) {
    const { turnId, attempt } = event.payload
    try {
      const loaded = await step.do('load', RETRY, () => turnForRun(turnId, attempt))
      if (!loaded) return { status: 'skipped' }
      // A board started from scratch has nothing to process: Glendy works from the creator's words.
      if (loaded.sources.length) {
        // Processing a post starts once, whichever board asks first, so another board's wait joins it.
        await step.do('sources', RETRY, async () => {
          await beginSources(turnId, attempt, loaded)
          for (const s of loaded.sources) await processPost(s.postId)
        })
        const progress = () => Promise.all(loaded.sources.map((s) => postProgress(s.postId)))
        let posts = await step.do('sources:0', progress)
        for (let n = 1; n <= POLLS && !posts.every(settled); n++) {
          await step.sleep(`sources:${n}:wait`, POLL_INTERVAL)
          posts = await step.do(`sources:${n}`, progress)
        }
        const outcomes = loaded.sources.map((s, i) => outcomeOf(s.id, posts[i]))
        await step.do('sources:done', RETRY, () => endSources(turnId, attempt, loaded.boardId, outcomes))
        const failed = outcomes.find((o) => o.error)?.error
        if (failed) {
          await step.do('failed:source', RETRY, () => failTurn(turnId, attempt, failed.code, failed.detail))
          return { status: 'failed', errorCode: failed.code }
        }
      }

      // Glendy answers, starting the tasks as it saves them, so the first carousels draft while it writes the rest.
      await step.do('answer', RETRY, () => startAnswer(turnId, attempt))
      const run: Run = { turnId, attempt, boardId: loaded.boardId, brandId: loaded.brandId, userId: loaded.userId }
      const advance = async (name: string) => {
        const claimed = await step.do(name, RETRY, () => claimTasks(turnId, attempt))
        // A draft that didn't start is started again by the next poll; once the turn stops waiting, it fails.
        if (claimed.start.length)
          await step.do(`${name}:start`, RETRY, () => startTasks(claimed.start)).catch((error: unknown) => console.error('Task start failed', { turnId, attempt, error: String(error) }))
        return claimed.settled
      }
      for (let n = 1; n <= MAX_BOARD_TURNS; n++) {
        const taken = await step.do(`answer:${n}`, RETRY, () => outcome(() => takeBoardTurn(run, n), AiFailure))
        if (!taken.ok) {
          console.error('Board turn failed', { turnId, attempt, turn: n, detail: taken.detail })
          // The tasks Glendy started still run, and the turn waits for them; with none under way, it ends here.
          if (await advance(`answer:${n}:tasks`)) {
            const errorCode = taken.code === 'context_too_large' ? taken.code : 'script_failed'
            await step.do('failed:answer', RETRY, () => failTurn(turnId, attempt, errorCode, taken.detail))
            return { status: 'failed', errorCode }
          }
          // Glendy stopped answering; the board stops showing it thinking.
          await step.do(`answer:${n}:stopped`, RETRY, () => setTurnLive(turnId, turnRunningRow(turnId, attempt), null))
          break
        }
        await advance(`answer:${n}:tasks`)
        if (taken.value.done) break
      }

      for (let n = 0; n <= TASK_POLLS; n++) {
        if (n) await step.sleep(`tasks:${n}:wait`, TASK_POLL_INTERVAL)
        if (await advance(`tasks:${n}`)) break
      }
      await step.do('done', RETRY, () => endTurn(turnId, attempt))
      return { status: 'done' }
    } catch (error) {
      await step.do('failed:error', RETRY, () => failTurn(turnId, attempt, 'unknown', String(error).slice(0, 500)))
      return { status: 'failed', errorCode: 'unknown' }
    }
  }
}
