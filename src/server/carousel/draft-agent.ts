// Glendy's draft loop, the parts that need no I/O (docs/design/carousel-editor.md, "How the draft is written"): the
// system prompt, the tools, what a tool call does to the draft, the draft rebuilt from the conversation, and the
// conversation trimmed for the next request. The CAROUSEL Workflow (./carousel-workflow.ts) runs one turn per step.
import type { ContentPart, JSONSchema, ModelMessage, TextPart, Tool } from '@tanstack/ai'
import { z } from 'zod'
import { DRAFT_TOOLS, isActive, type DraftPlan, type DraftTool, type SlideStatus } from '#/lib/carousel'
import { ASPECT_RATIO, clamp, DESIGN_WIDTH, MAX_DOC_BYTES, MAX_HTML, MAX_LAYERS, type Aspect, type HtmlLayer, type Slide } from '#/lib/carousel-doc'
import { FONTS } from '#/lib/fonts'
import type { StyleListItem, StyleSnapshot } from '#/server/styles/styles'
import type { DraftInput, DraftRequest } from './ai'
import { toolCalls, type StoredImage, type StoredMessage, type StoredModelMessage, type ToolCall } from './conversations'
import { sanitizeHtml } from './html'

export const MAX_TURNS = 40
export const MAX_SLIDE_TURNS = 8
/** How many times one slide can go to a slide designer: its first design and two revisions. */
export const MAX_ROUNDS = 3
export const MAX_DRAFT_SLIDES = 8
export const MAX_RENDERS_PER_SLIDE = 3
export const MAX_FRAME_VIEWS = 10
export const MAX_SHEETS = 3
// Older frames the model viewed go out of the request as a line of text.
const KEPT_FRAME_VIEWS = 3
// A slide's share of the document, so a full draft always fits.
const MAX_SLIDE_BYTES = Math.floor(MAX_DOC_BYTES / (MAX_DRAFT_SLIDES + 1))

/** A generic person, for the slot where a photo of the creator goes later. Never a picture of a real person. */
export const PERSON_SVG =
  '<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMax meet" width="100%" height="100%"><rect width="100" height="100" rx="8" fill="#94a3b8" fill-opacity="0.35"></rect><circle cx="50" cy="38" r="18" fill="#e2e8f0"></circle><path d="M14 100c3-24 18-37 36-37s33 13 36 37z" fill="#e2e8f0"></path></svg>'

const FIND_STYLE = `Find the style. If the creator names one of their styles, call list_styles, pick the one whose title matches the name, and call get_style with its id. Look at every reference carousel and read the style instructions. Before you call set_outline, describe the look to yourself in a few short lines: the type (pick the closest fonts from the allowed list), colors, backgrounds, margins, how text sits on a slide, the graphics and decorations, and how layouts change from slide to slide. If they name no style, fetch none: pick a clean, bold look that suits the video.`
const READ = `Read the transcript. It is the content. The storyboard sheets show what the video looks like, such as an app on screen or a setting; use them for context. Every word, fact and number on the slides comes from the video, never from the references. Never invent facts, numbers, names or quotes.`
const OUTLINE = `Plan the story with set_outline before you build anything: a scroll-stopping hook, 3 to 6 beats, and a closer (the takeaway, or a reason to follow or save). Usually 5 to ${MAX_DRAFT_SLIDES} slides. For each slide give its idea, its layout in a few words, and its content: the exact lines and numbers that go on it, short and punchy, lines a reader takes in at a glance, not sentences lifted from the transcript. Give the look as design tokens a designer could follow without seeing the other slides: the fonts, a type scale, a color for each role, the margin, the background treatment and the rules for decorations.`
const CHECK = `look hard at the picture. Check for text that overflows its box or is clipped, layers that collide, low contrast, misalignment, awkward empty space, text too small to read on a phone, and anything that does not look like the references. If something is off, fix it with write_slide (say what you fixed in note) and render again. Render a slide at most ${MAX_RENDERS_PER_SLIDE} times, then move on.`
const COMPARE = `call render_carousel and compare the slides side by side: the margins, the type sizes, the colors, and whether the layouts vary.`
const FINISH = `When the carousel is good, call finish with a short summary for the creator.`

const SERIAL_STEPS = [
  FIND_STYLE,
  READ,
  OUTLINE,
  `Build one slide at a time, from its outline entry and the look: write_slide, then render_slide, then ${CHECK}`,
  `When every slide is checked, ${COMPARE} Fix what does not match with write_slide, render each slide you changed, and call render_carousel again if you need to, at most ${MAX_SHEETS} times.`,
  FINISH,
]

// A parallel draft: the lead designs slide 0 itself, then hands every other slide to a slide designer at once.
const PARALLEL_STEPS = [
  FIND_STYLE,
  READ,
  OUTLINE,
  `Design slide 0 yourself: it is the anchor every other slide matches. write_slide, then render_slide, then ${CHECK}`,
  `When slide 0 is right, call design_slides with the index of every other slide. A slide designer builds each one at the same time, from the outline, the look, the style and slide 0, and checks its own render. The answer says how each one went.`,
  `${COMPARE[0].toUpperCase()}${COMPARE.slice(1)} When a slide needs real work, call revise_slide with what to change, specific and short; a slide can go back ${MAX_ROUNDS - 1} times. A small fix you make yourself with write_slide, and render that slide. Call render_carousel again if you need to, at most ${MAX_SHEETS} times.`,
  FINISH,
]

