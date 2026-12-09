// Glendy's chat in the editor, the parts that need no I/O (docs/design/slide-takes.md, "Asks from the editor"): a tool
// loop over every one of Glendy's tools (./tools.ts), the ones the MCP server lists, and make_versions, which starts a
// round of takes on slides. ./takes.ts runs the loop, one model turn per Workflow step.
import type { ContentPart, ModelMessage, Tool } from '@tanstack/ai'
import { z } from 'zod'
import type { Slide } from '#/lib/carousel-doc'
import type { DraftRequest } from './ai'
import type { StoredMessage, StoredModelMessage } from './conversations'
import { jsonSchema } from './draft-agent'
import { choicesText, conversationSoFar, NAMING, slideWords, takeBrief, type PhotoChoices, type Turns } from './take-agent'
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

const MAKE_VERSIONS =
  "Starts a round of versions on each slide: other designs of the slide, written in the background, for the creator to compare and pick from. Use it for options, ideas or a redesign, not for a change the creator expects on the slide right away."

/** Fields the chat fills in itself: the carousel it is about, and a batch id per call, so a retried step applies it once. */
const FILLED = new Set(['carouselId', 'batchId'])
const shown = (input: z.ZodObject) => z.object(Object.fromEntries(Object.entries(input.shape).filter(([key]) => !FILLED.has(key))))

/** Every tool a creator's actions have, then make_versions. None has `execute`: the Workflow runs them. */
export const CHAT_TOOLS: Tool[] = [
  ...TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(shown(t.input)) })),
  { name: 'make_versions', description: MAKE_VERSIONS, inputSchema: jsonSchema(MakeVersionsInput) },
]

export const ASK_SYSTEM = `You are Glendy, a carousel designer working for one creator. The creator is looking at their whole carousel in the editor and talks to you about it. You have the editor's tools: anything the creator can do to the carousel, you can do. The carousel, its layers, the video's transcript and the creator's newest uploads come first. Read the carousel again with get_carousel when you need it as it is after your changes.

Change it yourself, or make versions:
- When the creator asks for a change they expect to see on the slide right away, make it yourself with the tools: add, swap or take off a photo, move, resize, turn or fade a layer, zoom, pan or turn a photo inside its box, restack layers, change words, take burned-in captions out of a photo, undo. "Put the frame where I show the dashboard on slide 2", "zoom into the photo" and "make the photo see-through" are changes. Make every change to one layer in one call when you can: the creator undoes each call on its own.
- When they ask for options, ideas, a new design or a redesign, or say versions or takes, call make_versions. A version can use photos too: say in its direction which frame (its ms) or upload (its id) to use, and where.
- When the ask is both, do both, but never change a slide and make versions of it in one answer.
- A photo comes from a moment of the video ("frame:<ms>": pick the moment from the transcript, at the line that says what the creator means), an upload ("upload:<id>") or a photo already on a slide ("photo:<id>"). Boxes are px on the canvas. A full-bleed photo is the whole canvas.

Which slides:
- A number names a slide: "slide 1", "slides 1 and 3", "the 2nd slide".
- "The hook" or "the cover" is slide 1, and "the last slide" is the last one.
- A slide can be named by what it says, such as "the stats slide", when exactly one slide fits.
- When you cannot tell which slide they mean, or more than one fits, change nothing and ask which slide. Never guess.
- When they ask for versions of every slide at once, say you can do one slide at a time and ask which to start with.

How many versions of each slide:
- The number the creator asks for.
- When they ask for one specific change as versions (such as "a light-mode version"), exactly 1.
- When the ask is open and names no number (such as "new ideas for slide 2"), 3.
- Never more than 6 for a slide.

${NAMING}

When a tool answers with an error, fix the call and try again, or tell the creator what you could not do.

When you are done, answer the creator without tools, in one or two short, plain sentences that say what you changed or are making, such as "Added the dashboard frame to slide 2." or "One light-mode version of slide 1." When they are not asking for a change (such as "thanks"), just answer.`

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

/** A stored message's text: the chat's tools answer in words, never images. */
const textParts = (content: StoredModelMessage['content']): ModelMessage['content'] =>
  Array.isArray(content) ? content.filter((p): p is ContentPart & { type: 'text' } => p.type === 'text') : content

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
