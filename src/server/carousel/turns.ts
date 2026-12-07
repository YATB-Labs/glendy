// Glendy's turns (docs/design/carousel-boards.md, "One chat, one turn per message"): each creator message starts a turn
// that the TURN Workflow runs. It has the board's sources processed first, a step the server writes in the chat, then
// Glendy answers: each create_carousel call starts a task that drafts a carousel, each edit_carousel call one that
// edits a carousel the creator tagged, and each vary_slide call one that adds versions of a slide (./tasks.ts). The turn runs at most MAX_RUNNING_TASKS tasks at once and ends once
// they all have. A board runs one turn at a time.
import { and, asc, desc, eq, exists, gt, inArray, isNotNull, isNull, ne, not, notExists, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { carouselRequest, MAX_BOARD_SOURCES, MAX_REQUEST_CHARS, PROCESS_SOURCE, type BlockReason, type CreateTaskInput, type EditTaskInput, type VaryTaskInput, type SourceError, type TaskView, type TurnError, type TurnView } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { ACTIVE_TASK_STATUSES, ACTIVE_TURN_STATUSES, board, boardSource, carousel, chatMessage, glendyTask, glendyTaskMessage, glendyTurn, post, socialAccount } from '#/server/db/schema'
import { taskBrief } from './board-agent'
import { getBoard, ownedBoard, refusedPosts, type BoardView } from './boards'
import { isActiveTurn, messageViews, newTurnWrites, nextSeqSql, serverMessage, setTurnLive, startTurnWorkflow, taskStateKey, type StoredModelMessage } from './chat'
import { boardTags, MessageRefs, resolveRefs, tagLabels } from './refs'
import { derivedId, MAX_RUNNING_TASKS, retryTask, startTaskWorkflow, TASK_VIEW, type TaskParams } from './tasks'

type Actor = { userId: string }

const TURN_VIEW = {
  id: glendyTurn.id,
  status: glendyTurn.status,
  attempt: glendyTurn.attempt,
  errorCode: glendyTurn.errorCode,
  createdAt: glendyTurn.createdAt,
  finishedAt: glendyTurn.finishedAt,
}

const turnOn = (boardId: string, where: ReturnType<typeof eq>) =>
  db
    .select(TURN_VIEW)
    .from(glendyTurn)
    .where(and(eq(glendyTurn.boardId, boardId), where))
    .get()

const activeTurn = (boardId: string) => turnOn(boardId, inArray(glendyTurn.status, ACTIVE_TURN_STATUSES))

export const getBoardChatInput = z.object({ boardId: z.string().min(1) })

/**
 * The board's chat as a client shows it: every message in order, text and each tool call as a step, ending with the
 * live reply of the turn under way; the board's turns, newest first, with where each is; and the tasks they started,
 * oldest first, each with the carousel it works on. A create_carousel step shows its task's status and carousel.
 */
export async function getBoardChat(
  actor: Actor,
  input: z.infer<typeof getBoardChatInput>,
): Promise<{ ok: true; messages: ReturnType<typeof messageViews>; turns: TurnView[]; tasks: TaskView[] } | { ok: false; error: 'not_found' }> {
  const found = await getBoard(actor, input)
  if (!found.ok) return found
  const { id: boardId, sources } = found.board
  const [rows, turns, tasks] = await Promise.all([
    db
      .select({ seq: chatMessage.seq, role: chatMessage.role, content: chatMessage.content, createdAt: chatMessage.createdAt, turnId: chatMessage.turnId, refs: chatMessage.refs })
      .from(chatMessage)
      .where(eq(chatMessage.boardId, boardId))
      .orderBy(asc(chatMessage.seq)),
    db
      .select({ ...TURN_VIEW, live: glendyTurn.live })
      .from(glendyTurn)
      .where(eq(glendyTurn.boardId, boardId))
      .orderBy(desc(glendyTurn.createdAt), desc(glendyTurn.id)),
    db
      .select({ ...TASK_VIEW, key: glendyTask.key, title: carousel.title })
      .from(glendyTask)
      .leftJoin(carousel, eq(carousel.id, glendyTask.carouselId))
      .where(eq(glendyTask.boardId, boardId))
      .orderBy(asc(glendyTask.createdAt), taskOrder),
  ])
  const active = turns.filter((t) => isActiveTurn(t.status))
  const live = active.find((t) => t.live)?.live ?? null
  const states = new Map(tasks.map((t) => [taskStateKey(t.turnId, t.key), t]))
  // Each tag as what it names now, so a renamed carousel's chip follows it.
  const tags = rows.some((r) => r.refs) ? await boardTags(boardId) : null
  const tagged = rows.map(({ refs, ...r }) => ({ ...r, ...(refs && tags && { tags: tagLabels(refs, tags) }) }))
  return {
    ok: true,
    messages: messageViews(tagged, live, sources, new Set(active.map((t) => t.id)), states),
    turns: turns.map(({ live: _live, ...turn }) => turn),
    tasks: tasks.map(({ key: _key, title: _title, ...task }) => task),
  }
}

export const sendMessageInput = z.object({
  boardId: z.string().min(1),
  /** The client's id for the message: a repeated send saves it once and starts one turn. */
  messageId: z.uuid(),
  /**
   * What the creator asks Glendy for, such as "Turn this video into an Instagram carousel in my style, Cozy.". Glendy
   * finds a style it names with its tools. Absent is the default request for the board's sources.
   */
  text: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional(),
  /**
   * The carousels and slides the creator tagged, by id, or `all` for every drafted carousel on the board. Glendy edits
   * the tagged carousels. An id that isn't on the board is `not_found`.
   */
  refs: MessageRefs.optional(),
})

type TurnResult = { ok: true; turn: TurnView } | { ok: false; error: 'not_found' | 'busy' }

/**
 * Saves the creator's message to the board's chat and starts Glendy's turn on it; poll getBoardChat for the turn, the
 * tasks it starts and their carousels. `busy` while another turn on the board is under way.
 * Idempotent by `messageId`: a repeated send returns the turn the first one started, and starts it again if a crash
 * stopped it before it started.
 */
export async function sendMessage(actor: Actor, input: z.infer<typeof sendMessageInput>): Promise<TurnResult> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const refs = input.refs ? resolveRefs(await boardTags(owned.id), input.refs) : undefined
  if (refs === null) {
    // A repeated send finds its turn even when a carousel it tagged was deleted since.
    const sent = await turnOn(owned.id, eq(glendyTurn.triggerMessageId, input.messageId))
    return sent ? { ok: true, turn: sent } : { ok: false, error: 'not_found' }
  }
  const text = input.text ?? carouselRequest([], await sourceCount(owned.id))
  const { writes } = newTurnWrites({ boardId: owned.id, messageId: input.messageId, text, refs })
  try {
    await db.batch(writes)
  } catch (error) {
    // The message's id fails a repeated send, which finds its turn below; the board's one active turn fails a new one.
    const sent = await db.select({ id: chatMessage.id }).from(chatMessage).where(eq(chatMessage.id, input.messageId)).get()
    if (!sent) {
      if (await activeTurn(owned.id)) return { ok: false, error: 'busy' }
      throw error
    }
  }
  // The board check also keeps a message id of another board's from reaching its turn.
  const turn = await turnOn(owned.id, eq(glendyTurn.triggerMessageId, input.messageId))
  if (!turn) return { ok: false, error: 'not_found' }
  if (isActiveTurn(turn.status)) await startTurnWorkflow({ turnId: turn.id, attempt: turn.attempt })
  return { ok: true, turn }
}

