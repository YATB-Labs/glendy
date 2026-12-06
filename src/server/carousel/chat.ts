// A board's chat with Glendy (docs/design/carousel-boards.md, "Glendy on a board"): every message, the creator's and
// Glendy's, saved in order in TanStack AI's provider-neutral message shape. Each creator message starts a turn; the
// turn's messages are its source processing, written by the server, and Glendy's answer, whose create_carousel calls
// start tasks. A task keeps its own chat with its model in the same shape (./tasks.ts). While Glendy answers, the turn or
// task also holds its live reply. Reads turn both into what a client shows, in order: the creator's words, Glendy's
// words, and each tool call as a step with its status.
import { env } from 'cloudflare:workers'
import { orderedAssistantBlocks, type ModelMessage, type TextPart } from '@tanstack/ai'
import { and, asc, eq, exists, lt, notExists, sql } from 'drizzle-orm'
import {
  CREATE_CAROUSEL,
  DRAFT_TOOLS,
  EDIT_CAROUSEL,
  EDIT_TOOLS,
  PROCESS_SOURCE,
  VARY_SLIDE,
  type ChatTool,
  type ConversationMessageView,
  type ConversationPart,
  type SourceError,
  type SourceStatus,
  type StepStatus,
  type TaskStatus,
} from '#/lib/carousel'
import { clock, plural } from '#/lib/format'
import { db } from '#/server/db/client'
import { ACTIVE_TURN_STATUSES, chatMessage, glendyTaskMessage, glendyTurn, type MESSAGE_ROLES, type TURN_STATUSES } from '#/server/db/schema'
import { instanceId, startOnce } from '#/server/workflows'

/** An image the model saw, kept in R2 instead of the row. A request reads it back from there. */
export type StoredImage = { type: 'image'; source: { type: 'r2'; key: string; mimeType: string } }
/** A TanStack AI message as it is stored: images are R2 keys. Thinking signatures stay where TanStack puts them. */
export type StoredModelMessage = Omit<ModelMessage, 'content'> & { content: string | null | (TextPart | StoredImage)[] }
/**
 * One row: one side of an exchange. An assistant row holds Glendy's answer; a user row holds the creator's words, or
 * a `tool` message per call answered and Glendy's notes to the model.
 */
export type StoredMessage = { seq: number; role: (typeof MESSAGE_ROLES)[number]; content: StoredModelMessage[] }

/** What the creator tagged in a message, resolved to ids when it was sent (./refs.ts). */
export type ChatRefs = { carouselIds: string[]; slideIds: string[]; sourceIds: string[] }

/** What a call's step needs from its input: read from the whole input, or from the part of it streamed so far. */
export type CallFacts = {
  index?: number
  note?: string
  slides?: number
  ms?: number
  from?: number
  to?: number
  summary?: string
  sourceId?: string
  account?: string
  style?: string
  count?: number
}

/**
 * The reply Glendy is writing or running, saved on its turn until the next message is: message `seq` while it streams
 * (`parts`, its text and tool calls in order) and once saved, with each call's status by id. `thinking` while the
 * model has said nothing since it started or last thought.
 */
export type LiveReply = {
  seq: number
  thinking: boolean
  parts: ({ type: 'text'; text: string } | { type: 'call'; id: string; name: string; facts: CallFacts })[]
  status: Record<string, StepStatus>
}

/** Glendy's word to the model, which the creator never sees. */
export const note = (text: string): StoredModelMessage => ({ role: 'user', content: [{ type: 'text', content: text }], metadata: { note: true } })

/** A message the server writes for the creator to see, such as a source being processed, which the model never reads. */
export const serverMessage = (message: StoredModelMessage): StoredModelMessage => ({ ...message, metadata: { ...message.metadata, server: true } })
const isServer = (m: StoredModelMessage) => m.metadata?.server === true

/** The rows the model reads: the turn's rows without the ones the server wrote. The creator's message comes first. */
export const forModel = <T extends StoredMessage>(rows: T[]): T[] => rows.filter((r) => !r.content.every(isServer))