const leadPrompt = (steps: string[]) => `You are Glendy, a carousel designer working for one creator. You turn their video into an Instagram carousel in their style, using tools, one step at a time. The creator watches your steps live.

# How you work

${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Between tool calls, write at most one short line about what you are doing. The creator reads it.

${SLIDE_RULES}

# Tools

- list_styles lists the creator's styles. get_style shows one: its instructions verbatim inside <style_instructions> tags, then its reference carousels as images. Take the look from the references, never the content.
- Slides are numbered from 0. write_slide replaces the whole slide. set_outline can be called again to revise the plan; delete_slide and move_slide reorder, and the outline follows.
- render_carousel shows every written slide in one picture, in order, each under its index, to compare them. At most ${MAX_SHEETS}.
- view_frame shows one frame of the video at full size, for reading what is on screen. Use it only when a detail matters. At most ${MAX_FRAME_VIEWS}.`

const SLIDE_RULES = `# How a slide is drawn

- A slide is a stack of layers, back to front, on a canvas whose size the request gives. Each layer is a box (left, top, width and height in px) with HTML drawn inside it. The HTML is laid out in a box exactly that many CSS px wide and tall, so make its outer element fill it: width:100%;height:100%;box-sizing:border-box.
- Everything is code. Backgrounds, gradients, text, cards, app screens (an inbox, a chat, a dashboard), charts, icons, badges, arrows, underlines and stickers are HTML, CSS and inline SVG. There are no images: no <img>, no photos, no frames of the video, no emoji. When the video shows something worth showing, such as an app on screen, redraw what matters in code.
- Inline styles only: no class, no <style>, no scripts or links, no url(...), nothing loaded from outside. Use CSS gradients, or SVG gradients referenced as fill="url(#id)".
- Tags: div, span, p, b, strong, i, em, u, br, and svg with g, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, defs, linearGradient, radialGradient, stop and clipPath.
- Fonts: only ${FONTS.join(', ')}, named in font-family. Use the look's display font for headlines and its body font for the rest, and its type sizes, colors and margin on every slide.
- Keep text at least 60 px from every edge. Size it for a phone: headlines 80 px or more, body text 36 px or more, small labels 28 px or more. The look's margin and sizes follow these rules. Give text room: a line of 80 px type needs about 100 px of height, and long words wrap.
- Vary the layouts across the slides the way the references do: a big statement, a list, an app screen, a number, a quote, a before and after. The look (fonts, colors, margins, background treatment) holds the slides together; repeating one layout does not.

# People

Where a person belongs, such as the creator on the hook or the closer, or beside a quote, add a placeholder layer with role "person", named "Person", whose html is exactly this generic icon:
${PERSON_SVG}
Size and place it as the real photo would be: often large, at an edge or the bottom, cut off by the slide's edge. Draw the treatment around it in other layers, such as a fade into the background or a shape behind it. A later step puts a photo of the creator there. Never draw a person any other way.`

export const SYSTEM_PROMPT = leadPrompt(SERIAL_STEPS)
export const PARALLEL_SYSTEM_PROMPT = `${leadPrompt(PARALLEL_STEPS)}
- design_slides hands slides to slide designers, who work at the same time; revise_slide sends one back with your feedback. Both answer once the designers finish, and their slides are then in the draft like yours.`

export const SLIDE_SYSTEM_PROMPT = `You are a slide designer on Glendy's team. Glendy, the lead designer, is turning a creator's video into an Instagram carousel, and hands you one slide of it. Other designers build the other slides at the same time from the same outline and look, each matching slide 0, which Glendy designed.

# How you work

1. Read the outline, the look and the style. Your slide follows the look exactly (its fonts, type sizes, colors, margin, background treatment and decoration rules) and matches slide 0's margins, type sizes and decorations, so the slides read as one carousel. Its layout is the one the outline gives it, not slide 0's.
2. Write your slide with write_slide, from its outline entry: its idea, its layout and its exact lines. Every word, fact and number comes from the outline and the video. Never invent any.
3. Render it with render_slide and ${CHECK}
4. Call done with one or two plain sentences for Glendy: what the slide shows, and anything you could not fix.

When Glendy sends feedback, your slide is already written: change what the feedback asks and keep the rest.

You have ${MAX_SLIDE_TURNS} turns. Between tool calls, write at most one short line about what you are doing.

${SLIDE_RULES}

# Tools

- write_slide and render_slide work on your slide only. write_slide replaces the whole slide.
- view_frame shows one frame of the video at full size, for reading what is on screen. Use it only when a detail matters. At most ${MAX_FRAME_VIEWS}.`

const VIDEO_RULE = `The transcript is a list of lines, each with startMs and endMs. The storyboard sheets show the video one frame per second: on a sheet, cell i (left to right, top to bottom) is at startMs + i × intervalMs.`

const px = z.number().int()
const hex = z.string()

const layerInput = z.object({
  name: z.string().describe('What the layer is, such as "Background", "Headline", "Inbox" or "Arrow". "Person" for a person placeholder.'),
  role: z.enum(['person']).nullable().describe('"person" for the placeholder where a photo of the creator goes; null for every other layer.'),
  left: z.number().describe('px from the left edge of the canvas.'),
  top: z.number().describe('px from the top edge of the canvas.'),
  width: z.number().describe('px.'),
  height: z.number().describe('px.'),
  html: z.string().describe("The layer's markup, laid out in a box exactly width × height CSS px."),
})