export const retryTurnInput = z.object({ boardId: z.string().min(1), turnId: z.string().min(1) })

/**
 * Runs a failed turn again under a new attempt: its messages after the creator's go, its sources are processed again
 * if they failed, and Glendy answers again. `busy` while another turn on the board is under way. A turn already under
 * way or done is returned as it is. A turn fails only before it starts a task, so running it again never doubles one.
 */
export async function retryTurn(actor: Actor, input: z.infer<typeof retryTurnInput>): Promise<TurnResult> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const turn = await db
    .select({ ...TURN_VIEW, triggerMessageId: glendyTurn.triggerMessageId })
    .from(glendyTurn)
    .where(and(eq(glendyTurn.id, input.turnId), eq(glendyTurn.boardId, owned.id)))
    .get()
  if (!turn) return { ok: false, error: 'not_found' }
  if (turn.status === 'failed') {
    // Each write matches only while this attempt of the turn is still failed with no task, so of two concurrent
    // retries one does the work.
    const failed = db
      .select({ id: glendyTurn.id })
      .from(glendyTurn)
      .where(and(eq(glendyTurn.id, turn.id), eq(glendyTurn.attempt, turn.attempt), eq(glendyTurn.status, 'failed'), notExists(tasksOf(turn.id))))
    try {
      await db.batch([
        db.delete(chatMessage).where(and(eq(chatMessage.turnId, turn.id), ne(chatMessage.id, turn.triggerMessageId), exists(failed))),
        db
          .update(glendyTurn)
          .set({ status: 'queued', attempt: sql`${glendyTurn.attempt} + 1`, errorCode: null, errorDetail: null, live: null, finishedAt: null })
          .where(and(eq(glendyTurn.id, turn.id), exists(failed))),
      ])
    } catch (error) {
      if (await activeTurn(owned.id)) return { ok: false, error: 'busy' }
      throw error
    }
  }
  const now = await turnOn(owned.id, eq(glendyTurn.id, turn.id))
  if (!now) return { ok: false, error: 'not_found' }
  // Also starts an instance a crashed earlier call saved but never started; a running one is found, not doubled.
  if (isActiveTurn(now.status)) await startTurnWorkflow({ turnId: now.id, attempt: now.attempt })
  return { ok: true, turn: now }
}