/** A turn's messages in order, from the creator's message that started it, each with when it was saved and its tags. */
export const turnMessages = (turnId: string): Promise<(StoredMessage & { createdAt: Date; refs: ChatRefs | null })[]> =>
  db
    .select({ seq: chatMessage.seq, role: chatMessage.role, content: chatMessage.content, createdAt: chatMessage.createdAt, refs: chatMessage.refs })
    .from(chatMessage)
    .where(eq(chatMessage.turnId, turnId))
    .orderBy(asc(chatMessage.seq))

/**
 * The board's chat before message `seq`, as the model reads it on a later turn: without the server's rows, and without
 * a call whose result a crash kept from being saved, which the model's API refuses.
 */
export async function chatBefore(boardId: string, seq: number): Promise<(StoredMessage & { refs: ChatRefs | null })[]> {
  const rows = forModel(
    await db
      .select({ seq: chatMessage.seq, role: chatMessage.role, content: chatMessage.content, refs: chatMessage.refs })
      .from(chatMessage)
      .where(and(eq(chatMessage.boardId, boardId), lt(chatMessage.seq, seq)))
      .orderBy(asc(chatMessage.seq)),
  )
  // A call's result is in the row right after its answer; call ids can repeat across turns, so look only there.
  const resultsIn = (row: StoredMessage | undefined) => new Set(row?.content.flatMap((m) => (m.role === 'tool' && m.toolCallId ? [m.toolCallId] : [])) ?? [])
  return rows.flatMap((row, i) => {
    const answered = resultsIn(rows[i + 1])
    const content = row.content.flatMap((m): StoredModelMessage[] => {
      if (m.role !== 'assistant' || !m.toolCalls?.some((c) => !answered.has(c.id))) return [m]
      const toolCalls = m.toolCalls.filter((c) => answered.has(c.id))
      if (toolCalls.length) return [{ ...m, toolCalls }]
      const { toolCalls: _calls, ...said } = m
      return texts(m.content).some((t) => t.trim()) ? [said] : []
    })
    return content.length ? [{ ...row, content }] : []
  })
}

/** A task's messages in order, from its brief, each with when it was saved. */
export const taskMessages = (taskId: string): Promise<(StoredMessage & { createdAt: Date })[]> =>
  db
    .select({ seq: glendyTaskMessage.seq, role: glendyTaskMessage.role, content: glendyTaskMessage.content, createdAt: glendyTaskMessage.createdAt })
    .from(glendyTaskMessage)
    .where(eq(glendyTaskMessage.taskId, taskId))
    .orderBy(asc(glendyTaskMessage.seq))

/** The seq after the board's last message. A board has one turn at a time, so its turn is the only writer. */
export async function nextSeq(boardId: string) {
  const row = await db.select({ seq: sql<number | null>`max(${chatMessage.seq})` }).from(chatMessage).where(eq(chatMessage.boardId, boardId)).get()
  return (row?.seq ?? -1) + 1
}

/** The seq after the board's last message, inside a write, for a message that a batch saves. */
export const nextSeqSql = (boardId: string) => sql<number>`(SELECT coalesce(max(${chatMessage.seq}), -1) + 1 FROM ${chatMessage} WHERE ${chatMessage.boardId} = ${boardId})`

/**
 * Appends message `seq` to the turn and clears its live reply, which the message now shows, in one batch that keeps
 * the message only while `running` (a select) matches a row. False when nothing was kept: the attempt is stale or
 * finished, or another write already holds `seq`.
 */
export async function appendTurnMessage(turn: { boardId: string; turnId: string }, running: Parameters<typeof exists>[0], message: StoredMessage) {
  const id = crypto.randomUUID()
  const [inserted, removed] = await db.batch([
    db.insert(chatMessage).values({ id, boardId: turn.boardId, turnId: turn.turnId, ...message }).onConflictDoNothing().returning({ id: chatMessage.id }),
    db.delete(chatMessage).where(and(eq(chatMessage.id, id), notExists(running))).returning({ id: chatMessage.id }),
    db.update(glendyTurn).set({ live: null }).where(and(eq(glendyTurn.id, turn.turnId), exists(running))),
  ])
  return inserted.length === 1 && removed.length === 0
}

