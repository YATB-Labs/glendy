// Carousel conversations (docs/design/carousel-editor.md, "Conversations"): every exchange with Glendy about a carousel
// is saved, turn by turn, in TanStack AI's provider-neutral message shape. The draft's run is the first conversation.
// While Glendy answers, the conversation also holds its live reply. Reads turn both into what a client shows, in order:
// the creator's words, Glendy's words, and each of Glendy's tool calls as a step with its status.
import { orderedAssistantBlocks, parsePartialJSON, type ModelMessage, type StreamChunk, type TextPart } from '@tanstack/ai'
import { and, asc, desc, eq, exists, gt } from 'drizzle-orm'
import { z } from 'zod'
import { carouselRequest, DRAFT_TOOLS, type ConversationMessageView, type ConversationPart, type ConversationView, type DraftTool, type StepStatus } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { brand, carousel, carouselConversation, carouselMessage, type MESSAGE_ROLES } from '#/server/db/schema'
import { throttledSaves } from './throttle'

type Actor = { userId: string }

/** An image the model saw, kept in R2 instead of the row. A request reads it back from there. */
export type StoredImage = { type: 'image'; source: { type: 'r2'; key: string; mimeType: string } }
/** A TanStack AI message as it is stored: images are R2 keys. Thinking signatures stay where TanStack puts them. */
export type StoredModelMessage = Omit<ModelMessage, 'content'> & { content: string | null | (TextPart | StoredImage)[] }
/**
 * One row: one side of a turn. An assistant row holds the model's answer; a user row holds the creator's words, or
 * a `tool` message per call answered and Glendy's notes to the model.
 */
export type StoredMessage = { seq: number; role: (typeof MESSAGE_ROLES)[number]; content: StoredModelMessage[] }

/** What a call's step needs from its input: read from the whole input, or from the part of it streamed so far. */
export type CallFacts = { index?: number; note?: string; slides?: number; ms?: number; from?: number; to?: number; summary?: string }

/**
 * The reply Glendy is writing or running, saved on its conversation until the next message is: message `seq` while
 * it streams (`parts`, its text and tool calls in order) and once saved, with each call's status by id. `thinking`
 * while the model has said nothing since it started or last thought.
 */
export type LiveReply = {
  seq: number
  thinking: boolean
  parts: ({ type: 'text'; text: string } | { type: 'call'; id: string; name: string; facts: CallFacts })[]
  status: Record<string, StepStatus>
}

/** Glendy's word to the model, which the creator never sees. */
export const note = (text: string): StoredModelMessage => ({ role: 'user', content: [{ type: 'text', content: text }], metadata: { note: true } })

const DRAFT_CONVERSATION_TITLE = 'Convert to carousel'
/** The draft run's conversation, one per carousel, so a retried step finds it instead of making another. */
export const draftConversationId = (carouselId: string) => `draft-${carouselId}`

const running = (carouselId: string, attempt: number) =>
  db
    .select({ userId: carousel.createdByUserId })
    .from(carousel)
    .where(and(eq(carousel.id, carouselId), eq(carousel.status, 'generating'), eq(carousel.attempt, attempt)))
    .get()

/**
 * The writes that open a carousel's draft conversation, with the creator's message as message 0, for the batch that
 * makes the carousel. Writing them again changes nothing.
 */
export function openDraftConversation(carouselId: string, userId: string, request: string) {
  const id = draftConversationId(carouselId)
  return [
    db.insert(carouselConversation).values({ id, carouselId, title: DRAFT_CONVERSATION_TITLE, createdByUserId: userId }).onConflictDoNothing(),
    db
      .insert(carouselMessage)
      .values({ id: crypto.randomUUID(), conversationId: id, seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: request }] }] })
      .onConflictDoNothing(),
  ] as const
}

/**
 * Starts this attempt's draft conversation over: every message after the creator's request goes. A carousel made
 * before its conversation was opens it with the default request. A stale or finished attempt changes nothing.
 */
export async function startDraftConversation(carouselId: string, attempt: number) {
  const run = await running(carouselId, attempt)
  if (!run) return
  await db.batch([
    ...openDraftConversation(carouselId, run.userId, carouselRequest(null)),
    db.update(carouselConversation).set({ live: null }).where(eq(carouselConversation.id, draftConversationId(carouselId))),
    db.delete(carouselMessage).where(and(eq(carouselMessage.conversationId, draftConversationId(carouselId)), gt(carouselMessage.seq, 0))),
  ])
}

/**
 * Appends message `seq` while this attempt still runs, and clears the live reply, which the message now shows; false
 * once the attempt does not run. A message already at `seq` stays, so a retried step that reaches the same point
 * converges on the first write.
 */