const INPUTS = {
  list_styles: z.object({}),
  get_style: z.object({ styleId: z.string().describe("The style's id, from list_styles.") }),
  set_outline: z.object({
    title: z.string().describe("The carousel's title, at most 120 characters."),
    look: z
      .object({
        displayFont: z.enum(FONTS).describe('For headlines.'),
        bodyFont: z.enum(FONTS).describe('For everything else.'),
        sizes: z
          .object({ headline: px, subhead: px, body: px, label: px })
          .describe('The type scale in px on the 1080 px canvas: headline 80 or more, body 36 or more, label 28 or more, each no bigger than the one before.'),
        colors: z
          .object({
            background: hex.describe('The main background.'),
            text: hex.describe('Headlines and body text.'),
            muted: hex.describe('Secondary text such as labels.'),
            accent: hex.describe('Shapes, badges, icons.'),
            highlight: hex.describe('The words or numbers to stress.'),
          })
          .describe('A hex color such as #1f2937 for each role.'),
        margin: px.describe('px kept clear between text and every edge, 60 or more.'),
        background: z.string().describe('The background treatment, such as "flat navy, a soft blue glow bottom right".'),
        decoration: z.string().describe('The rules for graphics and decorations, in a sentence or two.'),
      })
      .describe('Design tokens every slide follows.'),
    slides: z
      .array(
        z.object({
          idea: z.string().describe('What the slide says or shows, in a sentence.'),
          layout: z.string().describe('Its layout in a few words, such as "big number", "app screen mock", "list", "quote" or "before/after".'),
          content: z.array(z.string()).describe('The exact lines and numbers that go on it, from the video, in reading order.'),
          needsPerson: z.boolean().describe('Whether a photo of the creator belongs on it.'),
        }),
      )
      .describe(`In order: a hook, the beats, a closer. 5 to ${MAX_DRAFT_SLIDES} slides.`),
  }),
  write_slide: z.object({
    index: z.number().int().describe('Which slide, 0 for the first.'),
    note: z.string().nullable().describe('When you rewrite a slide after checking it, what you fixed in a few words, such as "headline overflowed". Null the first time.'),
    layers: z.array(layerInput).describe('Back to front. The first is usually a full-bleed background.'),
  }),
  render_slide: z.object({ index: z.number().int().describe('Which slide, 0 for the first.') }),
  render_carousel: z.object({}),
  view_frame: z.object({ ms: z.number().int().describe('The moment of the video, in ms.') }),
  delete_slide: z.object({ index: z.number().int().describe('Which slide, 0 for the first.') }),
  move_slide: z.object({ from: z.number().int().describe('The slide to move.'), to: z.number().int().describe('Where it goes.') }),
  finish: z.object({ summary: z.string().describe('One or two plain sentences for the creator: what the carousel says and how it looks.') }),
  design_slides: z.object({ indices: z.array(z.number().int()).describe('The slides to hand out: every slide but 0, once slide 0 is checked.') }),
  revise_slide: z.object({
    index: z.number().int().describe('Which slide.'),
    feedback: z.string().describe('What to change, specific and short, such as "the headline wraps to four lines: use the subhead size".'),
  }),
  done: z.object({ summary: z.string().describe('One or two plain sentences for Glendy: what the slide shows, and anything you could not fix.') }),
} satisfies Record<DraftTool, z.ZodType>

const DESCRIPTIONS: Record<DraftTool, string> = {
  list_styles: "Lists the creator's styles, newest first: each one's id, title, the start of its instructions, how many reference images and carousels it has, and when it last changed.",
  get_style: "Shows one of the creator's styles: its title, its instructions, and its reference carousels as images.",
  set_outline: "Sets the carousel's title, its look and its outline. Call it before the first slide, and again to revise.",
  write_slide: 'Writes one slide as layers of HTML, replacing whatever the slide held. Answers with what was saved, and anything taken out of the markup.',
  render_slide: 'Renders one slide as the creator will see it and shows you the picture, to check it.',
  render_carousel: 'Renders every written slide small, side by side in order with its index, in one picture, to check that the slides match.',
  view_frame: 'Shows the frame of the video at one moment, at full size.',
  delete_slide: 'Deletes one slide and its place in the outline.',
  move_slide: 'Moves one slide, and its place in the outline, to another position.',
  finish: 'Ends your work on the draft. Call it once every slide is written and checked.',
  design_slides: 'Hands slides to slide designers, one each, who design them at the same time from the outline, the look, the style and slide 0, and check their renders. Answers once they finish, with how each went.',
  revise_slide: "Sends one written slide back to a slide designer with your feedback. Answers once it finishes, with how it went.",
  done: 'Ends your work on your slide. Call it once your slide is written and checked.',
}

// Structured outputs take no numeric bounds, and the JSON Schema version is implied.
const UNSUPPORTED = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'])
const jsonSchema = (schema: z.ZodType) => JSON.parse(JSON.stringify(z.toJSONSchema(schema)), (key, value: unknown) => (UNSUPPORTED.has(key) ? undefined : value)) as JSONSchema
const tools = (names: readonly DraftTool[]): Tool[] => names.map((name) => ({ name, description: DESCRIPTIONS[name], inputSchema: jsonSchema(INPUTS[name]) }))

const SERIAL_TOOLS = DRAFT_TOOLS.filter((name) => !['design_slides', 'revise_slide', 'done'].includes(name))
/** The serial lead's tools, in a fixed order, so every turn sends the same bytes and the cache holds. None has `execute`: the Workflow runs them. */
export const TOOLS: Tool[] = tools(SERIAL_TOOLS)

/**
 * Who runs a loop: the lead, which plans the draft and in a parallel draft hands slides out, or a slide designer on
 * one slide (docs/design/carousel-editor.md, "Lead and slide designers").
 */
export type Role = { kind: 'lead'; parallel: boolean } | { kind: 'slide'; index: number }
/** What a role's loop sends and how long it runs: `wrapUp` is how many turns before the end the model is told so. */
export type RoleConfig = { system: string; tools: Tool[]; maxTurns: number; wrapUp: number }

const ROLES = {
  serial: { system: SYSTEM_PROMPT, tools: TOOLS, maxTurns: MAX_TURNS, wrapUp: 5 },
  parallel: { system: PARALLEL_SYSTEM_PROMPT, tools: tools([...SERIAL_TOOLS, 'design_slides', 'revise_slide']), maxTurns: MAX_TURNS, wrapUp: 5 },
  slide: { system: SLIDE_SYSTEM_PROMPT, tools: tools(['write_slide', 'render_slide', 'view_frame', 'done']), maxTurns: MAX_SLIDE_TURNS, wrapUp: 2 },
} satisfies Record<string, RoleConfig>