/** Saves the turn's live reply, or clears it with null, while `running` (a select) matches a row. */
export async function setTurnLive(turnId: string, running: Parameters<typeof exists>[0], live: LiveReply | null) {
  await db
    .update(glendyTurn)
    .set({ live })
    .where(and(eq(glendyTurn.id, turnId), exists(running)))
}

/**
 * The writes that save a creator's message and the turn it starts, for one batch. The message goes after the board's
 * last one. The message's id, the client's, fails a repeated batch; the board's one active turn fails a batch while
 * another turn runs.
 */
export function newTurnWrites(m: { boardId: string; messageId: string; text: string; refs?: ChatRefs }) {
  const turnId = crypto.randomUUID()
  return {
    turnId,
    writes: [
      db.insert(chatMessage).values({
        id: m.messageId,
        boardId: m.boardId,
        seq: nextSeqSql(m.boardId),
        role: 'user',
        content: [{ role: 'user', content: [{ type: 'text', content: m.text }] }],
        refs: m.refs ?? null,
        turnId,
      }),
      db.insert(glendyTurn).values({ id: turnId, boardId: m.boardId, triggerMessageId: m.messageId, status: 'queued' }),
    ] as const,
  }
}

export type TurnParams = { turnId: string; attempt: number }

/** Whether a turn is under way: queued, waiting for its sources, or running. */
export const isActiveTurn = (status: (typeof TURN_STATUSES)[number]) => (ACTIVE_TURN_STATUSES as readonly string[]).includes(status)

/** Starts this attempt of a turn, or finds it running. */
export const startTurnWorkflow = (params: TurnParams) => startOnce(env.TURN, instanceId(params.turnId, params.attempt), params)

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown) => (typeof value === 'string' ? value : null)

/** A call the model made, with its input parsed. Input that is not JSON comes through as undefined, for the checks. */
export type ToolCall = { id: string; name: string; input: unknown }

const parsed = (json: string): unknown => {
  try {
    return JSON.parse(json)
  } catch {
    return undefined
  }
}

/** The tool calls an assistant row holds, in order. */
export const toolCalls = (row: StoredMessage): ToolCall[] =>
  row.content.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => ({ id: c.id, name: c.function.name, input: parsed(c.function.arguments) })) : []))

const texts = (content: StoredModelMessage['content']) =>
  typeof content === 'string' ? [content] : (content ?? []).flatMap((p) => (p.type === 'text' ? [p.content] : []))

/** Glendy's board tools, each of whose calls starts a task. */
const isTaskTool = (name: string) => name === CREATE_CAROUSEL || name === EDIT_CAROUSEL || name === VARY_SLIDE

const isChatTool = (name: string): name is ChatTool =>
  name === PROCESS_SOURCE || isTaskTool(name) || (DRAFT_TOOLS as readonly string[]).includes(name) || (EDIT_TOOLS as readonly string[]).includes(name)

/** The facts a call's step shows, from its input or the part of it streamed so far. */
export const factsOf = (input: unknown): CallFacts => {
  const i = (input ?? {}) as Record<string, unknown>
  const facts = {
    index: num(i.index),
    note: str(i.note)?.trim(),
    slides: Array.isArray(i.slides) ? i.slides.length : null,
    ms: num(i.ms),
    from: num(i.from),
    to: num(i.to),
    summary: str(i.summary)?.trim(),
    sourceId: str(i.sourceId),
    account: str(i.account)?.trim(),
    style: str(i.style)?.trim(),
    count: num(i.count),
  }
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && v !== undefined && v !== '')) as CallFacts
}

const slide = (index: number | undefined) => (index === undefined ? 'a slide' : `slide ${index + 1}`)
/** A step's labels: what Glendy is doing, what it did, and what it could not do. */
const forms = ([doing, did, base]: readonly [string, string, string], what: string) => [`${doing} ${what}`, `${did} ${what}`, `Couldn't ${base} ${what}`] as const
const LOOK = ['Looking at', 'Looked at', 'look at'] as const
const WRITE = ['Writing', 'Wrote', 'write'] as const

/** What a step's labels read from its call's result: the style a get_style read, or the slide a vary_slide varies. */
type ResultFacts = { styleTitle: string | null; slide: number | null }