export async function appendDraftMessage(carouselId: string, attempt: number, message: StoredMessage) {
  if (!(await running(carouselId, attempt))) return false
  const conversationId = draftConversationId(carouselId)
  await db.batch([
    db.insert(carouselMessage).values({ id: crypto.randomUUID(), conversationId, ...message }).onConflictDoNothing(),
    db.update(carouselConversation).set({ updatedAt: new Date(), live: null }).where(eq(carouselConversation.id, conversationId)),
  ])
  return true
}

/** Saves the draft's live reply, or clears it with null, while this attempt still runs. */
export async function setLiveReply(carouselId: string, attempt: number, live: LiveReply | null) {
  const runs = db
    .select({ id: carousel.id })
    .from(carousel)
    .where(and(eq(carousel.id, carouselId), eq(carousel.status, 'generating'), eq(carousel.attempt, attempt)))
  await db
    .update(carouselConversation)
    .set({ live })
    .where(and(eq(carouselConversation.id, draftConversationId(carouselId)), exists(runs)))
}

/**
 * Follows an answer as it streams as message `seq`, and hands `save` the live reply each time what it shows changes:
 * its text and tool calls in order, each call `writing` until its input ends and `queued` after, and `thinking` until
 * the model says or calls something, and again whenever it starts to think. At most once every `ms`, at once when a
 * call starts or ends or the answer ends, one save at a time.
 */
export function watchReply(seq: number, save: (live: LiveReply) => Promise<void>, ms = 300) {
  const parts: ({ type: 'text'; text: string } | { type: 'call'; id: string; name: string; args: string })[] = []
  const status: Record<string, StepStatus> = {}
  let thinking = true
  const saves = throttledSaves(save, ms)
  const reply = (): LiveReply => ({
    seq,
    thinking,
    parts: parts.map((p) => (p.type === 'text' ? { ...p } : { type: 'call', id: p.id, name: p.name, facts: factsOf(parsePartialJSON(p.args)) })),
    status: { ...status },
  })
  const callOf = (id: string) => parts.find((p) => p.type === 'call' && p.id === id) as { args: string } | undefined
  return {
    onChunk(chunk: StreamChunk) {
      let now = false
      if (chunk.type === 'REASONING_START') thinking = now = true
      else if (chunk.type === 'TEXT_MESSAGE_CONTENT') {
        thinking = false
        const last = parts.at(-1)
        if (last?.type === 'text') last.text += chunk.delta
        else parts.push({ type: 'text', text: chunk.delta })
      } else if (chunk.type === 'TOOL_CALL_START') {
        thinking = false
        parts.push({ type: 'call', id: chunk.toolCallId, name: chunk.toolCallName, args: '' })
        status[chunk.toolCallId] = 'writing'
        now = true
      } else if (chunk.type === 'TOOL_CALL_ARGS') {
        const call = callOf(chunk.toolCallId)
        if (call) call.args += chunk.delta
      } else if (chunk.type === 'TOOL_CALL_END') {
        const call = callOf(chunk.toolCallId)
        // An adapter that sends no deltas sends the whole input here.
        if (call) call.args ||= JSON.stringify(chunk.input ?? {})
        status[chunk.toolCallId] = 'queued'
        now = true
      } else if (chunk.type === 'RUN_FINISHED') now = true
      else return
      saves.check(now, () => {
        const value = reply()
        return { value, key: JSON.stringify(value) }
      })
    },
    done: saves.done,
  }
}

/** A conversation's messages in order. */
export const conversationMessages = (conversationId: string): Promise<StoredMessage[]> =>
  db
    .select({ seq: carouselMessage.seq, role: carouselMessage.role, content: carouselMessage.content })
    .from(carouselMessage)
    .where(eq(carouselMessage.conversationId, conversationId))
    .orderBy(asc(carouselMessage.seq))

const VIEW = {
  id: carouselConversation.id,
  carouselId: carouselConversation.carouselId,
  title: carouselConversation.title,
  createdAt: carouselConversation.createdAt,
  updatedAt: carouselConversation.updatedAt,
}

export const listCarouselConversationsInput = z.object({ carouselId: z.string().min(1) })

/** A carousel's conversations, newest first. */
export async function listCarouselConversations(
  actor: Actor,
  input: z.infer<typeof listCarouselConversationsInput>,
): Promise<{ ok: true; conversations: ConversationView[] } | { ok: false; error: 'not_found' }> {
  const owner = await db
    .select({ id: carousel.id })
    .from(carousel)
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carousel.id, input.carouselId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!owner) return { ok: false, error: 'not_found' }
  const conversations = await db
    .select(VIEW)
    .from(carouselConversation)
    .where(eq(carouselConversation.carouselId, owner.id))
    .orderBy(desc(carouselConversation.createdAt), desc(carouselConversation.id))
  return { ok: true, conversations }
}

export const getCarouselConversationInput = z.object({ conversationId: z.string().min(1) })

