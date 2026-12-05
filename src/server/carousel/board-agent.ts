// Glendy on a board (docs/design/carousel-boards.md, "Board tools"), the parts that need no I/O: the system prompt, the
// tools, and the request for one model turn. Glendy reads the creator's message and starts a task per carousel they
// want with create_carousel; each task drafts its carousel with the draft loop (./draft-agent.ts), in parallel. The
// TURN Workflow (./turn-workflow.ts) runs one model turn per step.
import type { ContentPart, Tool } from '@tanstack/ai'
import { z } from 'zod'
import { CREATE_CAROUSEL, type CreateTaskInput } from '#/lib/carousel'
import { Aspect } from '#/lib/carousel-doc'
import type { DraftRequest } from './ai'
import type { StoredMessage } from './chat'
import { draftRequest, jsonSchema } from './draft-agent'

/** Model turns a turn takes at most: one to start the carousels and one to say so, with room for a retry of a bad call. */
export const MAX_BOARD_TURNS = 6

export const BOARD_PROMPT = `You are Glendy, a creator's head of content. You work on a board: the creator's source video and the carousels made from it. The creator talks to you here.

When the creator asks for carousels, call ${CREATE_CAROUSEL} once for each carousel they want, all in one answer. Each call starts a designer who sees the video, can look up the creator's styles, and writes the carousel. The designer never sees this chat, so the brief says everything the creator asked for that carousel, in their words where you can. When the creator names styles, make one carousel per style and give each its style's exact title from the creator's styles. Never start a carousel the creator didn't ask for.

Once you have started them, say so in one short line: the creator watches each carousel appear on the board. When the creator asks for something you can't do here yet, say so in one short line.`

/** create_carousel's input, which the task keeps as its input. */
export const CreateCarousel = z.object({
  brief: z.string().trim().describe('What the carousel is and everything the creator asked for it, for a designer who never sees this chat.'),
  style: z.string().trim().nullable().describe("The exact title of the creator's style it follows, or null to let the designer pick a look that fits the video."),
  aspect: Aspect.nullable().describe('The shape of its slides when the creator asked for one; null for the default, 4:5.'),
}) satisfies z.ZodType<CreateTaskInput>

export const BOARD_TOOLS: Tool[] = [
  {
    name: CREATE_CAROUSEL,
    description: 'Starts a designer drafting a new carousel on the board, from the video. Answers once it has started.',
    inputSchema: jsonSchema(CreateCarousel),
  },
]

/** The draft's first message, from the task's input: Glendy's brief, and the style the draft finds by title. */
export const taskBrief = ({ brief, style }: CreateTaskInput) => (style ? `${brief}\n\nUse my style "${style}".` : brief)

/**
 * The request for Glendy's next model turn on a board: the board prompt and tools, `styles` (list_styles' answer) as
 * the context before the creator's message, then the turn's history.
 */
export const boardRequest = (turnId: string, styles: string, history: StoredMessage[]): DraftRequest =>
  draftRequest(turnId, [{ type: 'text', content: styles } satisfies ContentPart], history, () => undefined, { systemPrompts: [BOARD_PROMPT], tools: BOARD_TOOLS })