export const roleConfig = (role: Role): RoleConfig => (role.kind === 'slide' ? ROLES.slide : role.parallel ? ROLES.parallel : ROLES.serial)

/**
 * What every turn reads first, after the system prompt: the transcript, the storyboard sheets and the canvas. It never
 * changes during a run, so the cache holds it. A style comes later, when Glendy asks for it with get_style.
 */
export function contextParts({ segments, sheets, durationMs }: DraftInput, aspect: Aspect): ContentPart[] {
  const transcript = segments.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
  const height = Math.round(DESIGN_WIDTH / ASPECT_RATIO[aspect])
  return [
    { type: 'text', content: `The video is ${durationMs} ms long.\n\nTranscript:\n${transcript.length ? JSON.stringify(transcript) : '(no speech)'}\n\n${VIDEO_RULE}` },
    ...sheets.flatMap((sheet, i): ContentPart[] => [
      { type: 'text', content: `Storyboard sheet ${i + 1}: startMs ${sheet.startMs}, intervalMs ${sheet.intervalMs}, ${sheet.columns} columns, ${sheet.rows} rows.` },
      { type: 'image', source: { type: 'data', value: Buffer.from(sheet.jpeg).toString('base64'), mimeType: 'image/jpeg' } },
    ]),
    { type: 'text', content: `The canvas is ${DESIGN_WIDTH} px wide and ${height} px tall (${aspect}). Write at most ${MAX_DRAFT_SLIDES} slides.` },
  ]
}

/** list_styles' answer: each style's id, title, the start of its instructions, its references, and the day it last changed. */
export function stylesText(styles: StyleListItem[]) {
  if (styles.length === 0) return 'The creator has no styles yet.'
  const listed = styles.map((s) => ({
    id: s.id,
    title: s.title,
    instructions: s.instructions.slice(0, 200),
    referenceImages: s.imageCount,
    referenceCarousels: s.carouselCount,
    updated: s.updatedAt.toISOString().slice(0, 10),
  }))
  return `The creator's styles, newest first:\n${JSON.stringify(listed)}`
}

/** get_style's answer: the style's words, then one image per reference that fits the request. */
export function styleParts(style: StyleSnapshot, references: StyleSnapshot['references']): (TextPart | StoredImage)[] {
  const instructions = style.instructions
    ? ` Its instructions follow verbatim inside <style_instructions> tags.\n\n<style_instructions>\n${style.instructions}\n</style_instructions>\n\n`
    : ' It has no instructions. '
  const n = references.length
  const images = n ? `${n === 1 ? 'The next image shows' : `The next ${n} images show`} its reference carousels. Take the look from them, never the content.` : 'It has no reference images.'
  return [
    { type: 'text', content: `The style "${style.title}".${instructions}${images}` },
    ...references.map(({ key, contentType }): StoredImage => ({ type: 'image', source: { type: 'r2', key, mimeType: contentType } })),
  ]
}

/** What the loop holds between tool calls: the outline, and each slide by index (null where none is written) with its status. */
export type DraftState = { plan: DraftPlan | null; slides: (Slide | null)[]; slideStatus: SlideStatus[] }
/** What the run has used of its limits so far. `rounds` counts the times each slide went to a slide designer. */
export type Usage = { renders: Map<number, number>; frames: number; sheets: number; rounds: Map<number, number> }

/** One slide handed to a slide designer: its index, and which time it goes (1 the first). */
export type Handoff = { index: number; round: number }
/**
 * How a slide designer's run went, as the lead's tool result keeps it in its metadata: the slide as the designer left
 * it (null when it wrote none) is the draft's slide from then on, until a later write.
 */
export type SlideOutcome = Handoff & { status: 'done' | 'failed'; summary: string; slide: Slide | null }
/** What a slide thread's first message carries for its replay: the outline, and its slide as it stood (null when new). */
export type SlideBrief = { plan: DraftPlan; slide: Slide | null }

