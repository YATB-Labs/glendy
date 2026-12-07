// Glendy on a board (docs/design/carousel-boards.md, "Board tools"), the parts that need no I/O: the system prompt, the
// tools, and the request for one model turn. Glendy reads the creator's message and starts a task per carousel they
// want with create_carousel, each drafting its carousel with the draft loop (./draft-agent.ts), and a task per carousel
// they tagged and want changed with edit_carousel, each editing it with the edit loop (./edit-agent.ts), and a task per
// slide they want versions of with vary_slide, which adds them as the slide's alternates with the same loop. The tasks
// run in parallel. The TURN Workflow (./turn-workflow.ts) runs one model turn per step.
import type { ContentPart, Tool } from '@tanstack/ai'
import type { CarouselListItem } from './carousels'
import { z } from 'zod'
import { CREATE_CAROUSEL, EDIT_CAROUSEL, VARY_SLIDE, type CreateTaskInput, type EditTaskInput, type VaryTaskInput } from '#/lib/carousel'
import { Aspect, MAX_ALTERNATES } from '#/lib/carousel-doc'
import { plural } from '#/lib/format'
import type { DraftRequest } from './ai'
import type { StoredMessage } from './chat'
import { draftRequest, FACTS_RULE, jsonSchema } from './draft-agent'
import type { BoardTags } from './refs'

/** Model turns a turn takes at most: one to start the carousels and one to say so, with room for a retry of a bad call. */
export const MAX_BOARD_TURNS = 6

export const BOARD_PROMPT = `You are Glendy, a creator's head of content. You work on a board: the creator's sources, videos they posted, which come first below, each under its own header, and the carousels made from them. A board can have no sources; then the creator's messages are all you have to go on. The creator talks to you here, and this chat holds everything said on the board so far. Answer the creator's newest message; you already answered the ones before it.

${FACTS_RULE} When the board has no sources and the creator's words give too little to make a carousel from, ask them what it should say instead of starting one.

When the creator asks for carousels, call ${CREATE_CAROUSEL} once for each carousel they want, all in one answer. Each call starts a designer who sees the board's sources, can look up the creator's styles, and writes the carousel. The designer never sees this chat, so the brief says everything the creator asked for that carousel, in their words where you can. When the creator names styles, make one carousel per style and give each its style's exact title from the creator's styles. Never start a carousel the creator didn't ask for.

The creator tags carousels and slides in a message; a line before their words, starting "Tagged:", names each one with its id. When they tag carousels or slides and ask for changes, call ${EDIT_CAROUSEL} once for each carousel to change, all in one answer: each tagged carousel, and the carousel of each tagged slide. Each call starts an editor who sees only that carousel and never this chat, so the brief names what to change in the creator's words where you can, and which slides, by slide id, when they tagged slides. Never edit a carousel the creator didn't tag or name.

When the creator asks for versions, variants, options or alternatives of a slide, usually one they tagged, call ${VARY_SLIDE} once for each such slide instead, with how many versions they asked for (2 when they don't say). Each call starts a designer who adds the versions next to the slide, as alternates the creator can pick from, and never sees this chat, so the brief says how the versions should differ, in the creator's words where you can.

Once you have started them, say so in one short line: the creator watches each carousel appear or change on the board. When the creator asks for something you can't do here yet, say so in one short line.`

/** create_carousel's input, which the task keeps as its input. */
export const CreateCarousel = z.object({
  brief: z.string().trim().describe('What the carousel is and everything the creator asked for it, for a designer who never sees this chat.'),
  style: z.string().trim().nullable().describe("The exact title of the creator's style it follows, or null to let the designer pick a look that fits the content."),
  aspect: Aspect.nullable().describe('The shape of its slides when the creator asked for one; null for the default, 4:5.'),
}) satisfies z.ZodType<CreateTaskInput>

/** edit_carousel's input, which the task keeps as its input. */
export const EditCarousel = z.object({
  carouselId: z.string().trim().describe("The carousel's id, from the Tagged line or the board's carousels."),
  brief: z.string().trim().describe('What to change, in the creator\'s words where you can, and which slides by slide id, for an editor who never sees this chat.'),
}) satisfies z.ZodType<EditTaskInput>

/** The most versions one vary_slide call makes. */
export const MAX_VARY = 4

/** vary_slide's input. The task keeps it with the slide id of the slot's selected slide. */
export const VarySlide = z.object({
  carouselId: z.string().trim().describe("The slide's carousel id, from the Tagged line."),
  slideId: z.string().trim().describe("The slide's id, from the Tagged line."),
  count: z.number().int().min(1).max(MAX_VARY).describe(`How many versions to make, from 1 to ${MAX_VARY}.`),
  brief: z.string().trim().describe("How the versions should differ, in the creator's words where you can, for a designer who never sees this chat."),
}) satisfies z.ZodType<VaryTaskInput>