const sourceCount = async (boardId: string) =>
  (await db.select({ n: sql<number>`count(*)` }).from(boardSource).where(eq(boardSource.boardId, boardId)).get())?.n ?? 0

/** Matches while no turn or task is under way on the board: one under way may be processing or reading its sources. */
const idle = (boardId: string): SQL =>
  and(
    notExists(db.select({ id: glendyTurn.id }).from(glendyTurn).where(and(eq(glendyTurn.boardId, boardId), inArray(glendyTurn.status, ACTIVE_TURN_STATUSES)))),
    notExists(db.select({ id: glendyTask.id }).from(glendyTask).where(and(eq(glendyTask.boardId, boardId), inArray(glendyTask.status, ACTIVE_TASK_STATUSES)))),
  )!

export const addSourcesInput = z.object({
  boardId: z.string().min(1),
  /** The posts to add, in the order the creator picked them. A repeat, or a post already on the board, counts once. */
  postIds: z.array(z.string().min(1)).min(1).max(MAX_BOARD_SOURCES),
})

/**
 * Adds posts to the board as sources, after the ones it has (docs/design/carousel-boards.md, "Sources"). It only saves
 * them: the next message's turn processes them, and Glendy reads them from then on. Every post must be one the brand
 * sees and a video Glendy can read, the board takes MAX_BOARD_SOURCES at most, and nothing is added while a turn or task
 * is under way (`busy`), or nothing is added at all. Idempotent: a post already on the board is not added again, so a
 * retried add returns the board as the first left it.
 */
export async function addSources(
  actor: Actor,
  input: z.infer<typeof addSourcesInput>,
): Promise<{ ok: true; board: BoardView } | { ok: false; error: 'not_found' | 'busy' | 'too_many_sources' | BlockReason }> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const postIds = [...new Set(input.postIds)]
  const refused = await refusedPosts(owned.brandId, postIds)
  if (refused) return { ok: false, error: refused }
  const onBoard = async () => new Set((await db.select({ postId: boardSource.postId }).from(boardSource).where(eq(boardSource.boardId, owned.id))).map((r) => r.postId))
  const before = await onBoard()
  const added = postIds.filter((id) => !before.has(id))
  if (added.length) {
    // A millisecond apart, so they keep the creator's order, after the board's.
    const at = Date.now()
    const rows = added.map((postId, i) => ({ id: crypto.randomUUID(), boardId: owned.id, kind: 'post' as const, postId, addedByUserId: actor.userId, createdAt: new Date(at + i) }))
    const full = sql`(SELECT count(*) FROM ${boardSource} WHERE ${boardSource.boardId} = ${owned.id}) > ${MAX_BOARD_SOURCES}`
    // One batch, so a run that started meanwhile or an add that filled the board takes them all out again. A post
    // another add put on the board meanwhile is ignored.
    const [first, ...rest] = rows.map((row) => db.insert(boardSource).values(row).onConflictDoNothing())
    await db.batch([first, ...rest, db.delete(boardSource).where(and(inArray(boardSource.id, rows.map((r) => r.id)), or(not(idle(owned.id)), full)))])
    const after = await onBoard()
    if (!postIds.every((id) => after.has(id))) {
      const stillIdle = await db.select({ id: board.id }).from(board).where(and(eq(board.id, owned.id), idle(owned.id))).get()
      return { ok: false, error: stillIdle ? 'too_many_sources' : 'busy' }
    }
  }
  const read = await getBoard(actor, { boardId: owned.id })
  return read.ok ? read : { ok: false, error: 'not_found' }
}

