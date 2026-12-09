// Slide takes, the parts that need no I/O (docs/design/slide-takes.md): the plan, write and check tools, their
// prompts, the request each call sends, and the model's layers turned into a slide. ./takes.ts runs the calls.
import { z } from 'zod'
import { ASPECT_RATIO, clamp, DESIGN_WIDTH, MAX_LAYERS, MAX_ZOOM, round, type Aspect, type Layer, type Slide } from '#/lib/carousel-doc'
import type { RawPlan } from '#/lib/takes'
import type { ToolContent } from './ai'
import { EDIT_INPUTS, EDIT_TOOLS, type EditCall } from './agent-edits'
import { buildLayer, completeItems, jsonSchema, layerInput, SLIDE_RULES, type PhotoLookup } from './draft-agent'

const takeLayer = layerInput.extend({
  keep: z
    .string()
    .nullable()
    .describe("A layer id of the slide you start from, to keep that layer as it is and only move or resize it, or change a kept photo's crop or opacity; its html is then ignored, so send an empty string. Null for a layer you draw."),
})

const takeBrief = z.object({
  name: z.string().describe('Two or three words that tell this version apart, such as "Big number" or "Myth vs fact".'),
  direction: z.string().describe('What the designer should do, in a sentence or two: the layout, the emphasis, the change asked for.'),
})

const RawPlanSchema = z.object({
  reply: z.string().describe('What you say back to the creator: one or two short, plain sentences.'),
  groups: z
    .array(
      z.object({
        parent: z.number().int().describe('The number of the version to start from, as listed.'),
        takes: z
          .array(takeBrief)
          .describe('The versions to make from this parent.'),
      }),
    )
    .describe('One entry for each parent you make versions from. Empty when the creator is not asking for a design.'),
}) satisfies z.ZodType<RawPlan>

// One call of an edit tool. A union of objects, so each call's input has exactly its tool's fields.
const EditCallSchema = z.union(EDIT_TOOLS.map((name) => z.object({ tool: z.enum([name]), input: EDIT_INPUTS[name] }))) as unknown as z.ZodType<EditCall>

const AskPlanSchema = z.object({
  reply: z.string().describe('What you say back to the creator: one or two short, plain sentences. When you cannot tell which slide they mean, the question that asks.'),
  edits: z
    .array(EditCallSchema)
    .describe('Changes made straight to the carousel, in order, as one change the creator can undo. Empty when you make versions instead, or change nothing.'),
  slides: z
    .array(z.object({ slide: z.number().int().describe('The number of the slide to make versions of, as listed.'), takes: z.array(takeBrief).describe('The versions to make of this slide.') }))
    .describe('One entry for each slide the creator means. Empty when you cannot tell which slide, or they are not asking for a design.'),
})

export type RawAskPlan = z.infer<typeof AskPlanSchema>

const WriteSchema = z.object({ layers: z.array(takeLayer).describe('Back to front. The first is usually a full-bleed background.') })
const CheckSchema = z.object({
  problem: z.string().nullable().describe('What is wrong, in a few words, or null when the slide looks right.'),
  layers: z.array(takeLayer).nullable().describe('The whole slide rewritten to fix the problem, back to front, or null when it looks right.'),
})

export type TakeLayers = z.infer<typeof WriteSchema>['layers']

/** The layers of a write_take input as it streams that are complete and valid, back to front. */
export const streamedLayers = (input: unknown): TakeLayers =>
  completeItems((input as { layers?: unknown } | null | undefined)?.layers, false).flatMap((l) => {
    const parsed = takeLayer.safeParse(l)
    return parsed.success ? [parsed.data] : []
  })

export const PLAN_TOOL = {
  tool: { name: 'plan_takes', description: 'Answers the creator and plans the versions to make, if any.', input_schema: jsonSchema(RawPlanSchema) },
  schema: RawPlanSchema,
}
export const ASK_TOOL = {
  tool: { name: 'plan_slides', description: 'Answers the creator and plans the versions to make of each slide they mean, if any.', input_schema: jsonSchema(AskPlanSchema) },
  schema: AskPlanSchema,
}
export const WRITE_TOOL = { tool: { name: 'write_take', description: 'Writes the version as layers of HTML.', input_schema: jsonSchema(WriteSchema) }, schema: WriteSchema }
export const CHECK_TOOL = {
  tool: { name: 'check_take', description: 'Says whether the rendered version looks right, and rewrites it when it does not.', input_schema: jsonSchema(CheckSchema) },
  schema: CheckSchema,
}