function labels(tool: Exclude<ChatTool, 'finish'>, f: CallFacts, outlined: boolean, { styleTitle, slide: varied }: ResultFacts, carouselTitle: string | null): readonly [string, string, string] {
  switch (tool) {
    case PROCESS_SOURCE:
      return forms(['Processing', 'Processed', 'process'], f.account ? `${f.account}'s video` : 'your video')
    case CREATE_CAROUSEL:
      return forms(['Drafting', 'Drafted', 'draft'], f.style ? `a carousel in ${f.style}` : 'a carousel')
    case EDIT_CAROUSEL:
      return forms(['Editing', 'Edited', 'edit'], carouselTitle ? `"${carouselTitle}"` : 'a carousel')
    case VARY_SLIDE: {
      const of = `${varied === null ? 'a slide' : `slide ${varied}`}${carouselTitle ? ` of "${carouselTitle}"` : ''}`
      return forms(['Making', 'Made', 'make'], `${f.count === undefined ? 'versions' : plural(f.count, 'version')} of ${of}`)
    }
    case 'apply_ops':
      return forms(['Changing', 'Changed', 'change'], 'the carousel')
    case 'list_styles':
      return forms(LOOK, 'your styles')
    case 'get_style':
      return ['Reading your style', styleTitle ? `Read your style: ${styleTitle}` : 'Read your style', "Couldn't find that style"]
    case 'set_outline': {
      const [doing, did, failed] = forms(outlined ? ['Revising', 'Revised', 'revise'] : WRITE, 'the outline')
      return [doing, f.slides === undefined ? did : `${did}: ${plural(f.slides, 'slide')}`, failed]
    }
    case 'write_slide':
      return forms(f.note ? ['Fixing', 'Fixed', 'fix'] : WRITE, slide(f.index))
    case 'render_slide':
      return forms(['Checking', 'Checked', 'check'], slide(f.index))
    case 'render_carousel':
      return forms(LOOK, 'the whole carousel')
    case 'view_frame':
      return forms(['Looking closer at', 'Looked closer at', 'look closer at'], f.ms === undefined ? 'your video' : `${clock(f.ms)} in your video`)
    case 'delete_slide':
      return forms(['Removing', 'Removed', 'remove'], slide(f.index))
    case 'move_slide':
      return forms(['Moving', 'Moved', 'move'], `${slide(f.from)}${f.to === undefined ? '' : ` to ${f.to + 1}`}`)
  }
}

/** Where a source a step processes is, for its stage while it runs and its reason once it failed. */
type SourceState = { id: string; status: SourceStatus; errorCode: SourceError | null }

/**
 * A task a create_carousel, edit_carousel or vary_slide step started, by `${turnId}/${key}`: the step shows the task's status and
 * its carousel, which an edit step names by its title.
 */
export type TaskState = { status: TaskStatus; carouselId: string | null; title?: string | null }
export const taskStateKey = (turnId: string, key: string) => `${turnId}/${key}`

/**
 * The messages as a client shows them, in order, with the live reply last: the creator's words, Glendy's words, and
 * each tool call as a step (finish as its summary). A call is done or failed once its result is saved, else as the
 * live reply has it, else queued. Tool results and notes are Glendy's own bookkeeping and show only through the
 * steps. The live reply shows as message `live.seq`: once that message is saved, the saved one with the live statuses.
 * A step that processes a source carries the source's stage and error, from `sources`. Each turn is its own run, so a
 * turn's first outline is written, not revised. Given the turns under way, a call of a turn that ended with no result
 * shows failed: the turn stopped before it ran. A step of a board tool shows its task's status, from
 * `tasks`. A creator's message shows its `tags`.
 */