export const removeSourceInput = z.object({
  boardId: z.string().min(1),
  sourceId: z.string().min(1),
  /** What to run again once the source is gone: the turn or the task it failed. Absent removes it alone. */
  retry: z.union([z.object({ turnId: z.string().min(1) }), z.object({ taskId: z.string().min(1) })]).optional(),
})

/**
 * Remove and continue (docs/design/carousel-boards.md, "Sources"): takes a source off the board, such as one that
 * failed or one too many for the model to read at once, and runs `retry` again without it. The post and its files stay
 * on the hub; frames cut from it stay on the board's slides. `busy` while a turn is under way and the source is still
 * on the board. Idempotent: a source already gone is not an error, and a repeated call finds the retry under way.
 */
export async function removeSource(
  actor: Actor,
  input: z.infer<typeof removeSourceInput>,
): Promise<{ ok: true; turn?: TurnView; task?: TaskView } | { ok: false; error: 'not_found' | 'busy' }> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const { retry } = input
  // The run to continue must be this board's, before anything is removed.
  if (retry) {
    const found =
      'turnId' in retry
        ? await db.select({ id: glendyTurn.id }).from(glendyTurn).where(and(eq(glendyTurn.id, retry.turnId), eq(glendyTurn.boardId, owned.id))).get()
        : await db
            .select({ id: glendyTask.id })
            .from(glendyTask)
            .where(and(eq(glendyTask.id, retry.taskId), eq(glendyTask.boardId, owned.id), isNotNull(glendyTask.carouselId)))
            .get()
    if (!found) return { ok: false, error: 'not_found' }
  }
  const source = and(eq(boardSource.id, input.sourceId), eq(boardSource.boardId, owned.id))
  // One statement, so two removes can't both pass the check.
  const removed = await db.delete(boardSource).where(and(source, idle(owned.id))).returning({ id: boardSource.id })
  if (!removed.length && (await db.select({ id: boardSource.id }).from(boardSource).where(source).get())) return { ok: false, error: 'busy' }
  if (!retry) return { ok: true }
  if ('turnId' in retry) {
    const retried = await retryTurn(actor, { boardId: owned.id, turnId: retry.turnId })
    return retried.ok ? { ok: true, turn: retried.turn } : retried
  }
  const retried = await retryTask(actor, { boardId: owned.id, taskId: retry.taskId })
  return retried.ok ? { ok: true, task: retried.task } : retried
}

// Row reads and writes for the TURN Workflow.

/** Matches the turn while its attempt `attempt` is under way, and nothing once that attempt is stale or finished. */
const turnRunning = (turnId: string, attempt: number) => and(eq(glendyTurn.id, turnId), eq(glendyTurn.attempt, attempt), inArray(glendyTurn.status, ACTIVE_TURN_STATUSES))
export const turnRunningRow = (turnId: string, attempt: number) => db.select({ id: glendyTurn.id }).from(glendyTurn).where(turnRunning(turnId, attempt))
/** A turn's tasks in the order Glendy called for them: saved in one batch, they share a created_at, and rowid keeps the order. */
const taskOrder = sql`${glendyTask}.rowid`
const tasksOf = (turnId: string) => db.select({ id: glendyTask.id }).from(glendyTask).where(eq(glendyTask.turnId, turnId))

/** A source the turn has processed: its post, and the account's handle for the chat's step. */
export type TurnSource = { id: string; postId: string; account: string | null }

