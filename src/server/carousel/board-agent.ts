// Glendy on a board (docs/design/carousel-boards.md, "Board tools"), the parts that need no I/O: the system prompt, the
// tools, and the request for one model turn. Glendy reads the creator's message and starts a task per carousel they
// want with create_carousel, each drafting its carousel with the draft loop (./draft-agent.ts), and a task per carousel
// they tagged and want changed with edit_carousel, each editing it with the edit loop (./edit-agent.ts). The tasks run
// in parallel. The TURN Workflow (./turn-workflow.ts) runs one model turn per step.
import type { ContentPart, Tool } from '@tanstack/ai'
import type { CarouselListItem } from './carousels'
import { z } from 'zod'
import { CREATE_CAROUSEL, EDIT_CAROUSEL, type CreateTaskInput, type EditTaskInput } from '#/lib/carousel'
import { Aspect } from '#/lib/carousel-doc'
import type { DraftRequest } from './ai'
import type { StoredMessage } from './chat'
import { draftRequest, jsonSchema } from './draft-agent'

/** Model turns a turn takes at most: one to start the carousels and one to say so, with room for a retry of a bad call. */
export const MAX_BOARD_TURNS = 6

export const BOARD_PROMPT = `You are Glendy, a creator's head of content. You work on a board: the creator's source video and the carousels made from it. The creator talks to you here, and this chat holds everything said on the board so far. Answer the creator's newest message; you already answered the ones before it.

When the creator asks for carousels, call ${CREATE_CAROUSEL} once for each carousel they want, all in one answer. Each call starts a designer who sees the video, can look up the creator's styles, and writes the carousel. The designer never sees this chat, so the brief says everything the creator asked for that carousel, in their words where you can. When the creator names styles, make one carousel per style and give each its style's exact title from the creator's styles. Never start a carousel the creator didn't ask for.

The creator tags carousels and slides in a message; a line before their words, starting "Tagged:", names each one with its id. When they tag carousels or slides and ask for changes, call ${EDIT_CAROUSEL} once for each carousel to change, all in one answer: each tagged carousel, and the carousel of each tagged slide. Each call starts an editor who sees only that carousel and never this chat, so the brief names what to change in the creator's words where you can, and which slides, by slide id, when they tagged slides. Never edit a carousel the creator didn't tag or name.

Once you have started them, say so in one short line: the creator watches each carousel appear or change on the board. When the creator asks for something you can't do here yet, say so in one short line.`

/** create_carousel's input, which the task keeps as its input. */
export const CreateCarousel = z.object({
  brief: z.string().trim().describe('What the carousel is and everything the creator asked for it, for a designer who never sees this chat.'),
  style: z.string().trim().nullable().describe("The exact title of the creator's style it follows, or null to let the designer pick a look that fits the video."),
  aspect: Aspect.nullable().describe('The shape of its slides when the creator asked for one; null for the default, 4:5.'),
}) satisfies z.ZodType<CreateTaskInput>

/** edit_carousel's input, which the task keeps as its input. */
export const EditCarousel = z.object({
  carouselId: z.string().trim().describe("The carousel's id, from the Tagged line or the board's carousels."),
  brief: z.string().trim().describe('What to change, in the creator\'s words where you can, and which slides by slide id, for an editor who never sees this chat.'),
}) satisfies z.ZodType<EditTaskInput>

export const BOARD_TOOLS: Tool[] = [
  {
    name: CREATE_CAROUSEL,
    description: 'Starts a designer drafting a new carousel on the board, from the video. Answers once it has started.',
    inputSchema: jsonSchema(CreateCarousel),
  },
  {
    name: EDIT_CAROUSEL,
    description: 'Starts an editor changing one drafted carousel on the board, as the brief asks. Answers once it has started.',
    inputSchema: jsonSchema(EditCarousel),
  },
]

/** The draft's first message, from the task's input: Glendy's brief, and the style the draft finds by title. */
export const taskBrief = ({ brief, style }: CreateTaskInput) => (style ? `${brief}\n\nUse my style "${style}".` : brief)

const CAROUSEL_STATE: Record<CarouselListItem['status'], string> = { generating: 'drafting', draft: 'drafted', failed: "couldn't be written" }

/** The board's carousels as Glendy reads them, newest first: each one's id, title, whether it is drafted, and its slides. */
export function carouselsText(carousels: Pick<CarouselListItem, 'id' | 'title' | 'status' | 'slideCount'>[]) {
  if (carousels.length === 0) return 'The board has no carousels yet.'
  const listed = carousels.map((c) => ({ id: c.id, title: c.title || 'Untitled', state: CAROUSEL_STATE[c.status], slides: c.slideCount }))
  return `The carousels on the board now, newest first:\n${JSON.stringify(listed)}`
}

/**
 * The request for Glendy's next model turn on a board: the board prompt and tools, then `context` (the creator's styles
 * and the board's carousels as they are now) before the board's first message, then the board's chat up to this turn.
 */
export const boardRequest = (turnId: string, context: string[], history: StoredMessage[]): DraftRequest =>
  draftRequest(
    turnId,
    context.map((content): ContentPart => ({ type: 'text', content })),
    history,
    () => undefined,
    { systemPrompts: [BOARD_PROMPT], tools: BOARD_TOOLS },
  )
