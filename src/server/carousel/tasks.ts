// Glendy's tasks (docs/design/carousel-boards.md, "glendy_task"): the workers a turn starts with its tool calls, run in
// parallel. A create task drafts a new carousel with the CAROUSEL Workflow, as its own chat with the model: the brief
// Glendy wrote first, then the draft's turns. An edit task changes a drafted carousel the same way (./edit-workflow.ts),
// each change a revision in the creator's undo stack. The turn starts at most MAX_RUNNING_TASKS at once (./turns.ts)
// and ends once they all have. A failed task can run again by itself under a new attempt.
import { env } from 'cloudflare:workers'
import { and, desc, eq, exists, gt, inArray, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import { isTaskActive, type CarouselError, type TaskView } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { ACTIVE_TASK_STATUSES, carousel, glendyTask, glendyTaskMessage } from '#/server/db/schema'
import { instanceId, startOnce } from '#/server/workflows'
import { ownedBoard } from './boards'
import { messageViews, taskMessages, type LiveReply, type StoredMessage } from './chat'

type Actor = { userId: string }

/** How many of a turn's tasks run at once. The rest wait, queued, and start as others end. */
export const MAX_RUNNING_TASKS = 6

export const TASK_VIEW = {
  id: glendyTask.id,
  turnId: glendyTask.turnId,
  kind: glendyTask.kind,
  carouselId: glendyTask.carouselId,
  status: glendyTask.status,
  attempt: glendyTask.attempt,
  errorCode: glendyTask.errorCode,
  createdAt: glendyTask.createdAt,
  finishedAt: glendyTask.finishedAt,
}

/**
 * A task's run on the CAROUSEL Workflow. A create task's draft is attempt `attempt` of its carousel, which the task's
 * attempt follows. An edit or vary task runs the edit loop (`kind: 'edit'`) as the task's own attempt; the carousel
 * stays a draft.
 */
export type TaskParams = { taskId: string; carouselId: string; attempt: number; kind?: 'edit' }

/**
 * Starts this attempt of the task's run, or finds it running. A draft's instance is named by its carousel and an
 * edit's by its task, so an edit never takes the id of its carousel's draft.
 */
export const startTaskWorkflow = (params: TaskParams) =>
  startOnce(env.CAROUSEL, instanceId(params.kind === 'edit' ? params.taskId : params.carouselId, params.attempt), params)

/** A uuid-shaped id derived from `parts`, the same every time, so a step that runs again writes the same rows. */
export async function derivedId(...parts: string[]) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n'))))
  const hex = [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The seq after the task's last message. A task's run is its chat's only writer. */
export async function nextTaskSeq(taskId: string) {
  const row = await db
    .select({ seq: sql<number | null>`max(${glendyTaskMessage.seq})` })
    .from(glendyTaskMessage)
    .where(eq(glendyTaskMessage.taskId, taskId))
    .get()
  return (row?.seq ?? -1) + 1
}

/**
 * Appends message `seq` to the task and clears its live reply, in one batch that keeps the message only while
 * `running` (a select) matches a row. False when nothing was kept: the attempt is stale or finished, or another write
 * already holds `seq`.
 */
export async function appendTaskMessage(taskId: string, running: Parameters<typeof exists>[0], message: StoredMessage) {
  const id = crypto.randomUUID()
  const [inserted, removed] = await db.batch([
    db.insert(glendyTaskMessage).values({ id, taskId, ...message }).onConflictDoNothing().returning({ id: glendyTaskMessage.id }),
    db.delete(glendyTaskMessage).where(and(eq(glendyTaskMessage.id, id), notExists(running))).returning({ id: glendyTaskMessage.id }),
    db.update(glendyTask).set({ live: null }).where(and(eq(glendyTask.id, taskId), exists(running))),
  ])
  return inserted.length === 1 && removed.length === 0
}

/** Saves the task's live reply, or clears it with null, while `running` (a select) matches a row. */
export async function setTaskLive(taskId: string, running: Parameters<typeof exists>[0], live: LiveReply | null) {
  await db
    .update(glendyTask)
    .set({ live })
    .where(and(eq(glendyTask.id, taskId), exists(running)))
}

/**
 * The write that ends a create task's draft attempt: done once the draft is saved, or failed with the draft's error
 * once the carousel failed. It goes in the batch that saves or fails the carousel, after that write. A stale draft, of
 * an attempt the carousel has moved past, changes nothing.
 */
export function endDraftTask(taskId: string, carouselId: string, attempt: number, outcome: { errorCode: CarouselError; errorDetail: string | null } | null) {
  const current = db
    .select({ id: carousel.id })
    .from(carousel)
    .where(and(eq(carousel.id, carouselId), eq(carousel.attempt, attempt), eq(carousel.status, outcome ? 'failed' : 'draft')))
  return db
    .update(glendyTask)
    .set({ status: outcome ? 'failed' : 'done', errorCode: outcome?.errorCode ?? null, errorDetail: outcome?.errorDetail ?? null, live: null, finishedAt: new Date() })
    .where(and(eq(glendyTask.id, taskId), eq(glendyTask.carouselId, carouselId), eq(glendyTask.status, 'running'), exists(current)))
}

/** The write that ends attempt `attempt` of an edit task: done, or failed with its error. A stale attempt changes nothing. */
export const endEditTask = (taskId: string, attempt: number, outcome: { errorCode: CarouselError; errorDetail: string | null } | null) =>
  db
    .update(glendyTask)
    .set({ status: outcome ? 'failed' : 'done', errorCode: outcome?.errorCode ?? null, errorDetail: outcome?.errorDetail ?? null, live: null, finishedAt: new Date() })
    .where(and(eq(glendyTask.id, taskId), eq(glendyTask.attempt, attempt), eq(glendyTask.status, 'running')))

/** Ends the tasks under way on these carousels as cancelled: their carousels are being deleted. */
export const cancelTasks = (carouselIds: string[]) =>
  db
    .update(glendyTask)
    .set({ status: 'failed', errorCode: 'cancelled', errorDetail: 'its carousel was deleted', live: null, finishedAt: new Date() })
    .where(and(inArray(glendyTask.carouselId, carouselIds), inArray(glendyTask.status, ACTIVE_TASK_STATUSES)))

/** The newest task on a carousel, with its chat as a client shows it: the steps Glendy took on that carousel. */
export async function carouselTask(carouselId: string) {
  const task = await db
    .select({ ...TASK_VIEW, live: glendyTask.live })
    .from(glendyTask)
    .where(eq(glendyTask.carouselId, carouselId))
    // Saved in one ms, the later row is the newer.
    .orderBy(desc(glendyTask.createdAt), desc(sql`${glendyTask}.rowid`))
    .get()
  if (!task) return { task: null, messages: [] }
  const { live, ...view } = task
  // A call the task ended before running shows failed, as in the board's chat.
  const rows = (await taskMessages(task.id)).map((r) => ({ ...r, turnId: task.id }))
  return { task: view satisfies TaskView, messages: messageViews(rows, live, [], new Set(isTaskActive(view) ? [task.id] : [])) }
}

export const retryTaskInput = z.object({ boardId: z.string().min(1), taskId: z.string().min(1) })

/**
 * Runs a failed task again under a new attempt, on its own: its messages after the brief go, and a create task's
 * carousel is drafted again, while an edit task edits its carousel again from how it is now. A task under way or done
 * is returned as it is. A task whose carousel was deleted can't run again.
 */
export async function retryTask(actor: Actor, input: z.infer<typeof retryTaskInput>): Promise<{ ok: true; task: TaskView } | { ok: false; error: 'not_found' }> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const of = and(eq(glendyTask.id, input.taskId), eq(glendyTask.boardId, owned.id))
  const task = await db.select(TASK_VIEW).from(glendyTask).where(of).get()
  if (!task?.carouselId) return { ok: false, error: 'not_found' }
  if (task.kind !== 'create') return retryEdit(task)
  if (task.status === 'failed') {
    // Each write matches only while this attempt of the task is still failed with its carousel, so of two concurrent
    // retries one does the work, and a task whose draft was saved keeps its messages.
    const failed = db
      .select({ id: glendyTask.id })
      .from(glendyTask)
      .innerJoin(carousel, eq(carousel.id, glendyTask.carouselId))
      .where(and(eq(glendyTask.id, task.id), eq(glendyTask.attempt, task.attempt), eq(glendyTask.status, 'failed'), eq(carousel.status, 'failed')))
    // The carousel follows the task: it goes back to generating only once this retry moved the task to its next attempt.
    const retried = db
      .select({ id: glendyTask.id })
      .from(glendyTask)
      .where(and(eq(glendyTask.id, task.id), eq(glendyTask.attempt, task.attempt + 1), eq(glendyTask.status, 'running')))
    await db.batch([
      db.delete(glendyTaskMessage).where(and(eq(glendyTaskMessage.taskId, task.id), gt(glendyTaskMessage.seq, 0), exists(failed))),
      db
        .update(glendyTask)
        .set({ status: 'running', attempt: sql`${glendyTask.attempt} + 1`, errorCode: null, errorDetail: null, live: null, finishedAt: null })
        .where(and(eq(glendyTask.id, task.id), exists(failed))),
      db
        .update(carousel)
        .set({ status: 'generating', attempt: sql`${carousel.attempt} + 1`, errorCode: null, errorDetail: null, progress: null })
        .where(and(eq(carousel.id, task.carouselId), eq(carousel.status, 'failed'), exists(retried))),
    ])
  }
  const now = await db.select(TASK_VIEW).from(glendyTask).where(of).get()
  if (!now?.carouselId) return { ok: false, error: 'not_found' }
  if (now.status === 'running') {
    const draft = await db.select({ attempt: carousel.attempt }).from(carousel).where(and(eq(carousel.id, now.carouselId), eq(carousel.status, 'generating'))).get()
    // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
    if (draft) await startTaskWorkflow({ taskId: now.id, carouselId: now.carouselId, attempt: draft.attempt })
  }
  return { ok: true, task: now }
}

/** retryTask for an edit or vary task: its carousel stays as it is, a draft the creator can edit meanwhile. */
async function retryEdit(task: TaskView): Promise<{ ok: true; task: TaskView } | { ok: false; error: 'not_found' }> {
  if (task.status === 'failed') {
    // Each write matches only while this attempt is still failed on a draft, so of two concurrent retries one does the
    // work, and a carousel deleted meanwhile leaves the task failed.
    const failed = db
      .select({ id: glendyTask.id })
      .from(glendyTask)
      .innerJoin(carousel, eq(carousel.id, glendyTask.carouselId))
      .where(and(eq(glendyTask.id, task.id), eq(glendyTask.attempt, task.attempt), eq(glendyTask.status, 'failed'), eq(carousel.status, 'draft')))
    await db.batch([
      db.delete(glendyTaskMessage).where(and(eq(glendyTaskMessage.taskId, task.id), gt(glendyTaskMessage.seq, 0), exists(failed))),
      db
        .update(glendyTask)
        .set({ status: 'running', attempt: sql`${glendyTask.attempt} + 1`, errorCode: null, errorDetail: null, live: null, finishedAt: null })
        .where(and(eq(glendyTask.id, task.id), exists(failed))),
    ])
  }
  const now = await db.select(TASK_VIEW).from(glendyTask).where(eq(glendyTask.id, task.id)).get()
  if (!now?.carouselId) return { ok: false, error: 'not_found' }
  if (now.status === 'running') await startTaskWorkflow({ taskId: now.id, carouselId: now.carouselId, attempt: now.attempt, kind: 'edit' })
  return { ok: true, task: now }
}
