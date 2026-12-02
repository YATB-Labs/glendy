// Carousel conversations (docs/design/carousel-editor.md, "Conversations"): every exchange with Glendy about a carousel
// is saved, turn by turn, in TanStack AI's provider-neutral message shape. The draft's run is the first conversation.
// Reads turn the messages into what a client shows: the creator's words, Glendy's words, and Glendy's tool calls as steps.
import type { ModelMessage, TextPart } from '@tanstack/ai'
import { and, asc, desc, eq, gt } from 'drizzle-orm'
import { z } from 'zod'
import { carouselRequest, type ConversationMessageView, type ConversationPart, type ConversationView, type DraftTool, type SlideActivity } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { brand, carousel, carouselConversation, carouselMessage, type MESSAGE_ROLES } from '#/server/db/schema'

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
    db.delete(carouselMessage).where(and(eq(carouselMessage.conversationId, draftConversationId(carouselId)), gt(carouselMessage.seq, 0))),
  ])
}

/**
 * Appends message `seq` while this attempt still runs; false once it does not. A message already at `seq` stays, so a
 * retried step that reaches the same point converges on the first write.
 */
export async function appendDraftMessage(carouselId: string, attempt: number, message: StoredMessage) {
  if (!(await running(carouselId, attempt))) return false
  const conversationId = draftConversationId(carouselId)
  await db.batch([
    db.insert(carouselMessage).values({ id: crypto.randomUUID(), conversationId, ...message }).onConflictDoNothing(),
    db.update(carouselConversation).set({ updatedAt: new Date() }).where(eq(carouselConversation.id, conversationId)),
  ])
  return true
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

/** One conversation with its messages, ready to show: text, and each tool call as a step. */
export async function getCarouselConversation(
  actor: Actor,
  input: z.infer<typeof getCarouselConversationInput>,
): Promise<{ ok: true; conversation: ConversationView; messages: ConversationMessageView[] } | { ok: false; error: 'not_found' }> {
  const conversation = await db
    .select(VIEW)
    .from(carouselConversation)
    .innerJoin(carousel, eq(carousel.id, carouselConversation.carouselId))
    .innerJoin(brand, eq(brand.id, carousel.brandId))
    .where(and(eq(carouselConversation.id, input.conversationId), eq(brand.ownerUserId, actor.userId)))
    .get()
  if (!conversation) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({ seq: carouselMessage.seq, role: carouselMessage.role, content: carouselMessage.content, createdAt: carouselMessage.createdAt })
    .from(carouselMessage)
    .where(eq(carouselMessage.conversationId, conversation.id))
    .orderBy(asc(carouselMessage.seq))
  return { ok: true, conversation, messages: messageViews(rows) }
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

/**
 * The messages as a client shows them. Tool results and notes are Glendy's own bookkeeping, so they show only through
 * the steps: a call that failed shows no step. Each slide's writes and renders fold into one row for that slide.
 */
export function messageViews(rows: (StoredMessage & { createdAt: Date })[]): ConversationMessageView[] {
  const results = rows.flatMap((r) => r.content.filter((m) => m.role === 'tool' && m.toolCallId))
  const failed = new Set(results.flatMap((m) => (m.error !== undefined ? [m.toolCallId] : [])))
  const styleTitles = new Map(results.flatMap((m) => (typeof m.metadata?.styleTitle === 'string' ? [[m.toolCallId, m.metadata.styleTitle] as const] : [])))
  // The draft's slides by position, as the replay moves them, so a row keeps its slide through deletes and moves.
  const slots: SlideActivity[] = []
  const shown = new Set<SlideActivity>()
  const written = new Set<SlideActivity>()
  let made = 0
  let outlined = false
  let parts: ConversationPart[] = []
  const slot = (index: number) => {
    while (slots.length <= index) slots.push({ type: 'slide', key: `slide-${made++}`, slideIndex: null, idea: '', trail: [] })
    return slots[index]
  }
  const add = (row: SlideActivity, entry: string) => {
    if (!shown.has(row)) parts.push(row)
    shown.add(row)
    const kind = entry.split(':')[0]
    if (kind === 'fixed') row.trail = row.trail.map((t) => (t.startsWith('fixed:') ? 'fixed' : t))
    if (row.trail.at(-1)?.split(':')[0] === kind) row.trail.pop()
    row.trail.push(entry)
  }
  const fixed = (note: unknown) => (str(note)?.trim() ? `fixed: ${str(note)?.trim()}` : 'fixed')
  const views: ConversationMessageView[] = []
  for (const row of rows) {
    parts = []
    for (const text of row.content.flatMap((m) => (m.role === 'tool' || m.metadata?.note ? [] : texts(m.content)))) {
      if (text.trim()) parts.push({ type: 'text', text: text.trim() })
    }
    for (const call of toolCalls(row)) {
      if (failed.has(call.id)) continue
      const input = (call.input ?? {}) as Record<string, unknown>
      const index = num(input.index)
      const step = (tool: DraftTool, label: string): ConversationPart => ({ type: 'activity', tool, label, slideIndex: null })
      switch (call.name as DraftTool) {
        case 'list_styles':
          parts.push(step('list_styles', 'Looked at your styles'))
          break
        case 'get_style': {
          const title = styleTitles.get(call.id)
          if (title) parts.push(step('get_style', `Read your style: ${title}`))
          break
        }
        case 'set_outline': {
          const ideas = Array.isArray(input.slides) ? (input.slides as { idea?: unknown; layout?: unknown }[]) : []
          ideas.forEach((s, i) => (slot(i).idea = str(s.idea)?.trim() || str(s.layout)?.trim() || ''))
          parts.push(step('set_outline', `${outlined ? 'Revised' : 'Wrote'} the outline: ${ideas.length} ${ideas.length === 1 ? 'slide' : 'slides'}`))
          outlined = true
          break
        }
        case 'write_slide':
          if (index === null) break
          add(slot(index), written.has(slot(index)) ? fixed(input.note) : 'designed')
          written.add(slot(index))
          break
        case 'render_slide':
          if (index !== null) add(slot(index), 'checked')
          break
        case 'render_carousel':
          parts.push(step('render_carousel', 'Looked at the whole carousel'))
          break
        case 'view_frame': {
          const ms = num(input.ms)
          if (ms !== null) parts.push(step('view_frame', `Looked closer at ${clock(ms)} in your video`))
          break
        }
        case 'delete_slide':
          if (index !== null && index < slots.length) {
            add(slots[index], 'removed')
            slots.splice(index, 1)
          }
          break
        case 'move_slide': {
          const from = num(input.from)
          const to = num(input.to)
          if (from === null || to === null) break
          slot(Math.max(from, to))
          const row = slots[from]
          add(row, 'moved')
          slots.splice(from, 1)
          slots.splice(to, 0, row)
          break
        }
        case 'finish': {
          const summary = str(input.summary)?.trim()
          if (summary) parts.push({ type: 'text', text: summary })
          break
        }
      }
    }
    if (parts.length) views.push({ seq: row.seq, role: row.role, createdAt: row.createdAt, parts })
  }
  slots.forEach((row, i) => (row.slideIndex = i))
  return views
}