/** One conversation with its messages, ready to show: text, and each tool call as a step, ending with the live reply. */
export async function getCarouselConversation(
  actor: Actor,
  input: z.infer<typeof getCarouselConversationInput>,
): Promise<{ ok: true; conversation: ConversationView; messages: ConversationMessageView[] } | { ok: false; error: 'not_found' }> {
  const found = await db
    .select({ ...VIEW, live: carouselConversation.live })
    .from(carouselConversation)
    .innerJoin(carousel, eq(carousel.id, carouselConversation.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carouselConversation.id, input.conversationId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!found) return { ok: false, error: 'not_found' }
  const { live, ...conversation } = found
  const rows = await db
    .select({ seq: carouselMessage.seq, role: carouselMessage.role, content: carouselMessage.content, createdAt: carouselMessage.createdAt })
    .from(carouselMessage)
    .where(eq(carouselMessage.conversationId, conversation.id))
    .orderBy(asc(carouselMessage.seq))
  return { ok: true, conversation, messages: messageViews(rows, live) }
}

export const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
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

const isDraftTool = (name: string): name is DraftTool => (DRAFT_TOOLS as readonly string[]).includes(name)

const factsOf = (input: unknown): CallFacts => {
  const i = (input ?? {}) as Record<string, unknown>
  const facts = { index: num(i.index), note: str(i.note)?.trim(), slides: Array.isArray(i.slides) ? i.slides.length : null, ms: num(i.ms), from: num(i.from), to: num(i.to), summary: str(i.summary)?.trim() }
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && v !== undefined && v !== '')) as CallFacts
}

const slide = (index: number | undefined) => (index === undefined ? 'a slide' : `slide ${index + 1}`)
/** A step's labels: what Glendy is doing, what it did, and what it could not do. */
const forms = ([doing, did, base]: readonly [string, string, string], what: string) => [`${doing} ${what}`, `${did} ${what}`, `Couldn't ${base} ${what}`] as const
const LOOK = ['Looking at', 'Looked at', 'look at'] as const
const WRITE = ['Writing', 'Wrote', 'write'] as const

function labels(tool: Exclude<DraftTool, 'finish'>, f: CallFacts, outlined: boolean, styleTitle: string | null): readonly [string, string, string] {
  switch (tool) {
    case 'list_styles':
      return forms(LOOK, 'your styles')
    case 'get_style':
      return ['Reading your style', styleTitle ? `Read your style: ${styleTitle}` : 'Read your style', "Couldn't find that style"]
    case 'set_outline': {
      const [doing, did, failed] = forms(outlined ? ['Revising', 'Revised', 'revise'] : WRITE, 'the outline')
      return [doing, f.slides === undefined ? did : `${did}: ${f.slides} ${f.slides === 1 ? 'slide' : 'slides'}`, failed]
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

/**
 * The messages as a client shows them, in order, with the live reply last: the creator's words, Glendy's words, and
 * each tool call as a step (finish as its summary). A call is done or failed once its result is saved, else as the
 * live reply has it, else queued. Tool results and notes are Glendy's own bookkeeping and show only through the
 * steps. The live reply shows as message `live.seq`: once that message is saved, the saved one with the live statuses.
 */
export function messageViews(rows: (StoredMessage & { createdAt: Date })[], live: LiveReply | null = null): ConversationMessageView[] {
  const results = new Map(rows.flatMap((r) => r.content.flatMap((m) => (m.role === 'tool' && m.toolCallId ? [[m.toolCallId, m] as const] : []))))
  let outlined = false
  const step = (id: string, name: string, facts: CallFacts): ConversationPart[] => {
    if (!isDraftTool(name)) return []
    if (name === 'finish') return facts.summary ? [{ type: 'text', text: facts.summary }] : []
    const result = results.get(id)
    const status: StepStatus = result ? (result.error !== undefined ? 'failed' : 'done') : (live?.status[id] ?? 'queued')
    const [doing, did, failed] = labels(name, facts, outlined, str(result?.metadata?.styleTitle))
    if (name === 'set_outline' && status !== 'failed') outlined = true
    const label = status === 'done' ? did : status === 'failed' ? failed : doing
    return [{ type: 'step', id, tool: name, label, status, detail: name === 'write_slide' ? (facts.note ?? null) : null }]
  }
  const text = (t: string): ConversationPart[] => (t.trim() ? [{ type: 'text', text: t.trim() }] : [])
  const views: ConversationMessageView[] = []
  const show = (seq: number, role: ConversationMessageView['role'], createdAt: Date, parts: ConversationPart[]) => {
    const thinking = live?.seq === seq ? live.thinking : undefined
    if (parts.length || thinking) views.push({ seq, role, createdAt, parts, ...(thinking !== undefined && { thinking }) })
  }
  for (const row of rows) {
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
    show(row.seq, row.role, row.createdAt, parts)
  }
  if (live && !rows.some((r) => r.seq === live.seq))
    show(live.seq, 'assistant', new Date(), live.parts.flatMap((p) => (p.type === 'text' ? text(p.text) : step(p.id, p.name, p.facts))))
  return views
}