const COUNT_RULES = `How many takes:
- Make the number of takes the creator asks for, for each parent.
- When they refine one version with a specific change (such as "make the number bigger" or "make the 1 smaller"), make exactly 1.
- When the ask is open and names no number (such as "show me new versions"), make 3 for each parent.
- Never more than 6 for a parent.
- When they are not asking for a design (such as "thanks"), make none and just answer.`

const NAMING = `Give each version a short name, two or three words, different from the names already used, and a direction the designer can follow without seeing the others. Versions from one parent should differ from each other: another layout, emphasis or treatment, not the same slide with another color. Keep the slide's words and meaning unless the creator asks to change them. Never invent facts or numbers.`

export const PLAN_SYSTEM = `You are Glendy, a carousel designer working for one creator. The creator is looking at one slide of their carousel and talks to you about it. Mostly they ask for versions: other designs of the slide, to pick from. Answer with plan_takes: what you say back, and the versions to make from each starting version (its parent).

${COUNT_RULES}

${NAMING} A version can show a photo: when the creator asks for one, or a moment of the video would make the slide, say in its direction which frame (its ms, from the transcript) or upload (its id) to use, and where. The reply is one or two plain sentences that say what you are making.`

export const ASK_SYSTEM = `You are Glendy, a carousel designer working for one creator. The creator is looking at their whole carousel and talks to you about it. When they ask to change a slide, you make versions of it: other designs of the slide, to pick from. Answer with plan_slides: what you say back, and the versions to make of each slide they mean.

Which slides:
- A number names a slide: "slide 1", "slides 1 and 3", "the 2nd slide".
- "The hook" or "the cover" is slide 1, and "the last slide" is the last one.
- A slide can be named by what it says, such as "the stats slide", when exactly one slide fits.
- When you cannot tell which slide they mean, or more than one fits, make no versions and ask which slide in the reply. Never guess.
- When they ask to change every slide at once, make no versions, and say you can do one slide at a time and ask which to start with.

How many versions of each slide:
- The number the creator asks for.
- When they ask for one specific change (such as "make it light mode" or "make the number bigger"), exactly 1.
- When the ask is open and names no number (such as "new ideas for slide 2"), 3.
- Never more than 6 for a slide.
- When they are not asking for a design (such as "thanks"), none: just answer.

${NAMING} The reply is one or two plain sentences that say what you are making and on which slides, such as "One light-mode version of slide 1."

Edit or make versions:
- When the creator asks for a change they expect to see on the slide right away, make it yourself with edits instead of versions: add, swap or take off a photo, move, resize or turn a layer, fade it, or zoom, pan or turn a photo inside its box. "Put the frame where I show the dashboard on slide 2", "zoom into the photo", "make the photo see-through" and "move the photo to the top" are edits.
- When they ask for options, ideas, a new design or a redesign, or say versions or takes, make versions. A version can use photos too: say in its direction which frame (its ms) or upload (its id) to use, and where.
- When the ask is both, do both. Never edit and make versions of the same slide in one answer.
- Edits name slides and layers by their ids above, and boxes in px on the canvas. A photo comes from a moment of the video ("frame:<ms>": pick the moment from the transcript, at the line that says what the creator means), an upload ("upload:<id>") or a photo already on a slide ("photo:<id>"). Keep a photo the size the slide needs; a full-bleed photo is the whole canvas.
- The reply says what you changed, such as "Added the dashboard frame to slide 2." The creator can undo it in one step.`

export const WRITE_SYSTEM = `You are Glendy, a carousel designer. You write one version: a new design of one slide of a creator's carousel, from the slide you start from and a direction. Keep the slide's words, numbers and meaning unless the direction says otherwise. Change the design. Match the look of the slide you start from (its fonts and colors) unless the direction asks for another.

${SLIDE_RULES}

# Keeping layers

Each layer of the slide you start from has an id. To keep a layer as it is, such as a photo or the creator's own text, and only move or resize it, set keep to its id and html to an empty string. Always keep the layers that hold a photo; you can still zoom or pan a kept photo with crop, or fade it with opacity. Every layer you draw has keep null. To add a photo, draw a photo layer with the frame ("frame:<ms>") or upload ("upload:<id>") the direction names.`