/**
 * The turn as the TURN Workflow needs it, with its board's brand and maker, who own the carousels its tasks make, and
 * the board's sources oldest first; null when this attempt is stale or finished.
 */
export async function turnForRun(turnId: string, attempt: number) {
  const turn = await db
    .select({ boardId: glendyTurn.boardId, brandId: board.brandId, userId: board.createdByUserId })
    .from(glendyTurn)
    .innerJoin(board, eq(board.id, glendyTurn.boardId))
    .where(turnRunning(turnId, attempt))
    .get()
  if (!turn) return null
  const rows = await db
    .select({ id: boardSource.id, postId: boardSource.postId, handle: socialAccount.handle })
    .from(boardSource)
    .innerJoin(post, eq(post.id, boardSource.postId))
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(eq(boardSource.boardId, turn.boardId))
    .orderBy(asc(boardSource.createdAt), asc(boardSource.id))
  const sources: TurnSource[] = rows.flatMap((r) => (r.postId ? [{ id: r.id, postId: r.postId, account: r.handle ? `@${r.handle}` : null }] : []))
  return { ...turn, sources }
}

/** The id of the processing step's call for a source: one per source and attempt, so the chat never repeats it. */
export const processCallId = (turnId: string, attempt: number, sourceId: string) => `process-${turnId}-${attempt}-${sourceId}`

/**
 * Saves a message the server writes for this attempt, with an id fixed per attempt so a retried step writes it once,
 * and returns its seq; undefined once this attempt is stale or finished.
 */
async function saveServerMessage(turnId: string, attempt: number, boardId: string, id: string, role: 'user' | 'assistant', content: StoredModelMessage[]) {
  // One batch, so a message of an attempt that went stale meanwhile is never kept.
  await db.batch([
    db.insert(chatMessage).values({ id, boardId, seq: nextSeqSql(boardId), role, content: content.map(serverMessage), turnId }).onConflictDoNothing(),
    db.delete(chatMessage).where(and(eq(chatMessage.id, id), notExists(turnRunningRow(turnId, attempt)))),
  ])
  return (await db.select({ seq: chatMessage.seq }).from(chatMessage).where(eq(chatMessage.id, id)).get())?.seq
}

/** Starts the turn's first step: the turn waits for its sources, and the chat shows one processing call per source, running. */
export async function beginSources(turnId: string, attempt: number, run: { boardId: string; sources: TurnSource[] }) {
  await db.update(glendyTurn).set({ status: 'waiting_for_sources' }).where(turnRunning(turnId, attempt))
  const calls = run.sources.map((s) => ({
    id: processCallId(turnId, attempt, s.id),
    type: 'function' as const,
    function: { name: PROCESS_SOURCE, arguments: JSON.stringify({ sourceId: s.id, account: s.account }) },
  }))
  const seq = await saveServerMessage(turnId, attempt, run.boardId, `${turnId}-${attempt}-sources`, 'assistant', [{ role: 'assistant', content: null, toolCalls: calls }])
  const status = Object.fromEntries(calls.map((c) => [c.id, 'running' as const]))
  if (seq !== undefined) await setTurnLive(turnId, turnRunningRow(turnId, attempt), { seq, thinking: false, parts: [], status })
}

/** How processing a source ended: ready, or why it failed. */
export type SourceOutcome = { sourceId: string; error: { code: SourceError; detail: string | null } | null }

/** Ends the processing step: the chat shows each call done, or failed with its reason. */
export async function endSources(turnId: string, attempt: number, boardId: string, outcomes: SourceOutcome[]) {
  const results: StoredModelMessage[] = outcomes.map(({ sourceId, error }) => ({
    role: 'tool',
    toolCallId: processCallId(turnId, attempt, sourceId),
    content: [{ type: 'text', content: error ? `Failed: ${error.code}` : 'Ready.' }],
    ...(error && { error: error.code, metadata: { errorCode: error.code } }),
  }))
  await saveServerMessage(turnId, attempt, boardId, `${turnId}-${attempt}-sources-done`, 'user', results)
  await setTurnLive(turnId, turnRunningRow(turnId, attempt), null)
}