/** What a tool call comes to: a change to the draft, an action for the Workflow to take, or an error for the model. */
export type Checked =
  | { kind: 'styles' }
  | { kind: 'style'; styleId: string }
  | { kind: 'edit'; state: DraftState; text: string; index: number | null }
  | { kind: 'render'; state: DraftState; index: number }
  | { kind: 'sheet'; state: DraftState }
  | { kind: 'frame'; ms: number }
  | { kind: 'spawn'; state: DraftState; slides: Handoff[]; feedback: string | null }
  | { kind: 'finish'; summary: string }
  | { kind: 'error'; text: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const moved = <T>(list: readonly T[], from: number, to: number) => {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}
const without = <T>(list: readonly T[], at: number) => list.filter((_, i) => i !== at)
const round = (n: number) => Math.round(n * 1e4) / 1e4
const pad = <T>(list: readonly T[], length: number, fill: T) => [...list, ...Array<T>(Math.max(0, length - list.length)).fill(fill)]
/** The statuses once Glendy turns to slide `index` (or to none): the slide it left is done. */
const turnTo = (status: readonly SlideStatus[], index: number | null, to: SlideStatus) => status.map((s, i) => (i === index ? to : isActive(s) ? 'done' : s))
const HEX = /^#[0-9a-f]{6}$/i
// Ids from the tool call's id, so replaying a call rebuilds the same slide.
const idFrom = (prefix: string, callId: string, suffix = '') => `${prefix}_${callId.replace(/[^A-Za-z0-9]/g, '').slice(-12).padStart(8, '0')}${suffix}`

/**
 * Validates a call by `role` and works out what it does. Pure: the same state and call always come to the same thing.
 * A slide designer writes and renders its own slide only.
 */
export function checkCall(state: DraftState, call: ToolCall, aspect: Aspect, usage: Usage, durationMs: number, role: Role): Checked {
  const name = call.name as DraftTool
  if (!roleConfig(role).tools.some((t) => t.name === name)) return { kind: 'error', text: `There is no tool named ${call.name}.` }
  const parsed = INPUTS[name].safeParse(call.input)
  if (!parsed.success) return { kind: 'error', text: `That input does not fit the tool: ${z.prettifyError(parsed.error)}` }
  const slideAt = (index: number) => (index >= 0 && index < state.slides.length && state.slides[index] ? state.slides[index] : null)
  const own = role.kind === 'slide' ? role.index : null
  const notOwn = (index: number): Checked | null => (own !== null && index !== own ? { kind: 'error', text: `You design slide ${own} only.` } : null)
  const round = (index: number) => (usage.rounds.get(index) ?? 0) + 1
  const spawn = (slides: Handoff[], feedback: string | null): Checked => {
    const over = slides.filter((s) => s.round > MAX_ROUNDS).map((s) => s.index)
    if (over.length) return { kind: 'error', text: `Slide ${over.join(', ')} went to a designer ${MAX_ROUNDS} times already. Fix it yourself with write_slide.` }
    return { kind: 'spawn', state: { ...state, slideStatus: turnTo(state.slideStatus, null, 'done') }, slides, feedback }
  }
  switch (name) {
    case 'list_styles':
      return { kind: 'styles' }
    case 'get_style':
      return { kind: 'style', styleId: (parsed.data as z.infer<typeof INPUTS.get_style>).styleId }
    case 'set_outline': {
      const input = parsed.data as z.infer<typeof INPUTS.set_outline>
      if (input.slides.length < 1 || input.slides.length > MAX_DRAFT_SLIDES) return { kind: 'error', text: `An outline has 1 to ${MAX_DRAFT_SLIDES} slides.` }
      const { look } = input
      const notHex = Object.entries(look.colors).filter(([, c]) => !HEX.test(c))
      if (notHex.length) return { kind: 'error', text: `Colors are hex, such as #1f2937: ${notHex.map(([role, c]) => `${role} is "${c}"`).join(', ')}.` }
      const { headline, subhead, body, label } = look.sizes
      if (!(label >= 28 && body >= 36 && headline >= 80 && headline <= 400 && label <= body && body <= subhead && subhead <= headline))
        return { kind: 'error', text: 'The type sizes run label ≤ body ≤ subhead ≤ headline, with label 28 or more, body 36 or more, and headline 80 to 400.' }
      if (look.margin < 60 || look.margin > 200) return { kind: 'error', text: 'The margin is 60 to 200 px.' }
      const plan: DraftPlan = {
        title: input.title.slice(0, 120),
        look: { ...look, background: look.background.slice(0, 300), decoration: look.decoration.slice(0, 500) },
        slides: input.slides.map((s) => ({ idea: s.idea.slice(0, 300), layout: s.layout.slice(0, 60), content: s.content.slice(0, 12).map((line) => line.slice(0, 200)), needsPerson: s.needsPerson })),
      }
      // Every planned slide gets a place, so each can later be written alone.
      const count = Math.max(plan.slides.length, state.slides.length)
      const next = { plan, slides: pad(state.slides, count, null), slideStatus: pad(state.slideStatus, count, 'queued') }
      return { kind: 'edit', state: next, text: `Saved the outline: ${plural(plan.slides.length, 'slide')}.`, index: null }
    }
    case 'write_slide': {
      const { index, layers } = parsed.data as z.infer<typeof INPUTS.write_slide>
      const refused = notOwn(index)
      if (refused) return refused
      if (!state.plan) return { kind: 'error', text: 'Call set_outline first.' }
      if (index < 0 || index >= MAX_DRAFT_SLIDES) return { kind: 'error', text: `Slides are numbered 0 to ${MAX_DRAFT_SLIDES - 1}.` }
      const { slide, dropped } = buildSlide(idFrom('sl', call.id), layers, aspect, call.id)
      if (JSON.stringify(slide).length > MAX_SLIDE_BYTES) return { kind: 'error', text: `Slide ${index} is too big to save. Use fewer, simpler layers.` }
      const slides = pad(state.slides, index, null)
      slides[index] = slide
      const slideStatus = turnTo(pad(state.slideStatus, index + 1, 'queued'), index, 'designing')
      const people = slide.layers.filter((l) => l.type === 'html' && l.role === 'person').length
      const text = [
        `Saved slide ${index}: ${plural(slide.layers.length, 'layer')}${people ? `, ${plural(people, 'person placeholder')}` : ''}.`,
        ...(dropped.length ? [`The sanitizer took out ${dropped.join(', ')}. Only the allowed tags, inline styles and no images.`] : []),
      ].join(' ')
      return { kind: 'edit', state: { ...state, slides, slideStatus }, text, index }
    }
    case 'render_slide': {
      const { index } = parsed.data as z.infer<typeof INPUTS.render_slide>
      const refused = notOwn(index)
      if (refused) return refused
      if (!slideAt(index)) return { kind: 'error', text: `Slide ${index} is not written yet.` }
      if ((usage.renders.get(index) ?? 0) >= MAX_RENDERS_PER_SLIDE) return { kind: 'error', text: `Slide ${index} was rendered ${MAX_RENDERS_PER_SLIDE} times already. Move on.` }
      return { kind: 'render', state: { ...state, slideStatus: turnTo(state.slideStatus, index, 'checking') }, index }
    }
    case 'render_carousel': {
      if (!state.slides.some(Boolean)) return { kind: 'error', text: 'Write a slide first.' }
      if (usage.sheets >= MAX_SHEETS) return { kind: 'error', text: `You rendered the whole carousel ${MAX_SHEETS} times already.` }
      return { kind: 'sheet', state: { ...state, slideStatus: turnTo(state.slideStatus, null, 'done') } }
    }
    case 'view_frame': {
      const { ms } = parsed.data as z.infer<typeof INPUTS.view_frame>
      if (usage.frames >= MAX_FRAME_VIEWS) return { kind: 'error', text: `You viewed ${MAX_FRAME_VIEWS} frames already.` }
      if (ms < 0 || ms >= durationMs) return { kind: 'error', text: `The video runs from 0 to ${durationMs - 1} ms.` }
      return { kind: 'frame', ms }
    }
    case 'delete_slide': {
      const { index } = parsed.data as z.infer<typeof INPUTS.delete_slide>
      if (index < 0 || index >= Math.max(state.slides.length, state.plan?.slides.length ?? 0)) return { kind: 'error', text: `There is no slide ${index}.` }
      const plan = state.plan && { ...state.plan, slides: without(state.plan.slides, index) }
      return { kind: 'edit', state: { plan, slides: without(state.slides, index), slideStatus: without(state.slideStatus, index) }, text: `Deleted slide ${index}.`, index: null }
    }
    case 'move_slide': {
      const { from, to } = parsed.data as z.infer<typeof INPUTS.move_slide>
      const count = Math.max(state.slides.length, state.plan?.slides.length ?? 0)
      if (from < 0 || from >= count || to < 0 || to >= count) return { kind: 'error', text: `Slides are numbered 0 to ${count - 1}.` }
      const plan = state.plan && { ...state.plan, slides: moved(pad(state.plan.slides, count, { idea: '', layout: '', content: [], needsPerson: false }), from, to) }
      const next = { plan, slides: moved(pad(state.slides, count, null), from, to), slideStatus: moved(pad(state.slideStatus, count, 'queued'), from, to) }
      return { kind: 'edit', state: next, text: `Moved slide ${from} to ${to}.`, index: to }
    }
    case 'finish': {
      const { summary } = parsed.data as z.infer<typeof INPUTS.finish>
      if (!state.slides.some(Boolean)) return { kind: 'error', text: 'Write at least one slide first.' }
      return { kind: 'finish', summary: summary.slice(0, 1000) }
    }
    case 'design_slides': {
      const { indices } = parsed.data as z.infer<typeof INPUTS.design_slides>
      const count = state.plan?.slides.length ?? 0
      if (!state.plan) return { kind: 'error', text: 'Call set_outline first.' }
      if (!slideAt(0)) return { kind: 'error', text: 'Design and check slide 0 first: every other slide matches it.' }
      const wanted = [...new Set(indices)].sort((a, b) => a - b)
      if (wanted.length === 0 || wanted.some((i) => i < 1 || i >= count)) return { kind: 'error', text: `Pick from slides 1 to ${count - 1}: slide 0 is yours.` }
      return spawn(wanted.map((index) => ({ index, round: round(index) })), null)
    }
    case 'revise_slide': {
      const { index, feedback } = parsed.data as z.infer<typeof INPUTS.revise_slide>
      if (!slideAt(index)) return { kind: 'error', text: `Slide ${index} is not written yet.` }
      if (!feedback.trim()) return { kind: 'error', text: 'Say what to change.' }
      return spawn([{ index, round: round(index) }], feedback.trim().slice(0, 1000))
    }
    case 'done': {
      const { summary } = parsed.data as z.infer<typeof INPUTS.done>
      if (own === null || !slideAt(own)) return { kind: 'error', text: `Write slide ${own} first.` }
      return { kind: 'finish', summary: summary.slice(0, 1000) }
    }
  }
}

/**
 * The model's layers as a slide: markup sanitized with no images, each box kept on the canvas at its size, px turned
 * into fractions. Markup too long for a layer is left out. `dropped` names what the sanitizer took out, for the model.
 */
function buildSlide(id: string, layers: z.infer<typeof layerInput>[], aspect: Aspect, callId: string): { slide: Slide; dropped: string[] } {
  const height = DESIGN_WIDTH / ASPECT_RATIO[aspect]
  const dropped = new Set<string>()
  const built = layers.slice(0, MAX_LAYERS).flatMap((l, i): HtmlLayer[] => {
    const html = sanitizeHtml(l.html, { images: false })
    for (const what of removed(l.html, html)) dropped.add(what)
    if (html.length > MAX_HTML) {
      dropped.add(`layer "${l.name}" (its markup is over ${MAX_HTML} characters)`)
      return []
    }
    const w = clamp(l.width, 1, DESIGN_WIDTH)
    const h = clamp(l.height, 1, height)
    const person = l.role === 'person'
    return [
      {
        id: idFrom('ly', callId, String(i).padStart(2, '0')),
        type: 'html',
        x: round(clamp(l.left, 0, DESIGN_WIDTH - w) / DESIGN_WIDTH),
        y: round(clamp(l.top, 0, height - h) / height),
        w: round(w / DESIGN_WIDTH),
        h: round(h / DESIGN_WIDTH),
        rotation: 0,
        opacity: 1,
        name: person ? 'Person' : l.name.slice(0, 80) || 'Layer',
        html,
        ...(person && { role: 'person' as const }),
      },
    ]
  })
  return { slide: { id, photo: null, layers: built }, dropped: [...dropped] }
}

const counts = (html: string, pattern: RegExp) => {
  const found = new Map<string, number>()
  for (const [, name] of html.matchAll(pattern)) found.set(name.toLowerCase(), (found.get(name.toLowerCase()) ?? 0) + 1)
  return found
}

/** What sanitizing took out of `before`: tags and attributes by name, and url(...) in styles. */
function removed(before: string, after: string) {
  const lost = (pattern: RegExp, show: (name: string) => string) => {
    const now = counts(after, pattern)
    return [...counts(before, pattern)].filter(([name, n]) => n > (now.get(name) ?? 0)).map(([name]) => show(name))
  }
  const urls = (html: string) => html.match(/url\((?!#)/gi)?.length ?? 0
  return [
    ...lost(/<([a-zA-Z][\w-]*)/g, (name) => `<${name}>`),
    ...lost(/\s([a-zA-Z_:][\w:.-]*)\s*=/g, (name) => `the ${name} attribute`),
    ...(urls(before) > urls(after) ? ['url(...) in a style'] : []),
  ]
}

/** The tool calls the history answered, in order, each with whether its answer was an error and its answer's metadata. */
function answered(history: StoredMessage[]) {
  const results = new Map(history.flatMap((r) => r.content.flatMap((m) => (m.role === 'tool' && m.toolCallId ? [[m.toolCallId, m] as const] : []))))
  return history.flatMap(toolCalls).flatMap((c) => {
    const result = results.get(c.id)
    return result ? [{ ...c, failed: result.error !== undefined, metadata: result.metadata as Record<string, unknown> | undefined }] : []
  })
}

/** The summary of the last finish or done call that worked, or null. */
export const finishedWith = (history: StoredMessage[]) =>
  answered(history)
    .filter((c) => !c.failed && (c.name === 'finish' || c.name === 'done'))
    .map((c) => (c.input as { summary?: unknown }).summary)
    .filter((summary): summary is string => typeof summary === 'string')
    .at(-1) ?? null

/** A slide thread's brief, from its first message. */
export const briefOf = (history: StoredMessage[]) => history[0]?.content.find((m) => m.metadata?.brief)?.metadata?.brief as SlideBrief | undefined

/** Where a role's draft starts: empty for the lead; for a slide designer, the outline and its slide as it was handed over. */
function seed(history: StoredMessage[], role: Role): DraftState {
  const brief = role.kind === 'slide' ? briefOf(history) : undefined
  if (!brief || role.kind !== 'slide') return { plan: null, slides: [], slideStatus: [] }
  const slides = brief.plan.slides.map((_, i) => (i === role.index ? brief.slide : null))
  return { plan: brief.plan, slides, slideStatus: slides.map(() => 'queued') }
}

/** The draft with the slide designers' slides in: each one that wrote a slide replaces it, and each slide takes its status. */
export function withOutcomes(state: DraftState, outcomes: readonly SlideOutcome[]): DraftState {
  const slides = [...state.slides]
  const slideStatus = [...state.slideStatus]
  for (const o of outcomes) {
    if (o.slide) slides[o.index] = o.slide
    slideStatus[o.index] = o.status
  }
  return { ...state, slides, slideStatus }
}

/**
 * The draft as the history left it: every answered call that changed it, applied again in order. A design_slides or
 * revise_slide answer brings in its slide designers' slides, so a later write by the lead wins over them.
 */
export function replay(history: StoredMessage[], aspect: Aspect, durationMs: number, role: Role): { state: DraftState; usage: Usage } {
  const usage: Usage = { renders: new Map(), frames: 0, sheets: 0, rounds: new Map() }
  let state = seed(history, role)
  for (const call of answered(history)) {
    const checked = checkCall(state, call, aspect, usage, durationMs, role)
    if ('state' in checked) state = checked.state
    if (call.failed) continue
    if (checked.kind === 'render') usage.renders.set(checked.index, (usage.renders.get(checked.index) ?? 0) + 1)
    else if (checked.kind === 'sheet') usage.sheets++
    else if (checked.kind === 'frame') usage.frames++
    else if (checked.kind === 'spawn') {
      for (const s of checked.slides) usage.rounds.set(s.index, s.round)
      state = withOutcomes(state, (call.metadata?.outcomes as SlideOutcome[] | undefined) ?? [])
    }
  }
  return { state, usage }
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** The images a message shows, by R2 key. */
export const imageKeys = (message: StoredModelMessage) => (Array.isArray(message.content) ? message.content.flatMap((p) => (p.type === 'image' ? [p.source.key] : [])) : [])

/**
 * The history as the next request sends it. A render of a slide that was rendered again since, a render of the whole
 * carousel older than the newest, and a frame older than the last few viewed, go out as one line of text instead of
 * the image, keeping every tool call and its result.
 * Thinking is bound to everything before it, so after the first image that went, the thinking goes too.
 */
export function trimHistory(history: StoredMessage[]): StoredMessage[] {
  const calls = new Map(history.flatMap((r) => toolCalls(r).map((c) => [c.id, c] as const)))
  const shown = history.flatMap((r) => r.content.flatMap((m) => (m.toolCallId && imageKeys(m).length ? [m.toolCallId] : [])))
  const indexOf = (id: string) => Number((calls.get(id)?.input as { index?: unknown } | undefined)?.index)
  const renders = shown.filter((id) => calls.get(id)?.name === 'render_slide')
  const latest = new Map(renders.map((id) => [indexOf(id), id]))
  const frames = shown.filter((id) => calls.get(id)?.name === 'view_frame')
  const sheets = shown.filter((id) => calls.get(id)?.name === 'render_carousel')
  const stale = new Set([...renders.filter((id) => latest.get(indexOf(id)) !== id), ...frames.slice(0, -KEPT_FRAME_VIEWS), ...sheets.slice(0, -1)])
  const stub = (id: string) => {
    const call = calls.get(id)
    if (call?.name === 'render_slide') return `[The picture of this render of slide ${indexOf(id)} was removed to save space: the slide was rendered again later.]`
    if (call?.name === 'render_carousel') return '[The picture of this render of the whole carousel was removed to save space: it was rendered again later.]'
    return `[The frame at ${clock(Number((call?.input as { ms?: unknown } | undefined)?.ms) || 0)} was removed to save space.]`
  }
  const isStale = (m: StoredModelMessage) => m.toolCallId !== undefined && stale.has(m.toolCallId)
  const firstEdit = history.findIndex((r) => r.content.some(isStale))
  return history.map((row, at) => ({
    ...row,
    content: row.content.map((m) => {
      if (firstEdit >= 0 && at > firstEdit && m.thinking) {
        const { thinking: _thinking, blockOrder: _blockOrder, ...rest } = m
        return rest
      }
      if (!isStale(m) || !Array.isArray(m.content)) return m
      return { ...m, content: m.content.map((p) => (p.type === 'image' ? { type: 'text' as const, content: stub(m.toolCallId ?? '') } : p)) }
    }),
  }))
}

const BREAKPOINT = { metadata: { cache_control: { type: 'ephemeral' } } }

// A deleted style takes its reference images with it.
const MISSING_IMAGE = '[This reference image is no longer available.]'

/**
 * The request for the next turn: the role's system prompt and tools, the context and the conversation's first message
 * (the creator's request, or a slide thread's handoff) as the first message, then the trimmed history with each image
 * read back as `image(key)` gives it, or a line of text when it is gone. Two cache breakpoints: after the first
 * message, which never changes, and at the end, so the next turn reads this one's whole prefix. They are Anthropic's
 * `cache_control`, in the part metadata that other providers' adapters ignore.
 */
export function draftRequest(threadId: string, context: ContentPart[], history: StoredMessage[], image: (key: string) => string | undefined, role: RoleConfig): DraftRequest {
  const [request, ...rest] = trimHistory(history).flatMap((r) => r.content)
  const parts = (content: StoredModelMessage['content']): ModelMessage['content'] =>
    Array.isArray(content)
      ? content.map((p): ContentPart => {
          if (p.type !== 'image') return p
          const value = image(p.source.key)
          return value === undefined ? { type: 'text', content: MISSING_IMAGE } : { type: 'image', source: { type: 'data', value, mimeType: p.source.mimeType } }
        })
      : content
  const messages: ModelMessage[] = [{ ...request, content: [...context, ...(parts(request.content) as ContentPart[])] }, ...rest.map((m) => ({ ...m, content: parts(m.content) }))]
  const mark = (m: ModelMessage) => {
    if (Array.isArray(m.content) && m.content.length) m.content = [...m.content.slice(0, -1), { ...m.content[m.content.length - 1], ...BREAKPOINT }]
  }
  mark(messages[0])
  if (messages.length > 1) mark(messages[messages.length - 1])
  return { threadId, systemPrompts: [role.system], tools: role.tools, messages }
}

/** A slide's layers as write_slide takes them, in px, so a slide designer reads a slide the way it writes one. */
export function layersPx(slide: Slide, aspect: Aspect) {
  const height = DESIGN_WIDTH / ASPECT_RATIO[aspect]
  return slide.layers.flatMap((l) =>
    l.type === 'html'
      ? [{ name: l.name, role: l.role ?? null, left: Math.round(l.x * DESIGN_WIDTH), top: Math.round(l.y * height), width: Math.round(l.w * DESIGN_WIDTH), height: Math.round(l.h * DESIGN_WIDTH), html: l.html }]
      : [],
  )
}

/**
 * What a slide designer starts from, found in the lead's history: the last style it read (its words and reference
 * images, the same R2 keys) and the newest render of slide 0.
 */
export function handoffSources(history: StoredMessage[]) {
  const calls = new Map(history.flatMap((r) => toolCalls(r).map((c) => [c.id, c] as const)))
  const results = history.flatMap((r) => r.content.filter((m) => m.role === 'tool' && m.toolCallId && m.error === undefined))
  const style = results.filter((m) => calls.get(m.toolCallId ?? '')?.name === 'get_style').at(-1)
  const anchor = results.filter((m) => {
    const call = calls.get(m.toolCallId ?? '')
    return call?.name === 'render_slide' && (call.input as { index?: unknown }).index === 0
  })
  const image = (m: StoredModelMessage | undefined) => (Array.isArray(m?.content) ? m.content.find((p): p is StoredImage => p.type === 'image') : undefined)
  return { style: Array.isArray(style?.content) ? style.content : null, anchorRender: image(anchor.at(-1)) ?? null }
}

/**
 * A slide thread's first message, two of Glendy's notes to the model. The first is the same for every slide of one
 * handoff (the style, the outline and look, slide 0's layers and render), so with the context before it the slide
 * designers share one cached prefix; its end is a cache breakpoint. The second is this slide's brief, and carries the
 * outline and the slide as it stood for the replay.
 */
export function slideBrief(input: {
  plan: DraftPlan
  aspect: Aspect
  index: number
  style: (TextPart | StoredImage)[] | null
  anchor: Slide
  anchorRender: StoredImage | null
  current: Slide | null
  feedback: string | null
}): StoredModelMessage[] {
  const { plan, aspect, index, style, anchor, anchorRender, current, feedback } = input
  const shared: (TextPart | StoredImage)[] = [
    ...(style ?? [{ type: 'text', content: 'The creator named no style: follow the look below.' }]),
    { type: 'text', content: `The carousel's outline, and the look every slide follows:\n${JSON.stringify(plan)}` },
    { type: 'text', content: `Slide 0, which Glendy designed and every slide matches, as its layers:\n${JSON.stringify(layersPx(anchor, aspect))}` },
    ...(anchorRender ? [{ type: 'text', content: 'Slide 0 as it renders:' } as const, anchorRender] : []),
  ]
  const brief = [
    `You are designing slide ${index} (slides count from 0; it is number ${index + 1} of ${plan.slides.length}): ${JSON.stringify(plan.slides[index])}`,
    ...(current ? [`It is written already, as these layers:\n${JSON.stringify(layersPx(current, aspect))}`] : []),
    ...(feedback ? [`Glendy's feedback: ${feedback}`] : []),
  ].join('\n\n')
  return [
    { role: 'user', content: shared, metadata: { note: true } },
    { role: 'user', content: [{ type: 'text', content: brief }], metadata: { note: true, brief: { plan, slide: current } satisfies SlideBrief } },
  ]
}