/** The words in a piece of markup, its tags gone. */
export const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The words on a slide, for the plan: what each layer says, in order. */
export const slideWords = (slide: Slide) =>
  slide.layers
    .map((l) => (l.type === 'html' ? textOf(l.html) : l.type === 'text' ? l.text : ''))
    .filter(Boolean)
    .join(' / ')
    .slice(0, 600) || '(no words)'

const height = (aspect: Aspect) => DESIGN_WIDTH / ASPECT_RATIO[aspect]
const px = (n: number) => Math.round(n)

/** A slide's layers as the model writes them: boxes in px with their ids, back to front. */
export function layersToPx(slide: Slide, aspect: Aspect): string {
  const h = height(aspect)
  const layers = slide.layers.map((l) => {
    const box = { id: l.id, left: px(l.x * DESIGN_WIDTH), top: px(l.y * h), width: px(l.w * DESIGN_WIDTH) }
    if (l.type === 'html') return { ...box, height: px(l.h * DESIGN_WIDTH), name: l.name, html: l.html }
    if (l.type === 'photo') return { ...box, height: px(l.h * DESIGN_WIDTH), name: 'Photo', photoId: l.photoId, crop: l.crop, opacity: l.opacity }
    if (l.type === 'shape') return { ...box, height: px(l.h * DESIGN_WIDTH), name: 'Shape', html: `<div style="width:100%;height:100%;background:${l.fill}${l.shape === 'ellipse' ? ';border-radius:50%' : ''}"></div>` }
    return { ...box, name: 'Text', text: l.text, fontSize: px(l.size * DESIGN_WIDTH), color: l.color }
  })
  return JSON.stringify(layers)
}

const image = (jpeg: Uint8Array): ToolContent => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(jpeg).toString('base64') } })

/** The carousel's earlier turns, oldest first. */
type Turns = { text: string; reply: string | null }[]

/** The last ten turns as the request's first block, or none before the first turn. */
const conversationSoFar = (turns: Turns) => {
  const earlier = turns.slice(-10).map((t) => `Creator: ${t.text}\nGlendy: ${t.reply ?? '(no answer)'}`)
  return earlier.length ? [`The conversation so far:\n${earlier.join('\n\n')}`] : []
}

/** What a version can show besides code: the video's transcript, to find a frame's moment, and the creator's uploads. */
export type PhotoChoices = { lines: { startMs: number; endMs: number; text: string }[]; uploads: { uploadId: string; name: string }[] }

const choicesText = (c: PhotoChoices) => [`The video's transcript:\n${JSON.stringify(c.lines)}`, `The creator's uploaded photos:\n${JSON.stringify(c.uploads)}`]

export type PlanContext = {
  turns: Turns
  slideNumber: number
  slideCount: number
  parents: { name: string; slide: Slide }[]
  ask: string
  photos: PhotoChoices
}

export function planContent(c: PlanContext): ToolContent[] {
  const parents = c.parents.map((p, i) => `${i + 1}. "${p.name}": ${slideWords(p.slide)}`)
  return [
    {
      type: 'text',
      text: [
        ...conversationSoFar(c.turns),
        `This is slide ${c.slideNumber} of ${c.slideCount}. The versions to start from:\n${parents.join('\n')}`,
        ...choicesText(c.photos),
        `The creator says: ${c.ask}`,
      ].join('\n\n'),
    },
  ]
}

export type AskContext = {
  turns: Turns
  slides: Slide[]
  ask: string
  /** The carousel as get_carousel reads it (./tools.ts), for edits. */
  view: { canvas: { width: number; height: number }; slides: unknown[] }
  photos: PhotoChoices
}

