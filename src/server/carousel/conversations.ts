// Conversations with the built-in agent Glendy once had, saved turn by turn in TanStack AI's provider-neutral message
// shape. Nothing writes them now. Captions read the style a saved one used, and the showcase replays one as what the
// creator saw: their words, Glendy's words, and each of Glendy's tool calls as a step with its status.
import { orderedAssistantBlocks, type ModelMessage, type TextPart } from '@tanstack/ai'
import { asc, eq } from 'drizzle-orm'
import { DRAFT_TOOLS, type ConversationMessageView, type ConversationPart, type DraftTool, type StepStatus } from '#/lib/carousel'
import { clock, plural } from '#/lib/format'
import { db } from '#/server/db/client'
import { carouselMessage, type MESSAGE_ROLES } from '#/server/db/schema'

/** An image the model saw, kept in R2 instead of the row. A request reads it back from there. */
type StoredImage = { type: 'image'; source: { type: 'r2'; key: string; mimeType: string } }
/** A TanStack AI message as it is stored: images are R2 keys. Thinking signatures stay where TanStack puts them. */
export type StoredModelMessage = Omit<ModelMessage, 'content'> & { content: string | null | (TextPart | StoredImage)[] }
/**
 * One row: one side of a turn. An assistant row holds the model's answer; a user row holds the creator's words, or
 * a `tool` message per call answered and Glendy's notes to the model.
 */
export type StoredMessage = { seq: number; role: (typeof MESSAGE_ROLES)[number]; content: StoredModelMessage[] }

/** What a call's step needs from its input. */
type CallFacts = { index?: number; note?: string; slides?: number; ms?: number; from?: number; to?: number; summary?: string }

/** The conversation that wrote a carousel's draft, one per carousel. */
export const draftConversationId = (carouselId: string) => `draft-${carouselId}`

/** A conversation's messages in order, each with when it was saved. */
export const conversationMessages = (conversationId: string): Promise<(StoredMessage & { createdAt: Date })[]> =>
  db
    .select({ seq: carouselMessage.seq, role: carouselMessage.role, content: carouselMessage.content, createdAt: carouselMessage.createdAt })
    .from(carouselMessage)
    .where(eq(carouselMessage.conversationId, conversationId))
    .orderBy(asc(carouselMessage.seq))

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown) => (typeof value === 'string' ? value : null)

/** A call the model made, with its input parsed. Input that is not JSON comes through as undefined, for the checks. */
type ToolCall = { id: string; name: string; input: unknown }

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

/** The facts a call's step shows, from its input. */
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

function labels(tool: Exclude<DraftTool, 'finish'>, f: CallFacts, outlined: boolean, styleTitle: string | null, uploadName: string | null): readonly [string, string, string] {
  switch (tool) {
    case 'list_styles':
      return forms(LOOK, 'your styles')
    case 'get_style':
      return ['Reading your style', styleTitle ? `Read your style: ${styleTitle}` : 'Read your style', "Couldn't find that style"]
    case 'list_uploads':
      return forms(LOOK, 'your uploads')
    case 'get_upload':
      return ['Looking at an upload', uploadName ? `Looked at your upload: ${uploadName}` : 'Looked at an upload', "Couldn't find that upload"]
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

/**
 * The messages as a client shows them, in order: the creator's words, Glendy's words, and each tool call as a step
 * (finish as its summary). A call is done or failed by its result, and `unanswered` without one. Tool results and
 * notes are Glendy's own bookkeeping and show only through the steps.
 */
export function messageViews(rows: (StoredMessage & { createdAt: Date })[], unanswered: StepStatus = 'queued'): ConversationMessageView[] {
  const results = new Map(rows.flatMap((r) => r.content.flatMap((m) => (m.role === 'tool' && m.toolCallId ? [[m.toolCallId, m] as const] : []))))
  let outlined = false
  const step = (id: string, name: string, facts: CallFacts): ConversationPart[] => {
    if (!isDraftTool(name)) return []
    if (name === 'finish') return facts.summary ? [{ type: 'text', text: facts.summary }] : []
    const result = results.get(id)
    const status: StepStatus = result ? (result.error !== undefined ? 'failed' : 'done') : unanswered
    const [doing, did, failed] = labels(name, facts, outlined, str(result?.metadata?.styleTitle), str(result?.metadata?.uploadName))
    if (name === 'set_outline' && status !== 'failed') outlined = true
    const label = status === 'done' ? did : status === 'failed' ? failed : doing
    return [{ type: 'step', id, tool: name, label, status, detail: name === 'write_slide' ? (facts.note ?? null) : null }]
  }
  const text = (t: string): ConversationPart[] => (t.trim() ? [{ type: 'text', text: t.trim() }] : [])
  const views: ConversationMessageView[] = []
  const show = (seq: number, role: ConversationMessageView['role'], createdAt: Date, parts: ConversationPart[]) => {
    if (parts.length) views.push({ seq, role, createdAt, parts })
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
  return views
}
