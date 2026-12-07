// An edit task's run on the CAROUSEL Workflow (docs/design/carousel-boards.md, "Board tools"): Glendy changes one
// drafted carousel as the task's brief asks, as a tool loop, one model turn per step, like the draft loop
// (./carousel-workflow.ts). The task's messages are the loop's memory: the brief, the carousel as it was when the run
// began, then each answer and its results. Each apply_ops call is one revision by the creator, made by the agent, so the
// creator's Undo steps back through it like their own edits. The carousel stays a draft the creator can edit meanwhile.
import type { WorkflowStep } from 'cloudflare:workers'
import { and, eq, notExists } from 'drizzle-orm'
import type { CarouselError } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { brand, carousel, glendyTask, glendyTaskMessage } from '#/server/db/schema'
import { outcome, RETRY } from '#/server/workflows'
import { AiFailure, askDraftModel } from './ai'
import { draftInput } from './analysis'
import { applyAgentOps, ownedDraft } from './carousels'
import { forModel, note, taskMessages, toolCalls, type StoredMessage, type StoredModelMessage } from './chat'
import { sourceParts } from './draft-agent'
import { checkEditCall, docText, editRequest, MAX_EDIT_TURNS } from './edit-agent'
import { sourceVideos } from './photos'
import { appendTaskMessage, derivedId, endEditTask, nextTaskSeq, setTaskLive, type TaskParams } from './tasks'

type Edit = { taskId: string; attempt: number; carouselId: string }

/** Matches while this attempt of the edit task runs, and nothing once it is stale, finished or cancelled. */
const editRunning = ({ taskId, attempt }: Edit) =>
  db
    .select({ id: glendyTask.id })
    .from(glendyTask)
    .where(and(eq(glendyTask.id, taskId), eq(glendyTask.attempt, attempt), eq(glendyTask.status, 'running')))

/** The carousel's owner, who the edit's revisions are by, and its board, while this attempt runs on a carousel that still exists. */
async function editForRun(edit: Edit) {
  const row = await db
    .select({ userId: brand.ownerUserId, boardId: carousel.boardId })
    .from(glendyTask)
    .innerJoin(carousel, eq(carousel.id, glendyTask.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(glendyTask.id, edit.taskId), eq(glendyTask.carouselId, edit.carouselId), eq(glendyTask.attempt, edit.attempt), eq(glendyTask.status, 'running')))
    .get()
  return row ?? null
}

/**
 * Shows the model the carousel as it is when this attempt begins, as the message after the brief, once: a rerun finds
 * it saved. False when the carousel is no longer a draft.
 */
async function showCarousel(edit: Edit, owner: { userId: string }) {
  const history = await taskMessages(edit.taskId)
  if (history.length > 1) return true
  const draft = await ownedDraft(owner, edit.carouselId)
  if (!draft.ok) return false
  // One batch, so a stale attempt keeps nothing.
  const id = await derivedId('edit-carousel', edit.taskId, String(edit.attempt))
  await db.batch([
    db.insert(glendyTaskMessage).values({ id, taskId: edit.taskId, seq: 1, role: 'user', content: [note(docText(draft.row.doc))] }).onConflictDoNothing(),
    db.delete(glendyTaskMessage).where(and(eq(glendyTaskMessage.id, id), notExists(editRunning(edit)))),
  ])
  return true
}

/**
 * One turn: asks the model unless this turn's answer is already saved, saves each apply_ops call as one revision, and
 * appends the results. Safe to rerun: the answer is reused, and each call's batch id derives from the task, its attempt
 * and the call, so a revision lands once. `done` when the loop should stop.
 */
