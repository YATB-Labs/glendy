// Glendy's chat in the editor, the parts that need no I/O (docs/design/slide-takes.md, "Asks from the editor"): a tool
// loop over every one of Glendy's tools (./tools.ts), the ones the MCP server lists, make_versions, which starts a
// round of takes on slides, the draft's list_styles and get_style, and restyle_carousel, which redraws every slide in
// one of the creator's styles. Every edit Glendy makes to a slide is a new version; use_version puts one in the
// carousel. ./takes.ts runs the loop, one model turn per Workflow step.
import type { ContentPart, ModelMessage, Tool } from '@tanstack/ai'
import { z } from 'zod'
import type { Slide } from '#/lib/carousel-doc'
import type { DraftRequest } from './ai'
import type { StoredMessage, StoredModelMessage } from './conversations'
import { ASK_QUESTIONS_TOOL, jsonSchema, TOOLS as DRAFT_TOOLS } from './draft-agent'
import { choicesText, conversationSoFar, NAMING, slideWords, takeBrief, type PhotoChoices, type Turns } from './take-agent'
import { TOOLS } from './tools'

/** An ask's conversation, one per ask, so a retried step finds it. */
export const askConversationId = (askId: string) => `ask-${askId}`

/** Turns before the loop stops: enough to read, edit, check and answer. */
export const MAX_ASK_TURNS = 10

/** How often the ask looks at a restyle's versions while they are written, and how long before it uses what is ready. */
export const RESTYLE_POLL = '5 seconds'
export const RESTYLE_WAIT_MS = 10 * 60_000

/** What a restyle asks of each slide's one version, named after the style. */
export const restyleDirection = (title: string) =>
  `Redraw this slide in the creator's style "${title}", shown above: take its fonts, colors, backgrounds, margins, how text sits on the slide, and its graphics and decorations from the references and instructions, never their content. Keep every word, number and photo, and the slide's meaning.`

export const MakeVersionsInput = z.object({
  slides: z
    .array(z.object({ slide: z.number().int().describe("The slide's number, from 1."), takes: z.array(takeBrief).min(1).max(6).describe('The versions to make of this slide.') }))
    .min(1)
    .describe('One entry for each slide to make versions of.'),
})

const MAKE_VERSIONS =
  "Starts a round of versions on each slide: other designs of the slide, written in the background, for the creator to compare and pick from. Use it for options, ideas or a redesign, not for a change the creator expects on the slide right away."

export const RestyleInput = z.object({
  style: z.string().min(1).describe('The style as the creator names it: its title, or its id from list_styles.'),
})

const RESTYLE =
  "Redraws the whole carousel in one of the creator's styles: one new version of every slide, written in that style in the background from the slide as it is, keeping its words, photos and meaning. Once they are written it puts every new version in the carousel as one change the creator can undo, and answers with the slides it restyled. A style that matches none of the creator's styles, or more than one, changes nothing and answers style_not_found or style_ambiguous with the titles that could fit."

const normal = (s: string) => s.normalize('NFKC').toLowerCase().replace(/["'“”‘’]/g, '').replace(/\s+/g, ' ').trim()

/**
 * The creator's style a name means: its id, else the one title equal to it, else the one title it contains or that
 * contains it, ignoring case, quotes and spaces. Never a guess: none, or more than one, is an error with the titles.
 */
export function matchStyle<S extends { id: string; title: string }>(styles: S[], name: string): { ok: true; style: S } | { ok: false; error: 'style_not_found' | 'style_ambiguous'; styles: string[] } {
  const wanted = normal(name)
  const fits = [
    styles.filter((s) => s.id === name.trim()),
    styles.filter((s) => normal(s.title) === wanted),
    styles.filter((s) => wanted !== '' && (normal(s.title).includes(wanted) || wanted.includes(normal(s.title)))),
  ].find((found) => found.length) ?? []
  if (fits.length === 1) return { ok: true, style: fits[0] }
  return fits.length ? { ok: false, error: 'style_ambiguous', styles: fits.map((s) => s.title) } : { ok: false, error: 'style_not_found', styles: styles.map((s) => s.title) }
}

/** Fields the chat fills in itself: the carousel it is about, and a batch id per call, so a retried step applies it once. */
const FILLED = new Set(['carouselId', 'batchId'])
const shown = (input: z.ZodObject) => z.object(Object.fromEntries(Object.entries(input.shape).filter(([key]) => !FILLED.has(key))))

/** The draft's style tools, as the draft lists them. */
export const STYLE_TOOLS = DRAFT_TOOLS.filter((t) => t.name === 'list_styles' || t.name === 'get_style')

/** Every tool a creator's actions have, then make_versions, the style tools, restyle_carousel and ask_questions. None has `execute`: the Workflow runs them. */
export const CHAT_TOOLS: Tool[] = [
  ...TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(shown(t.input)) })),
  { name: 'make_versions', description: MAKE_VERSIONS, inputSchema: jsonSchema(MakeVersionsInput) },
  ...STYLE_TOOLS,
  { name: 'restyle_carousel', description: RESTYLE, inputSchema: jsonSchema(RestyleInput) },
  ASK_QUESTIONS_TOOL,
]