export function askContent(c: AskContext): ToolContent[] {
  const slides = c.slides.map((s, i) => `${i + 1}. ${slideWords(s)}`)
  return [
    {
      type: 'text',
      text: [
        ...conversationSoFar(c.turns),
        `The carousel's ${c.slides.length} slides, in order:\n${slides.join('\n')}`,
        `Its layers, slide by slide, back to front, with boxes in px on a ${c.view.canvas.width} × ${c.view.canvas.height} canvas:\n${JSON.stringify(c.view.slides)}`,
        ...choicesText(c.photos),
        `The creator says: ${c.ask}`,
      ].join('\n\n'),
    },
  ]
}

export type WriteContext = { aspect: Aspect; parent: Slide; parentImage: Uint8Array | null; ask: string; name: string; direction: string; siblings: string[] }

export function writeContent(c: WriteContext): ToolContent[] {
  return [
    { type: 'text', text: `The canvas is ${DESIGN_WIDTH} px wide and ${height(c.aspect)} px tall (${c.aspect}).` },
    ...(c.parentImage ? [{ type: 'text', text: 'The slide you start from looks like this:' } as const, image(c.parentImage)] : []),
    { type: 'text', text: `Its layers, back to front:\n${layersToPx(c.parent, c.aspect)}` },
    {
      type: 'text',
      text: [
        `The creator asked: ${c.ask}`,
        `Write the version "${c.name}": ${c.direction}`,
        ...(c.siblings.length ? [`The other versions of this round are ${c.siblings.map((s) => `"${s}"`).join(', ')}. Make this one different from them.`] : []),
      ].join('\n'),
    },
  ]
}

export function checkContent(aspect: Aspect, written: Slide, render: Uint8Array): ToolContent[] {
  return [
    { type: 'text', text: `You wrote this version on a ${DESIGN_WIDTH} × ${height(aspect)} px canvas. This is how it renders:` },
    image(render),
    { type: 'text', text: `Its layers, back to front:\n${layersToPx(written, aspect)}` },
    {
      type: 'text',
      text: 'Look hard at the picture. If text overflows or is clipped, layers collide, text sits within 60 px of an edge or is too small to read on a phone, say what is wrong and rewrite the whole slide; keep refers to the layer ids above. Otherwise answer null for both.',
    },
  ]
}

/**
 * The model's layers as a take of `base`: a layer with `keep` is that layer of `base`, moved to the new box; every
 * other layer is drawn (sanitized, no images, ids from `seed`), or a photo layer when `photos` found the photo it names. The slide keeps `base`'s id and photo, and every photo
 * layer: one the model left out goes back at its place in the stack, as it was.
 */
export function buildTake(base: Slide, layers: TakeLayers, aspect: Aspect, seed: string, photos?: PhotoLookup): Slide {
  const h = height(aspect)
  const kept = new Map(base.layers.map((l) => [l.id, l]))
  const built = layers.slice(0, MAX_LAYERS).flatMap((l, i): Layer[] => {
    const from = l.keep ? kept.get(l.keep) : undefined
    if (from) {
      kept.delete(from.id)
      const w = clamp(l.width, 1, DESIGN_WIDTH)
      const lh = clamp(l.height, 1, h)
      const box = { x: round(clamp(l.left, 0, DESIGN_WIDTH - w) / DESIGN_WIDTH), y: round(clamp(l.top, 0, h - lh) / h), w: round(w / DESIGN_WIDTH) }
      const look = {
        ...(typeof l.opacity === 'number' && { opacity: clamp(l.opacity) }),
        ...(from.type === 'photo' && l.crop && { crop: { zoom: clamp(l.crop.zoom, 1, MAX_ZOOM), cx: clamp(l.crop.cx), cy: clamp(l.crop.cy), rotation: clamp(l.crop.rotation, -180, 180) } }),
      }
      return [from.type === 'text' ? { ...from, ...box, ...look } : { ...from, ...box, h: round(lh / DESIGN_WIDTH), ...look }]
    }
    const drawn = l.keep || (!l.photo && !l.html.trim()) ? null : buildLayer(l, i, seed, h, undefined, photos)
    return drawn ? [drawn] : []
  })
  base.layers.forEach((l, i) => {
    if (l.type === 'photo' && kept.has(l.id)) built.splice(Math.min(i, built.length), 0, l)
  })
  return { id: base.id, layers: built.slice(0, MAX_LAYERS) }
}
