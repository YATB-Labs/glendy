// Glendy's chat in the editor, the parts that need no I/O: a tool loop over every shared board tool (./tools.ts)
// that the MCP server also lists, plus the draft's list_styles and get_style (whose reference images the chat sees)
// and ask_questions. ./takes.ts runs the loop, one model turn per Workflow step.
import type { ModelMessage, Tool } from '@tanstack/ai'
import { z } from 'zod'
import { brandKitPromptLine, type BrandKit } from '#/lib/brand-kit'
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

export const MakeVersionsInput = z.object({
  slides: z
    .array(z.object({ slide: z.number().int().describe("The slide's number, from 1."), takes: z.array(takeBrief).min(1).max(6).describe('The versions to make of this slide.') }))
    .min(1)
    .describe('One entry for each slide to make versions of.'),
})

/** Fields the chat does not ask for: it fills in the carousel it is about and a batch id per call (so a retried step applies once), and a kit is always its carousel's brand's. */
const FILLED = new Set(['carouselId', 'batchId', 'brandId'])
const shown = (input: z.ZodObject) => z.object(Object.fromEntries(Object.entries(input.shape).filter(([key]) => !FILLED.has(key))))

/** The draft's style tools, as the draft lists them. */
export const STYLE_TOOLS = DRAFT_TOOLS.filter((t) => t.name === 'list_styles' || t.name === 'get_style')

/** Every shared board tool from ./tools.ts, plus the style tools and ask_questions. None has `execute`: the Workflow runs them. */
export const CHAT_TOOLS: Tool[] = [
  ...TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(shown(t.input)) })),
  ...STYLE_TOOLS,
  ASK_QUESTIONS_TOOL,
]

export const ASK_SYSTEM = `You are Glendy, a carousel designer working with one creator on a freeform Figma-like board.
Terminology:
- A **slide** is a finalized entry in the Final Carousel strip at the top (Slide 1, Slide 2, ...). Slides can also be empty placeholders waiting for a frame.
- A **frame** is an item on the 2D board below. Some frames are currently used as Final Carousel slides; others sit unplaced on the board as explorations.

You have direct board tools:
- To brainstorm options, variations, or new concepts, call create_frame to place new frames directly onto the board (spread them out with x/y if creating several; pass background hex color when appropriate, or a starting layout). The creator can compare them on the board and use whichever frame they want as a Final Carousel slide.
- To directly edit any frame on the board (whether used as a slide or unplaced) or loose board elements ("bd_board000"), call update_frame with background color, full replacement layers, or layer ops. Besides layer.add/update/remove/move, ops include layer.copy (toSlideId, cut), layer.repeat (onto every slide), layers.align, layers.distribute, and, for html layers, html.setText and html.setColor using the texts and colors get_carousel shows.
- To use a board frame as a Final Carousel slide, swap it with an existing slide, reorder slides, remove a slide back to an unplaced frame, add/remove an empty slide, add a slide from a layout, or duplicate a frame, call set_carousel_slide.
- To delete frames, move frames on the board, retitle the carousel, or change its aspect ratio, call edit_carousel. Use undo_carousel and redo_carousel to undo/redo changes.
- To make a separate copy of the carousel (optionally at another aspect ratio such as 9:16, 1:1, or 4:5), call duplicate_carousel. It creates a new draft without changing the current one.
- To post the carousel, now or later, call list_post_targets, then schedule_post with a caption you write and the accounts, plus scheduledAt to post later. list_posts shows scheduled posts; reschedule_post and cancel_scheduled_post change them.
- list_styles lists the creator's styles, and get_style reads one. When they ask for a style, look it up first and ask with ask_questions if ambiguous.
- get_brand_kit reads the brand's colors and fonts, and update_brand_kit replaces them. Design with them, and save new ones when the creator asks.
- preview_frame renders a frame or slide as an image, so you can check how your work looks and keep refining it. get_upload and get_carousel_photo show an upload or photo the same way.
- upload_media saves an image from a public https URL into the creator's Uploads. Use the uploadId it returns in create_frame or update_frame.
- draft_caption writes a post caption for the carousel, from the slide numbers get_carousel shows or all of them. Give the creator the caption it returns.
- ask_questions asks the creator short clarifying questions and waits for answers.
- Boxes in create_frame and update_frame use fractions: x and w are fractions of frame width, y of frame height, h of frame width.
- Photo layers accept either an existing carousel photoId ("ph_...") or an uploadId from find_uploads, and support crop ({ zoom, cx, cy, rotation }), cornerRadius (0 to 0.5 of the shorter side), flipX/flipY, brightness/contrast/saturation (-1 to 1, 0 neutral), resize (w/h), and move/reparent across frames via ops.

When a tool answers with an error, fix the call and try again, or tell the creator what you could not do.

When you are done, answer the creator without tools, in one or two short, plain sentences saying what you created or updated on the board.`

export type AskContext = {
  turns: Turns
  slides: Slide[]
  /** The carousel as get_carousel reads it (./tools.ts). */
  view: { canvas: { width: number; height: number }; slides: unknown[]; slots?: (string | null)[]; frames?: unknown[]; looseLayers?: unknown[] }
  photos: PhotoChoices
  /** When the creator asked, so a time like "Friday at 9" has a date to count from. */
  askedAt: Date
  brandKit?: BrandKit
}

/** What the loop reads before the creator's words: the chat so far, the carousel, the board frames, the transcript and the uploads. */
export function askContext(c: AskContext): string {
  const slides = c.slides.map((s, i) => `${i + 1}. ${slideWords(s)}`)
  const parts = [
    ...conversationSoFar(c.turns),
    `The creator asked at ${c.askedAt.toISOString()} (UTC).`,
    `The Final Carousel's ${c.slides.length} slides, in order:\n${slides.join('\n')}`,
    `Final Carousel slides, back to front, with boxes in px on a ${c.view.canvas.width} × ${c.view.canvas.height} canvas:\n${JSON.stringify(c.view.slides)}`,
  ]
  if (c.view.slots) parts.push(`Final Carousel slots (null = empty slide):\n${JSON.stringify(c.view.slots)}`)
  if (c.view.frames?.length) parts.push(`Unplaced frames on the board:\n${JSON.stringify(c.view.frames)}`)
  if (c.view.looseLayers?.length) parts.push(`Loose elements on the open board ("bd_board000"):\n${JSON.stringify(c.view.looseLayers)}`)
  const brandLine = c.brandKit && brandKitPromptLine(c.brandKit)
  if (brandLine) parts.push(brandLine)
  return [...parts, ...choicesText(c.photos)].join('\n\n')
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