/** A task of the turn whose draft hasn't begun: no live reply, and nothing after its brief. */
const unbegun = () =>
  and(
    isNull(glendyTask.live),
    notExists(db.select({ id: glendyTaskMessage.id }).from(glendyTaskMessage).where(and(eq(glendyTaskMessage.taskId, glendyTask.id), gt(glendyTaskMessage.seq, 0)))),
  )

/**
 * Fails the turn's tasks that never got to draft, and their carousels, as this attempt of the turn ends: the queued
 * ones, and the ones it claimed whose drafts never began. Each stays retryable on its own.
 */
function failUnstarted(turnId: string, attempt: number, errorCode: TurnError, errorDetail: string | null, finishedAt: Date) {
  const unstarted = db
    .select({ id: glendyTask.carouselId })
    .from(glendyTask)
    .where(and(eq(glendyTask.turnId, turnId), or(eq(glendyTask.status, 'queued'), and(eq(glendyTask.status, 'running'), unbegun()))))
  return [
    db
      .update(carousel)
      .set({ status: 'failed', errorCode: errorCode === 'cancelled' ? 'unknown' : errorCode, errorDetail, progress: null })
      .where(and(inArray(carousel.id, unstarted), eq(carousel.status, 'generating'), exists(turnRunningRow(turnId, attempt)))),
    db
      .update(glendyTask)
      .set({ status: 'failed', errorCode, errorDetail, finishedAt })
      .where(
        and(
          eq(glendyTask.turnId, turnId),
          or(eq(glendyTask.status, 'queued'), and(eq(glendyTask.status, 'running'), unbegun())),
          exists(turnRunningRow(turnId, attempt)),
        ),
      ),
  ] as const
}

/**
 * Ends this attempt of the turn as failed, when it started no task. A turn that started tasks ends done instead, as
 * they keep running, and the ones that never got to draft fail with it. Never touches a newer attempt.
 */
export async function failTurn(turnId: string, attempt: number, errorCode: TurnError, errorDetail: string | null) {
  const finishedAt = new Date()
  await db.batch([
    ...failUnstarted(turnId, attempt, errorCode, errorDetail, finishedAt),
    db
      .update(glendyTurn)
      .set({ status: 'failed', errorCode, errorDetail, live: null, finishedAt })
      .where(and(turnRunning(turnId, attempt), notExists(tasksOf(turnId)))),
    db.update(glendyTurn).set({ status: 'done', live: null, finishedAt }).where(and(turnRunning(turnId, attempt), exists(tasksOf(turnId)))),
  ])
}

/** Glendy starts answering: the turn runs until its tasks have all ended. */
export async function startAnswer(turnId: string, attempt: number) {
  await db.update(glendyTurn).set({ status: 'running' }).where(turnRunning(turnId, attempt))
}

/** A call Glendy made that starts a task: the call's id, and the task's kind and input. A vary task comes with its brief. */
export type NewTask = { key: string } & (
  | { kind: 'create'; input: CreateTaskInput }
  | { kind: 'edit'; input: EditTaskInput }
  | { kind: 'vary'; input: VaryTaskInput; brief: string }
)

/**
 * Saves a queued task per call, with its brief as its chat's first message, while this attempt of the turn runs: a
 * create task with the carousel it drafts, which belongs to the board's brand and maker, and an edit or vary task on
 * the carousel it changes. The ids derive from the turn, its attempt and the call, so a step that runs again writes nothing
 * new.
 */