export const BOARD_TOOLS: Tool[] = [
  {
    name: CREATE_CAROUSEL,
    description: "Starts a designer drafting a new carousel on the board, from the board's sources. Answers once it has started.",
    inputSchema: jsonSchema(CreateCarousel),
  },
  {
    name: EDIT_CAROUSEL,
    description: 'Starts an editor changing one drafted carousel on the board, as the brief asks. Answers once it has started.',
    inputSchema: jsonSchema(EditCarousel),
  },
  {
    name: VARY_SLIDE,
    description: "Starts a designer adding versions of one slide of a drafted carousel, as the slide's alternates. Answers once it has started.",
    inputSchema: jsonSchema(VarySlide),
  },
]

/** The draft's first message, from the task's input: Glendy's brief, and the style the draft finds by title. */
export const taskBrief = ({ brief, style }: CreateTaskInput) => (style ? `${brief}\n\nUse my style "${style}".` : brief)

/** A vary_slide call checked against the board: the task's input and the slide's place, or an error for Glendy. */
export type VaryTarget = { ok: true; input: VaryTaskInput; number: number; title: string } | { ok: false; text: string }

/**
 * Checks a vary_slide call against the board's tags: the slide is on a drafted carousel of this board, and its slot has
 * room for `count` more alternates. An alternate stands for its slot, so the task varies the slot's selected slide.
 */
export function varyTarget(tags: BoardTags, input: VaryTaskInput, reserved: ReadonlyMap<string, number> = new Map()): VaryTarget {
  const slide = tags.slides.get(input.slideId)
  const carousel = tags.carousels.get(input.carouselId)
  if (!carousel?.drafted) return { ok: false, text: `There is no drafted carousel with the id ${input.carouselId} on this board.` }
  if (slide?.carouselId !== input.carouselId) return { ok: false, text: `There is no slide with the id ${input.slideId} in that carousel.` }
  const slot = [...tags.slides].filter(([, s]) => s.carouselId === input.carouselId && s.index === slide.index)
  const selected = slot.find(([, s]) => !s.alternate)?.[0] ?? input.slideId
  // Versions an earlier call in the same answer already asked for take room too.
  const room = MAX_ALTERNATES - slot.filter(([, s]) => s.alternate).length - (reserved.get(selected) ?? 0)
  const number = slide.index + 1
  if (input.count > room) return { ok: false, text: `Slide ${number} has room for ${plural(room, 'more version')}, at most.` }
  return { ok: true, input: { ...input, slideId: selected }, number, title: carousel.title }
}

/** The vary task's first message: which slide, how many versions, and how to add them with the edit loop's ops. */
export const varyBrief = ({ input: { slideId, count, brief }, number, title }: Extract<VaryTarget, { ok: true }>) =>
  `Make ${count} new versions of slide ${number} of "${title}" (slide id ${slideId}): ${brief}

Add each version with its own slide.addAlternate op on slide id ${slideId}: a whole slide with a new slide id and new layer ids, without select, so the slide stays the one shown. Add exactly ${count}, in one apply_ops call, change nothing else, then call finish.`

const CAROUSEL_STATE: Record<CarouselListItem['status'], string> = { generating: 'drafting', draft: 'drafted', failed: "couldn't be written" }

/** The board's carousels as Glendy reads them, newest first: each one's id, title, whether it is drafted, and its slides. */
export function carouselsText(carousels: Pick<CarouselListItem, 'id' | 'title' | 'status' | 'slideCount'>[]) {
  if (carousels.length === 0) return 'The board has no carousels yet.'
  const listed = carousels.map((c) => ({ id: c.id, title: c.title || 'Untitled', state: CAROUSEL_STATE[c.status], slides: c.slideCount }))
  return `The carousels on the board now, newest first:\n${JSON.stringify(listed)}`
}

/**
 * The request for Glendy's next model turn on a board: the board prompt and tools, then the board's sources, then
 * `context` (the creator's styles and the board's carousels as they are now) before the board's first message, then
 * the board's chat up to this turn.
 */
export const boardRequest = (turnId: string, sources: ContentPart[], context: string[], history: StoredMessage[]): DraftRequest =>
  draftRequest(
    turnId,
    [...sources, ...context.map((content): ContentPart => ({ type: 'text', content }))],
    history,
    () => undefined,
    { systemPrompts: [BOARD_PROMPT], tools: BOARD_TOOLS },
  )