export function messageViews(
  rows: (StoredMessage & { createdAt: Date; turnId?: string | null; tags?: string[] })[],
  live: LiveReply | null = null,
  sources: SourceState[] = [],
  activeTurns?: ReadonlySet<string>,
  tasks: ReadonlyMap<string, TaskState> = new Map(),
): ConversationMessageView[] {
  // By turn and call: a call id can repeat across turns.
  const results = new Map(rows.flatMap((r) => r.content.flatMap((m) => (m.role === 'tool' && m.toolCallId ? [[taskStateKey(r.turnId ?? '', m.toolCallId), m] as const] : []))))
  const sourceOf = new Map(sources.map((s) => [s.id, s]))
  let outlined = false
  let turnId: string | null | undefined
  const step = (id: string, name: string, facts: CallFacts): ConversationPart[] => {
    if (!isChatTool(name)) return []
    if (name === 'finish') return facts.summary ? [{ type: 'text', text: facts.summary }] : []
    const result = results.get(taskStateKey(turnId ?? '', id))
    const ended = activeTurns !== undefined && !!turnId && !activeTurns.has(turnId)
    const task = isTaskTool(name) && turnId ? tasks.get(taskStateKey(turnId, id)) : undefined
    const status: StepStatus =
      result?.error === undefined && task ? task.status : result ? (result.error !== undefined ? 'failed' : 'done') : (live?.status[id] ?? (ended ? 'failed' : 'queued'))
    const [doing, did, failed] = labels(name, facts, outlined, { styleTitle: str(result?.metadata?.styleTitle), slide: num(result?.metadata?.slide) }, task?.title || null)
    if (name === 'set_outline' && status !== 'failed') outlined = true
    const label = status === 'done' ? did : status === 'failed' ? failed : doing
    const source = name === PROCESS_SOURCE ? processing(sourceOf.get(facts.sourceId ?? ''), status, result?.metadata?.errorCode) : undefined
    return [
      { type: 'step', id, tool: name, label, status, detail: name === 'write_slide' ? (facts.note ?? null) : null, ...(source && { source }), ...(task?.carouselId && { carouselId: task.carouselId }) },
    ]
  }
  const text = (t: string): ConversationPart[] => (t.trim() ? [{ type: 'text', text: t.trim() }] : [])
  const views: ConversationMessageView[] = []
  const show = (seq: number, role: ConversationMessageView['role'], createdAt: Date, parts: ConversationPart[], tags?: string[]) => {
    const thinking = live?.seq === seq ? live.thinking : undefined
    if (parts.length || thinking) views.push({ seq, role, createdAt, parts, ...(thinking !== undefined && { thinking }), ...(tags?.length && { tags }) })
  }
  for (const row of rows) {
    if (row.turnId !== turnId) [turnId, outlined] = [row.turnId, false]
    const parts = row.content.flatMap((m): ConversationPart[] => {
      if (m.role === 'tool' || m.metadata?.note) return []
      if (m.role === 'user') return texts(m.content).flatMap(text)
      const blocks = orderedAssistantBlocks(m as ModelMessage) ?? [
        ...texts(m.content).map((t) => ({ type: 'text' as const, text: t })),
        ...(m.toolCalls ?? []).map((toolCall) => ({ type: 'tool-call' as const, toolCall })),
      ]
      return blocks.flatMap((b) =>
        b.type === 'text' ? text(b.text) : b.type === 'tool-call' ? step(b.toolCall.id, b.toolCall.function.name, factsOf(parsed(b.toolCall.function.arguments))) : [],
      )
    })
    show(row.seq, row.role, row.createdAt, parts, row.tags)
  }
  if (live && !rows.some((r) => r.seq === live.seq))
    show(live.seq, 'assistant', new Date(), live.parts.flatMap((p) => (p.type === 'text' ? text(p.text) : step(p.id, p.name, p.facts))))
  return views
}

/**
 * A processing step's source as the step shows it: its stage while the step runs, and the error its result saved once
 * it failed. A source since removed from the board shows only through its step's status.
 */
function processing(source: SourceState | undefined, status: StepStatus, savedError: unknown): { status: SourceStatus; errorCode: SourceError | null } | undefined {
  if (status === 'failed') return { status: 'failed', errorCode: (str(savedError) as SourceError | null) ?? source?.errorCode ?? 'unknown' }
  if (status === 'done') return { status: 'ready', errorCode: null }
  if (!source) return undefined
  // A source that failed before shows its first stage while it is processed again.
  return { status: source.status === 'failed' ? 'queued' : source.status, errorCode: null }
}