export async function addTasks(turn: { turnId: string; attempt: number; boardId: string; brandId: string; userId: string }, calls: NewTask[]) {
  if (calls.length === 0) return
  const running = turnRunningRow(turn.turnId, turn.attempt)
  const writes = await Promise.all(
    calls.map(async (call) => {
      const { key } = call
      const ids = [turn.turnId, String(turn.attempt), key]
      const [taskId, newCarouselId] = await Promise.all([derivedId('task', ...ids), derivedId('carousel', ...ids)])
      const carouselId = call.kind === 'create' ? newCarouselId : call.input.carouselId
      const brief = call.kind === 'create' ? taskBrief(call.input) : call.kind === 'vary' ? call.brief : call.input.brief
      const task = [
        db.insert(glendyTask).values({ id: taskId, turnId: turn.turnId, boardId: turn.boardId, kind: call.kind, key, carouselId, input: call.input, status: 'queued' }).onConflictDoNothing(),
        db
          .insert(glendyTaskMessage)
          .values({ id: taskId, taskId, seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: brief }] }] })
          .onConflictDoNothing(),
        // A stale attempt keeps none of it.
        db.delete(glendyTask).where(and(eq(glendyTask.id, taskId), eq(glendyTask.status, 'queued'), notExists(running))),
      ] as const
      if (call.kind !== 'create') return task
      const { aspect } = call.input
      return [
        db
          .insert(carousel)
          .values({ id: carouselId, boardId: turn.boardId, brandId: turn.brandId, createdByUserId: turn.userId, status: 'generating', ...(aspect && { aspect }) })
          .onConflictDoNothing(),
        ...task,
        // A carousel no task drafts goes: one a rerun made again after its delete.
        db
          .delete(carousel)
          .where(and(eq(carousel.id, carouselId), eq(carousel.status, 'generating'), notExists(db.select({ id: glendyTask.id }).from(glendyTask).where(eq(glendyTask.carouselId, carouselId))))),
      ] as const
    }),
  )
  const [first, ...rest] = writes.flat()
  await db.batch([first, ...rest])
}

/**
 * Starts the turn's queued tasks, oldest first, while fewer than MAX_RUNNING_TASKS run, and returns the runs to
 * start: every task under way whose run hasn't begun (no live reply, nothing after its brief), so a rerun of this
 * step still starts the ones it claimed before. Starting a draft twice is a no-op. `settled` once none is queued or
 * running. The TURN Workflow is the only writer of a queued task, so the count holds until the update.
 */
export async function claimTasks(turnId: string, attempt: number): Promise<{ start: TaskParams[]; settled: boolean }> {
  const tasks = await db
    .select({ id: glendyTask.id, status: glendyTask.status })
    .from(glendyTask)
    .where(and(eq(glendyTask.turnId, turnId), inArray(glendyTask.status, ACTIVE_TASK_STATUSES)))
    .orderBy(asc(glendyTask.createdAt), taskOrder)
  // A stale or ended attempt has nothing to wait for.
  if (tasks.length === 0 || !(await turnRunningRow(turnId, attempt).get())) return { start: [], settled: true }
  const running = tasks.filter((t) => t.status === 'running').length
  const next = tasks
    .filter((t) => t.status === 'queued')
    .slice(0, Math.max(0, MAX_RUNNING_TASKS - running))
    .map((t) => t.id)
  if (next.length) {
    await db
      .update(glendyTask)
      .set({ status: 'running' })
      .where(and(inArray(glendyTask.id, next), eq(glendyTask.status, 'queued'), exists(turnRunningRow(turnId, attempt))))
  }
  const rows = await db
    .select({ taskId: glendyTask.id, kind: glendyTask.kind, taskAttempt: glendyTask.attempt, carouselId: carousel.id, attempt: carousel.attempt })
    .from(glendyTask)
    .innerJoin(carousel, eq(carousel.id, glendyTask.carouselId))
    .where(and(eq(glendyTask.turnId, turnId), eq(glendyTask.status, 'running'), unbegun(), exists(turnRunningRow(turnId, attempt))))
    .orderBy(asc(glendyTask.createdAt), taskOrder)
  const start = rows.map(({ taskId, kind, taskAttempt, carouselId, attempt }): TaskParams =>
    kind === 'create' ? { taskId, carouselId, attempt } : { taskId, carouselId, attempt: taskAttempt, kind: 'edit' },
  )
  return { start, settled: false }
}

/** Starts the runs of the tasks claimTasks started. */
export const startTasks = (drafts: TaskParams[]) => Promise.all(drafts.map(startTaskWorkflow))

/**
 * Ends this attempt of the turn as done, once its tasks have ended. A task that never got to draft, when the turn stops
 * waiting, fails with its carousel.
 */
export async function endTurn(turnId: string, attempt: number) {
  const finishedAt = new Date()
  await db.batch([
    ...failUnstarted(turnId, attempt, 'unknown', 'its turn stopped waiting', finishedAt),
    db.update(glendyTurn).set({ status: 'done', live: null, finishedAt }).where(turnRunning(turnId, attempt)),
  ])
}