export const ASK_SYSTEM = `You are Glendy, a carousel designer working for one creator. The creator is looking at their whole carousel in the editor and talks to you about it. You have the editor's tools: anything the creator can do to the carousel, you can do. The carousel, its layers, the video's transcript and the creator's newest uploads come first.

You never change what an existing slide shows in place. Every edit to a slide is a new version of it, and use_version puts a version in the carousel:
- For a precise change, use the editing tools: add, swap or take off a photo, move, resize, turn or fade a layer, zoom, pan or turn a photo inside its box, restack layers, change words or colors with edit_slide, take burned-in captions out of a photo. Each call makes one version and returns its takeId. To make several changes in one version, stack them: pass the takeId the last call returned as the next call's fromTakeId.
- For options, ideas, a new design or a redesign, call make_versions: a designer writes new versions in the background.
- list_styles lists the creator's styles, and get_style reads one. When they ask which styles they have, list them by title.
- To put the whole carousel in one of their styles (such as "update the carousel to fit my yatb style"), call restyle_carousel with the style's name as they say it. It makes a version of every slide in that style and puts them all in the carousel. When it answers style_not_found or style_ambiguous, change nothing and ask which style with ask_questions, offering the titles it gave. Never guess a style.
- ask_questions asks the creator short questions and waits for the answers.
- Add, delete or reorder slides, retitle the carousel or change its shape with edit_carousel. undo_carousel and redo_carousel undo and redo changes to the carousel.
- A photo comes from a moment of the video ("frame:<ms>": pick the moment from the transcript, at the line that says what the creator means), an upload ("upload:<id>") or a photo already on a slide ("photo:<id>"). Boxes are px on the canvas. A full-bleed photo is the whole canvas.

Which slides:
- A number names a slide: "slide 1", "slides 1 and 3", "the 2nd slide".
- "The hook" or "the cover" is slide 1, and "the last slide" is the last one.
- A slide can be named by what it says, such as "the stats slide", when exactly one slide fits.
- When you cannot tell which slide they mean, or more than one fits, change nothing and ask which slide with ask_questions. Never guess.
- When they ask for versions of every slide at once, say you can do one slide at a time and ask which to start with. A restyle in one of their styles is the exception: restyle_carousel does every slide.

How many versions of each slide:
- The number the creator asks for.
- When they ask for one specific change as versions (such as "a light-mode version"), exactly 1.
- When the ask is open and names no number (such as "new ideas for slide 2"), 3.
- Never more than 6 for a slide.

${NAMING}

When a tool answers with an error, fix the call and try again, or tell the creator what you could not do.

When you are done, answer the creator without tools, in one or two short, plain sentences that say what you made, such as "Made a version of slide 2 with the dashboard frame." or "One light-mode version of slide 1 coming up." When you used a version, say so, such as "Slide 2 now uses Dashboard frame." When you restyled the carousel, say what changed in lowercase, such as "restyled all 7 slides in yatb.", and name any slide it could not restyle. When they are not asking for a change (such as "thanks"), just answer.`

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

const NO_IMAGE = '[An image. The chat shows no images.]'

/** A stored message's text: the chat sends no images, so get_style's reference images are each a line saying so. */
const textParts = (content: StoredModelMessage['content']): ModelMessage['content'] =>
  Array.isArray(content) ? content.map((p): ContentPart => (p.type === 'text' ? p : { type: 'text', content: NO_IMAGE })) : content

/** One turn of the loop: the context and the creator's words first, then every answer and tool result since. */
export function askRequest(askId: string, context: string, history: StoredMessage[]): DraftRequest {
  const [request, ...rest] = history.flatMap((r) => r.content)
  const words = textParts(request.content)
  const messages: ModelMessage[] = [
    { ...request, content: [{ type: 'text', content: context }, ...(Array.isArray(words) ? words : words ? [{ type: 'text' as const, content: words }] : [])] },
    ...rest.map((m) => ({ ...m, content: textParts(m.content) })),
  ]
  return { threadId: askConversationId(askId), systemPrompts: [ASK_SYSTEM], tools: CHAT_TOOLS, messages }
}
