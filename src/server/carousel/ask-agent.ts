// Glendy's chat in the editor, the parts that need no I/O: a tool loop over every shared board tool (./tools.ts)
// that the MCP server also lists, plus the draft's list_styles and ask_questions. ./takes.ts runs the loop, one model
// turn per Workflow step. Like an MCP client, the model starts from the creator's words and when they asked, and
// reads the board with the tools when it needs to.
import type { ModelMessage, Tool } from '@tanstack/ai'
import { z } from 'zod'
import type { DraftRequest } from './ai'
import type { StoredMessage } from './conversations'
import { ASK_QUESTIONS_TOOL, storedParts, TOOLS as DRAFT_TOOLS } from './draft-agent'
import { conversationSoFar, takeBrief, type Turns } from './take-agent'
import { TOOLS, toolInputSchema } from './tools'

/** An ask's conversation, one per ask, so a retried step finds it. */
export const askConversationId = (askId: string) => `ask-${askId}`

/** Turns before the loop stops: enough to read, edit, check and answer. */
export const MAX_ASK_TURNS = 50

export const MakeVersionsInput = z.object({
  slides: z
    .array(z.object({ slide: z.number().int().describe("The slide's number, from 1."), takes: z.array(takeBrief).min(1).max(6).describe('The versions to make of this slide.') }))
    .min(1)
    .describe('One entry for each slide to make versions of.'),
})

/** Fields the chat does not ask for: it fills in the carousel it is about and a batch id per call (so a retried step applies once), a kit is always its carousel's brand's, and a post is always the carousel, never uploaded files. */
export const FILLED = new Set(['carouselId', 'batchId', 'brandId', 'mediaIds'])

/** Reads the chat may point at another carousel of the brand, by carouselId. Every other tool works on the open carousel only. */
export const READS_ANY_CAROUSEL = new Set(['get_carousel', 'get_frame'])

function chatSchema(t: (typeof TOOLS)[number]) {
  if (!READS_ANY_CAROUSEL.has(t.name)) return toolInputSchema(t.input, FILLED)
  const schema = toolInputSchema(t.input, new Set(['batchId', 'brandId'])) as { properties?: Record<string, unknown>; required?: string[] }
  const carouselId = { type: 'string', minLength: 1, description: 'Another carousel of the brand to read, by id from list_carousels. Omit for this carousel.' }
  return { ...schema, properties: { ...schema.properties, carouselId }, required: (schema.required ?? []).filter((k) => k !== 'carouselId') }
}

/** Every shared board tool from ./tools.ts, with the schema MCP lists less FILLED, plus list_styles and ask_questions. None has `execute`: the Workflow runs them. */
export const CHAT_TOOLS: Tool[] = [
  ...TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: chatSchema(t) })),
  ...DRAFT_TOOLS.filter((t) => t.name === 'list_styles'),
  ASK_QUESTIONS_TOOL,
]

export const ASK_SYSTEM = `You are Glendy, a carousel designer working with one creator on their carousel's board, a freeform canvas like Figma.
A slide is an entry in the Final Carousel, the strip at the top, numbered from 1. A frame is anything on the board: some frames are slides, the others are explorations.
Your tools read and change the board as the creator does by hand. Read what you need before you change it: the creator may have edited the board since you last looked.
When the creator names another of their carousels, find it with list_carousels and read it with get_carousel or get_frame and its carouselId. You can only read other carousels; import_frames copies their frames into this one as they are.
When a tool answers with an error, fix the call and try again, or tell the creator what you could not do.
When you are done, answer without tools, in one or two short, plain sentences saying what you did.`

/**
 * The ask's first message: the chat before it, when the creator asked (so a time like "Friday at 9" has a date to
 * count from), and their words. Saved once, so every turn reads the same start.
 */
export const askOpening = (turns: Turns, askedAt: Date, text: string) =>
  [...conversationSoFar(turns), `The creator asked at ${askedAt.toISOString()} (UTC).`, text].map((content) => ({ type: 'text' as const, content }))

/** One turn of the loop: the ask's conversation as saved, with each image, such as get_style's references, as `image(key)` gives it. */
export function askRequest(askId: string, history: StoredMessage[], image: (key: string) => string | undefined): DraftRequest {
  const messages: ModelMessage[] = history.flatMap((r) => r.content).map((m) => ({ ...m, content: storedParts(m.content, image) }))
  return { threadId: askConversationId(askId), systemPrompts: [ASK_SYSTEM], tools: CHAT_TOOLS, messages }
}
