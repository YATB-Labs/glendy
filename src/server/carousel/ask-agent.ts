// Glendy's chat in the editor, the parts that need no I/O (docs/design/slide-takes.md, "Asks from the editor"): a tool
// loop over every one of Glendy's tools (./tools.ts), the ones the MCP server lists, make_versions, which starts a
// round of takes on slides, and the draft's list_styles and get_style, whose reference images the chat sees. Every
// edit Glendy makes to a slide is a new version; use_version puts versions in the carousel. ./takes.ts runs the loop,
// one model turn per Workflow step.
import type { ModelMessage, Tool } from '@tanstack/ai'
import { z } from 'zod'
import type { Slide } from '#/lib/carousel-doc'
import type { DraftRequest } from './ai'
import type { StoredMessage, StoredModelMessage } from './conversations'
import { ASK_QUESTIONS_TOOL, jsonSchema, storedParts, TOOLS as DRAFT_TOOLS } from './draft-agent'
import { choicesText, conversationSoFar, slideWords, takeBrief, type PhotoChoices, type Turns } from './take-agent'
import { TOOLS } from './tools'

/** An ask's conversation, one per ask, so a retried step finds it. */
export const askConversationId = (askId: string) => `ask-${askId}`

/** Turns before the loop stops: enough to read, edit, check and answer. */
export const MAX_ASK_TURNS = 10

/** How often a use_version call looks again at versions still being written, and how long it waits for them. */
export const VERSION_POLL = '5 seconds'
export const VERSION_WAIT_MS = 10 * 60_000

export const MakeVersionsInput = z.object({
  slides: z
    .array(z.object({ slide: z.number().int().describe("The slide's number, from 1."), takes: z.array(takeBrief).min(1).max(6).describe('The versions to make of this slide.') }))
    .min(1)
    .describe('One entry for each slide to make versions of.'),
})

/** Fields the chat fills in itself: the carousel it is about, and a batch id per call, so a retried step applies it once. */
const FILLED = new Set(['carouselId', 'batchId'])
const shown = (input: z.ZodObject) => z.object(Object.fromEntries(Object.entries(input.shape).filter(([key]) => !FILLED.has(key))))

/** The draft's style tools, as the draft lists them. */
export const STYLE_TOOLS = DRAFT_TOOLS.filter((t) => t.name === 'list_styles' || t.name === 'get_style')

/** Tools exposed to Glendy's board chat: direct board slide creation/updates, main-slot linking, styles, and questions. */
const BOARD_TOOL_NAMES = new Set([
  'get_carousel',
  'read_transcript',
  'find_uploads',
  'create_board_slide',
  'update_board_slide',
  'set_main_slide',
  'edit_carousel',
  'undo_carousel',
  'redo_carousel',
  'remove_captions',
  'get_photo_edit',
])

/** Every board-native tool, plus the style tools and ask_questions. None has `execute`: the Workflow runs them. */
export const CHAT_TOOLS: Tool[] = [
  ...TOOLS.filter((t) => BOARD_TOOL_NAMES.has(t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(shown(t.input)) })),
  ...STYLE_TOOLS,
  ASK_QUESTIONS_TOOL,
]

export const ASK_SYSTEM = `You are Glendy, a carousel designer working with one creator on a freeform Figma-like board. The creator sees their Final Carousel strip at the top and a 2D freeform board of slides, draft frames, and loose elements below.

You have direct board tools:
- To brainstorm options, ideas, or brand-new slides, call create_board_slide to place new draft frames right onto the board (spread them out with x/y if creating several). The creator can then compare them all on the board and drag or link whichever one they want into the Final Carousel.
- To directly edit an existing Final slide, a Draft frame, or loose board elements ("bd_board000"), call update_board_slide with either full replacement layers or layer ops.
- To promote a Draft frame into a Final Carousel slot, swap it with an existing main slide, reorder main slides, or unlink one back to the board, call set_main_slide.
- To add/delete/reorder final slides, retitle the carousel, or change its aspect ratio, call edit_carousel. Use undo_carousel and redo_carousel to undo/redo changes.
- list_styles lists the creator's styles, and get_style reads one. When they ask for a style, look it up first and ask with ask_questions if ambiguous.
- ask_questions asks the creator short clarifying questions and waits for answers.
- Boxes in create_board_slide and update_board_slide use fractions: x and w are fractions of slide width, y of slide height, h of slide width.

When a tool answers with an error, fix the call and try again, or tell the creator what you could not do.

When you are done, answer the creator without tools, in one or two short, plain sentences saying what you created or updated on the board.`

export type AskContext = {
  turns: Turns
  slides: Slide[]
  /** The carousel as get_carousel reads it (./tools.ts). */
  view: { canvas: { width: number; height: number }; slides: unknown[] }
  photos: PhotoChoices
}

/** What the loop reads before the creator's words: the chat so far, the carousel, the transcript and the uploads. */
export function askContext(c: AskContext): string {
  const slides = c.slides.map((s, i) => `${i + 1}. ${slideWords(s)}`)
  return [
    ...conversationSoFar(c.turns),
    `The carousel's ${c.slides.length} slides, in order:\n${slides.join('\n')}`,
    `Its layers, slide by slide, back to front, with boxes in px on a ${c.view.canvas.width} × ${c.view.canvas.height} canvas:\n${JSON.stringify(c.view.slides)}`,
    ...choicesText(c.photos),
  ].join('\n\n')
}

/**
 * One turn of the loop: the context and the creator's words first, then every answer and tool result since, with each
 * image, such as get_style's references, as `image(key)` gives it.
 */
export function askRequest(askId: string, context: string, history: StoredMessage[], image: (key: string) => string | undefined): DraftRequest {
  const [request, ...rest] = history.flatMap((r) => r.content)
  const textParts = (content: StoredModelMessage['content']) => storedParts(content, image)
  const words = textParts(request.content)
  const messages: ModelMessage[] = [
    { ...request, content: [{ type: 'text', content: context }, ...(Array.isArray(words) ? words : words ? [{ type: 'text' as const, content: words }] : [])] },
    ...rest.map((m) => ({ ...m, content: textParts(m.content) })),
  ]
  return { threadId: askConversationId(askId), systemPrompts: [ASK_SYSTEM], tools: CHAT_TOOLS, messages }
}
