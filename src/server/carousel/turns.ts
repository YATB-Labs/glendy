// Glendy's turns (docs/design/carousel-boards.md, "One chat, one turn per message"): each creator message starts a turn
// that the TURN Workflow runs. It has the board's sources processed first, a step the server writes in the chat, then
// drafts the turn's carousel with the CAROUSEL Workflow, whose end ends the turn. A board runs one turn at a time.
import { and, asc, desc, eq, exists, inArray, ne, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import { carouselRequest, MAX_REQUEST_CHARS, PROCESS_SOURCE, type CarouselError, type SourceError, type TurnError, type TurnView } from '#/lib/carousel'
import { Aspect } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { ACTIVE_TURN_STATUSES, boardSource, carousel, chatMessage, glendyTurn, post, socialAccount } from '#/server/db/schema'
import { getBoard, ownedBoard } from './boards'
import { startCarouselWorkflow } from './carousels'
import { isActiveTurn, messageViews, newTurnWrites, nextSeqSql, serverMessage, setTurnLive, startTurnWorkflow, type StoredModelMessage } from './chat'

type Actor = { userId: string }

const TURN_VIEW = {
  id: glendyTurn.id,
  status: glendyTurn.status,
  attempt: glendyTurn.attempt,
  carouselId: glendyTurn.carouselId,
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
 * live reply of the turn under way; and the board's turns, newest first, with where each is and the carousel it drafts.
 */
export async function getBoardChat(
  actor: Actor,
  input: z.infer<typeof getBoardChatInput>,
): Promise<{ ok: true; messages: ReturnType<typeof messageViews>; turns: TurnView[] } | { ok: false; error: 'not_found' }> {
  const found = await getBoard(actor, input)
  if (!found.ok) return found
  const { id: boardId, sources } = found.board
  const [rows, turns] = await Promise.all([
    db
      .select({ seq: chatMessage.seq, role: chatMessage.role, content: chatMessage.content, createdAt: chatMessage.createdAt, turnId: chatMessage.turnId })
      .from(chatMessage)
      .where(eq(chatMessage.boardId, boardId))
      .orderBy(asc(chatMessage.seq)),
    db
      .select({ ...TURN_VIEW, live: glendyTurn.live })
      .from(glendyTurn)
      .where(eq(glendyTurn.boardId, boardId))
      .orderBy(desc(glendyTurn.createdAt), desc(glendyTurn.id)),
  ])
  const active = turns.filter((t) => isActiveTurn(t.status))
  const live = active.find((t) => t.live)?.live ?? null
  return { ok: true, messages: messageViews(rows, live, sources, new Set(active.map((t) => t.id))), turns: turns.map(({ live: _live, ...turn }) => turn) }
}

export const sendMessageInput = z.object({
  boardId: z.string().min(1),
  /** The client's id for the message: a repeated send saves it once and starts one turn. */
  messageId: z.uuid(),
  /**
   * What the creator asks Glendy for, such as "Turn this video into an Instagram carousel in my style, Cozy.". Glendy
   * finds a style it names with its tools. Absent is the default request.
   */
  text: z.string().trim().min(1).max(MAX_REQUEST_CHARS).optional(),
  /** The shape of the carousel the turn drafts. */
  aspect: Aspect.optional(),
})

type TurnResult = { ok: true; turn: TurnView } | { ok: false; error: 'not_found' | 'busy' }

/**
 * Saves the creator's message to the board's chat and starts Glendy's turn on it, which drafts a new carousel; poll
 * getBoardChat for the turn, or getCarousel for its carousel. `busy` while another turn on the board is under way.
 * Idempotent by `messageId`: a repeated send returns the turn the first one started, and starts it again if a crash
 * stopped it before it started.
 */
export async function sendMessage(actor: Actor, input: z.infer<typeof sendMessageInput>): Promise<TurnResult> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const { writes } = newTurnWrites({
    boardId: owned.id,
    brandId: owned.brandId,
    userId: actor.userId,
    messageId: input.messageId,
    text: input.text ?? carouselRequest(null),
    aspect: input.aspect,
  })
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
 * if they failed, and its carousel is drafted again. `busy` while another turn on the board is under way. A turn
 * already under way or done is returned as it is. A turn whose carousel was deleted can't run again.
 */
export async function retryTurn(actor: Actor, input: z.infer<typeof retryTurnInput>): Promise<TurnResult> {
  const owned = await ownedBoard(actor, input.boardId)
  if (!owned) return { ok: false, error: 'not_found' }
  const turn = await db
    .select({ ...TURN_VIEW, triggerMessageId: glendyTurn.triggerMessageId })
    .from(glendyTurn)
    .where(and(eq(glendyTurn.id, input.turnId), eq(glendyTurn.boardId, owned.id)))
    .get()
  if (!turn?.carouselId) return { ok: false, error: 'not_found' }
  if (turn.status === 'failed') {
    // Each write matches only while this attempt of the turn is still failed with its carousel, so of two concurrent
    // retries one does the work, and a turn whose draft was saved keeps its messages.
    const failed = db
      .select({ id: glendyTurn.id })
      .from(glendyTurn)
      .innerJoin(carousel, eq(carousel.id, glendyTurn.carouselId))
      .where(and(eq(glendyTurn.id, turn.id), eq(glendyTurn.attempt, turn.attempt), eq(glendyTurn.status, 'failed'), eq(carousel.status, 'failed')))
    // The carousel follows the turn: it goes back to generating only once this retry moved the turn to its next attempt.
    const retried = db
      .select({ id: glendyTurn.id })
      .from(glendyTurn)
      .where(and(eq(glendyTurn.id, turn.id), eq(glendyTurn.attempt, turn.attempt + 1), eq(glendyTurn.status, 'queued')))
    try {
      await db.batch([
        db.delete(chatMessage).where(and(eq(chatMessage.turnId, turn.id), ne(chatMessage.id, turn.triggerMessageId), exists(failed))),
        db
          .update(glendyTurn)
          .set({ status: 'queued', attempt: sql`${glendyTurn.attempt} + 1`, errorCode: null, errorDetail: null, live: null, finishedAt: null })
          .where(and(eq(glendyTurn.id, turn.id), exists(failed))),
        db
          .update(carousel)
          .set({ status: 'generating', attempt: sql`${carousel.attempt} + 1`, errorCode: null, errorDetail: null, progress: null })
          .where(and(eq(carousel.id, turn.carouselId), eq(carousel.status, 'failed'), exists(retried))),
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

// Row reads and writes for the TURN and CAROUSEL Workflows.

/** Matches the turn while its attempt `attempt` is under way, and nothing once that attempt is stale or finished. */
const turnRunning = (turnId: string, attempt: number) => and(eq(glendyTurn.id, turnId), eq(glendyTurn.attempt, attempt), inArray(glendyTurn.status, ACTIVE_TURN_STATUSES))
const turnRunningRow = (turnId: string, attempt: number) => db.select({ id: glendyTurn.id }).from(glendyTurn).where(turnRunning(turnId, attempt))

/** A source the turn has processed: its post, and the account's handle for the chat's step. */
export type TurnSource = { id: string; postId: string; account: string | null }

/** The turn as the TURN Workflow needs it, with the board's sources oldest first, or null when this attempt is stale or finished. */
export async function turnForRun(turnId: string, attempt: number) {
  const turn = await db.select({ boardId: glendyTurn.boardId, carouselId: glendyTurn.carouselId }).from(glendyTurn).where(turnRunning(turnId, attempt)).get()
  // A turn whose carousel was deleted has nothing to draft.
  if (!turn?.carouselId) return null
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

/** Ends this attempt of the turn as failed, with its carousel's draft, when that is still waiting. Never touches a newer attempt. */
export async function failTurn(turnId: string, attempt: number, errorCode: TurnError, errorDetail: string | null) {
  const running = turnRunningRow(turnId, attempt)
  const carouselOf = db.select({ id: glendyTurn.carouselId }).from(glendyTurn).where(eq(glendyTurn.id, turnId))
  await db.batch([
    db
      .update(carousel)
      .set({ status: 'failed', errorCode: errorCode as CarouselError, errorDetail, progress: null })
      .where(and(inArray(carousel.id, carouselOf), eq(carousel.status, 'generating'), exists(running))),
    db.update(glendyTurn).set({ status: 'failed', errorCode, errorDetail, live: null, finishedAt: new Date() }).where(turnRunning(turnId, attempt)),
  ])
}

/**
 * Hands the turn to its carousel's draft: the turn runs until the CAROUSEL Workflow ends it. False when this attempt
 * is stale, or its carousel is gone or not waiting for a draft.
 */
export async function startDraft(turnId: string, attempt: number) {
  await db.update(glendyTurn).set({ status: 'running' }).where(turnRunning(turnId, attempt))
  const row = await db
    .select({ carouselId: carousel.id, attempt: carousel.attempt })
    .from(glendyTurn)
    .innerJoin(carousel, eq(carousel.id, glendyTurn.carouselId))
    .where(and(turnRunning(turnId, attempt), eq(carousel.status, 'generating')))
    .get()
  if (!row) return false
  await startCarouselWorkflow({ carouselId: row.carouselId, attempt: row.attempt, turnId })
  return true
}

/**
 * The write that ends the turn this draft attempt runs for: done once the draft is saved, or failed with the draft's
 * error once the carousel failed. It goes in the batch that saves or fails the carousel, after that write. A stale
 * draft, of an attempt the turn has moved past, changes nothing.
 */
export function endDraftTurn(turnId: string, carouselId: string, carouselAttempt: number, outcome: { errorCode: CarouselError; errorDetail: string | null } | null) {
  const current = db
    .select({ id: carousel.id })
    .from(carousel)
    .where(and(eq(carousel.id, carouselId), eq(carousel.attempt, carouselAttempt), eq(carousel.status, outcome ? 'failed' : 'draft')))
  return db
    .update(glendyTurn)
    .set({ status: outcome ? 'failed' : 'done', errorCode: outcome?.errorCode ?? null, errorDetail: outcome?.errorDetail ?? null, live: null, finishedAt: new Date() })
    .where(and(eq(glendyTurn.id, turnId), eq(glendyTurn.carouselId, carouselId), eq(glendyTurn.status, 'running'), exists(current)))
}