async function takeEditTurn(edit: Edit, boardId: string, turn: number): Promise<{ done: boolean }> {
  const running = editRunning(edit)
  // A stale attempt neither asks the model nor saves: a rerun of its step would find the next attempt's messages.
  if (!(await running.get())) return { done: true }
  const history: StoredMessage[] = forModel(await taskMessages(edit.taskId))
  if (history.length === 0) return { done: true }
  let answer = history.at(-1)!
  if (answer.role !== 'assistant') {
    // The task's run is its chat's only writer.
    const seq = await nextTaskSeq(edit.taskId)
    await setTaskLive(edit.taskId, running, { seq, thinking: true, parts: [], status: {} })
    // The board's sources, so a change that needs new words takes them from there.
    const sources = sourceParts(await draftInput(await sourceVideos(boardId)))
    const reply = await askDraftModel(editRequest(edit.taskId, sources, history))
    console.log('Carousel edit turn', { taskId: edit.taskId, attempt: edit.attempt, turn, finish: reply.finishReason, usage: reply.usage })
    if (reply.finishReason === 'content_filter' || reply.finishReason === 'length') throw new AiFailure('script_failed', `the model stopped: ${reply.finishReason}`)
    answer = { seq, role: 'assistant', content: reply.messages }
    if (!(await appendTaskMessage(edit.taskId, running, answer))) return { done: true }
  }
  const calls = toolCalls(answer)
  if (calls.length === 0 || !(await running.get())) return { done: true }
  let done = false
  const results: StoredModelMessage[] = []
  for (const call of calls) {
    const result = (text: string, failed = false) =>
      results.push({ role: 'tool', toolCallId: call.id, content: [{ type: 'text', content: text }], ...(failed && { error: text }) })
    const checked = checkEditCall(call)
    if (checked.kind === 'error') result(checked.text, true)
    else if (checked.kind === 'finish') {
      done = true
      result('Done.')
    } else {
      const batchId = await derivedId('edit-ops', edit.taskId, String(edit.attempt), call.id)
      const applied = await applyAgentOps({ carouselId: edit.carouselId, taskId: edit.taskId, batchId, ops: checked.ops })
      if (applied.ok) result(`Saved as one change. ${docText(applied.doc)}`)
      else if (applied.error === 'invalid_op') result(`Op ${applied.index} doesn't apply: ${applied.reason}. Nothing of this call was saved.`, true)
      else {
        done = true
        result('The carousel is no longer a draft, so it can\'t be edited.', true)
      }
    }
  }
  const left = MAX_EDIT_TURNS - turn
  const wrapUp = !done && left <= 2 ? [note(`${left} turns left. Finish the change and call finish.`)] : []
  const appended = await appendTaskMessage(edit.taskId, running, { seq: answer.seq + 1, role: 'user', content: [...results, ...wrapUp] })
  return { done: done || !appended }
}

/** Runs attempt `attempt` of an edit task, and ends the task done, or failed when the model or a step fails for good. */
export async function runEdit(params: TaskParams, step: WorkflowStep) {
  const edit: Edit = { taskId: params.taskId, attempt: params.attempt, carouselId: params.carouselId }
  const fail = async (errorCode: CarouselError, errorDetail: string | null) => {
    await step.do('finished', RETRY, async () => {
      await endEditTask(edit.taskId, edit.attempt, { errorCode, errorDetail })
    })
    return { status: 'failed', errorCode }
  }
  try {
    const owner = await step.do('load', RETRY, () => editForRun(edit))
    if (!owner) return { status: 'skipped' }
    if (!(await step.do('carousel', RETRY, () => showCarousel(edit, owner)))) return fail('unknown', 'the carousel is not a draft')
    for (let n = 1; n <= MAX_EDIT_TURNS; n++) {
      const taken = await step.do(`turn-${n}`, RETRY, () => outcome(() => takeEditTurn(edit, owner.boardId, n), AiFailure))
      if (!taken.ok) {
        console.error('Carousel edit turn failed', { taskId: edit.taskId, attempt: edit.attempt, turn: n, detail: taken.detail })
        return fail(taken.code === 'context_too_large' ? taken.code : 'script_failed', taken.detail)
      }
      if (taken.value.done) break
    }
    await step.do('done', RETRY, async () => {
      await endEditTask(edit.taskId, edit.attempt, null)
    })
    return { status: 'done' }
  } catch (error) {
    return fail('unknown', String(error).slice(0, 500))
  }
}
