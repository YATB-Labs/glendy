// Glendy's draft loop, the parts that need no I/O (docs/design/carousel-editor.md, "How the draft is written"): the
// system prompt, the tools, what a tool call does to the draft, the draft rebuilt from the conversation, and the
// conversation trimmed for the next request. The CAROUSEL Workflow (./carousel-workflow.ts) runs one turn per step.
import { parsePartialJSON, type ContentPart, type JSONSchema, type ModelMessage, type StreamChunk, type TextPart, type Tool } from '@tanstack/ai'
import { z } from 'zod'
import { ASK_QUESTIONS, AskQuestionsInput, MAX_QUESTIONS } from '#/lib/questions'
import { DRAFT_TOOLS, turnTo, type BuildingSlide, type DraftPlan, type DraftTool, type SlideStatus } from '#/lib/carousel'
import { brandKitPromptLine, EMPTY_BRAND_KIT, type BrandKit } from '#/lib/brand-kit'
import { ASPECT_RATIO, clamp, DEFAULT_CROP, DESIGN_WIDTH, MAX_DOC_BYTES, MAX_HTML, MAX_LAYERS, MAX_ZOOM, round, type Aspect, type Layer, type Slide } from '#/lib/carousel-doc'
import { clock, plural } from '#/lib/format'
import { FONTS } from '#/lib/fonts'
import { BRAND_ASSET_KINDS } from '#/server/db/schema'
import type { BrandAssetDetail, BrandAssetView } from '#/server/library/assets'
import type { StyleListItem, StyleSnapshot } from '#/server/styles/styles'
import type { DraftInput, DraftRequest } from './ai'
import { factsOf, toolCalls, type LiveReply, type StoredImage, type StoredMessage, type StoredModelMessage, type ToolCall } from './conversations'
import { cursor as cursorSchema } from './cursor'
import { CropInput, PhotoSource, sourceKey, type ResolvedPhoto } from './agent-edits'
import { sanitizeHtml } from './html'
import { throttledSaves } from './throttle'

export const MAX_TURNS = 40
export const MAX_DRAFT_SLIDES = 8
export const MAX_RENDERS_PER_SLIDE = 3
export const MAX_FRAME_VIEWS = 10
export const MAX_UPLOAD_VIEWS = 10
export const MAX_SHEETS = 3
export const DEFAULT_UPLOAD_LIMIT = 20
export const MAX_UPLOAD_LIMIT = 50
// Older frames and upload previews the model viewed go out of the request as a line of text.
const KEPT_FRAME_VIEWS = 3
const KEPT_UPLOAD_VIEWS = 3
// A slide's share of the document, so a full draft always fits.
const MAX_SLIDE_BYTES = Math.floor(MAX_DOC_BYTES / (MAX_DRAFT_SLIDES + 1))

/** How Glendy draws one slide. The draft and slide takes (./take-agent.ts) both follow it. */
export const SLIDE_RULES = `# How a slide is drawn

- A slide is a stack of layers, back to front, on a canvas whose size the request gives. Each layer is a box (left, top, width and height in px) with HTML drawn inside it. The HTML is laid out in a box exactly that many CSS px wide and tall, so make its outer element fill it: width:100%;height:100%;box-sizing:border-box.
- Everything but photos is code. Backgrounds, gradients, text, cards, app screens (an inbox, a chat, a dashboard), charts, icons, badges, arrows, underlines and stickers are HTML, CSS and inline SVG. No <img> and no emoji.
- A photo is its own layer: set photo to a moment of the video ("frame:<ms>", picked from the transcript) or one of the creator's uploads ("upload:<id>", from list_uploads), and leave html empty. The photo covers its box; crop zooms and pans it inside the box. Use a frame when the moment itself is worth seeing, such as the creator's face for a hook, a product or a place. Redraw a screen or a chart in code instead, so it stays sharp. Put text over a photo only on a dark or blurred band that keeps it readable.
- Inline styles only: no class, no <style>, no scripts or links, no url(...), nothing loaded from outside. Use CSS gradients, or SVG gradients referenced as fill="url(#id)".
- Tags: div, span, p, b, strong, i, em, u, br, and svg with g, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, defs, linearGradient, radialGradient, stop and clipPath.
- Fonts: only ${FONTS.join(', ')}, named in font-family. Use the look's display font for headlines and its body font for the rest, and its type sizes, colors and margin on every slide.
- Keep text at least 60 px from every edge. Size it for a phone: headlines 80 px or more, body text 36 px or more, small labels 28 px or more. The look's margin and sizes follow these rules. Give text room: a line of 80 px type needs about 100 px of height, and long words wrap.
- Vary the layouts across the slides the way the references do: a big statement, a list, an app screen, a number, a quote, a before and after. The look (fonts, colors, margins, background treatment) holds the slides together; repeating one layout does not.
- Never draw a person: no figures, faces, silhouettes, avatars or person icons. Let the words, the layout and the graphics carry the slide.`

export const SYSTEM_PROMPT = `You are Glendy, a carousel designer working for one creator. You turn their video into an Instagram carousel in their style, using tools, one step at a time. The creator watches your steps live.

# How you work

1. Find the style. If the creator names one of their styles, call list_styles, pick the one whose title matches the name, and call get_style with its id. Look at every reference carousel and read the style instructions. Before you call set_outline, describe the look to yourself in a few short lines: the type (pick the closest fonts from the allowed list), colors, backgrounds, margins, how text sits on a slide, the graphics and decorations, and how layouts change from slide to slide. If they name no style, fetch none: pick a clean, bold look that suits the video.
2. Read the transcript. It is the content. The storyboard sheets show what the video looks like, such as an app on screen or a setting; use them for context. Every word, fact and number on the slides comes from the video, never from the references. Never invent facts, numbers, names or quotes. If the creator asks to use their own media, or if the carousel's styling or content would genuinely benefit from their own photos (such as product shots, portraits, brand visuals, or behind-the-scenes photos not in the video), call list_uploads to browse their library and get_upload to inspect any image before placing it on a slide as "upload:<id>". Skip list_uploads and get_upload when the video's frames, text, and code graphics already fit.
3. Plan the story with set_outline before you build anything: a scroll-stopping hook, 3 to 6 beats, and a closer (the takeaway, or a reason to follow or save). Usually 5 to ${MAX_DRAFT_SLIDES} slides. For each slide give its idea, its layout in a few words, and its content: the exact lines and numbers that go on it, short and punchy, lines a reader takes in at a glance, not sentences lifted from the transcript. Give the look as design tokens a designer could follow without seeing the other slides: the fonts, a type scale, a color for each role, the margin, the background treatment and the rules for decorations.
4. Build the first slide or two one at a time, from its outline entry and the look: write_slide, then render_slide, then look hard at the picture. Check for text that overflows its box or is clipped, layers that collide, low contrast, misalignment, awkward empty space, text too small to read on a phone, and anything that does not look like the references. If something is off, fix it with write_slide (say what you fixed in note) and render again. Render a slide at most ${MAX_RENDERS_PER_SLIDE} times, then move on. Once you are confident in how the slides look, work on as many as you can in parallel: in one turn, write several slides with write_slide and render each with render_slide, then check every picture the same way.
5. When every slide is checked, call render_carousel and compare the slides side by side: the margins, the type sizes, the colors, and whether the layouts vary. Fix what does not match with write_slide, render each slide you changed, and call render_carousel again if you need to, at most ${MAX_SHEETS} times.
6. When the carousel is good, call finish with a short summary for the creator.

Between tool calls, write at most one short line about what you are doing. The creator reads it.

${SLIDE_RULES}

# Tools

- list_styles lists the creator's styles. get_style shows one: its instructions verbatim inside <style_instructions> tags, then its reference carousels as images. Take the look from the references, never the content.
- list_uploads lists the creator's uploads library (paginated, filterable by type, with name, dimensions, date, description and tags). get_upload shows one upload's details and image so you can inspect it before placing it in a photo layer ("upload:<id>"). At most ${MAX_UPLOAD_VIEWS}.
- Slides are numbered from 0. write_slide replaces the whole slide. set_outline can be called again to revise the plan; delete_slide and move_slide reorder, and the outline follows.
- render_carousel shows every written slide in one picture, in order, each under its index, to compare them. At most ${MAX_SHEETS}.
- view_frame shows one frame of the video at full size, for reading what is on screen. Use it only when a detail matters. At most ${MAX_FRAME_VIEWS}.
- ask_questions asks the creator short questions and waits for the answers.`

const VIDEO_RULE = `The transcript is a list of lines, each with startMs and endMs. The storyboard sheets show the video one frame per second: on a sheet, cell i (left to right, top to bottom) is at startMs + i × intervalMs.`

const px = z.number().int()
const hex = z.string()

export const layerInput = z.object({
  name: z.string().describe('What the layer is, such as "Background", "Headline", "Inbox" or "Arrow".'),
  left: z.number().describe('px from the left edge of the canvas.'),
  top: z.number().describe('px from the top edge of the canvas.'),
  width: z.number().describe('px.'),
  height: z.number().describe('px.'),
  html: z.string().describe("The layer's markup, laid out in a box exactly width × height CSS px. Empty for a photo."),
  photo: PhotoSource.nullable().default(null).describe('Makes the layer a photo instead of HTML. Null for an HTML layer.'),
  crop: CropInput.nullable().default(null).describe("How a photo fills its box. Null shows the whole photo."),
  opacity: z.number().nullable().default(null).describe('From 0 (invisible) to 1 (solid). Null is 1.'),
})

/** The photo a layer's source resolved to, looked up by the code that ran the model's calls. */
export type PhotoLookup = (s: PhotoSource) => ResolvedPhoto | undefined
const NO_PHOTOS: PhotoLookup = () => undefined

export const GetStyleInput = z.object({ styleId: z.string().describe("The style's id, from list_styles.") })

export type BrandAssetKind = (typeof BRAND_ASSET_KINDS)[number]

export const ListUploadsInput = z.object({
  type: z.string().describe(`Upload type to filter by (${BRAND_ASSET_KINDS.map((k) => `"${k}"`).join(', ')}), or "" for all types.`),
  cursor: z.string().describe('The nextCursor from an earlier list_uploads call, or "" for the first page.'),
  limit: z.number().int().describe(`How many uploads to return, 1 to ${MAX_UPLOAD_LIMIT}, or 0 for the default (${DEFAULT_UPLOAD_LIMIT}).`),
})

export const GetUploadInput = z.object({ uploadId: z.string().describe("The upload's id, from list_uploads.") })

const INPUTS = {
  list_styles: z.object({}),
  get_style: GetStyleInput,
  list_uploads: ListUploadsInput,
  get_upload: GetUploadInput,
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
} satisfies Record<DraftTool, z.ZodType>

const DESCRIPTIONS: Record<DraftTool, string> = {
  list_styles: "Lists the creator's styles, newest first: each one's id, title, the start of its instructions, how many reference images and carousels it has, and when it last changed.",
  get_style: "Shows one of the creator's styles: its title, its instructions, and its reference carousels as images.",
  list_uploads: "Lists the creator's uploads library, newest first, with pagination and an optional type filter: each upload's id, name, type, dimensions, date, description and tags.",
  get_upload: 'Shows one upload from the creator\'s library: its details and the image itself, so you can decide whether to place it on a slide as "upload:<id>".',
  set_outline: "Sets the carousel's title, its look and its outline. Call it before the first slide, and again to revise.",
  write_slide: 'Writes one slide as layers of HTML, replacing whatever the slide held. Answers with what was saved, and anything taken out of the markup.',
  render_slide: 'Renders one slide as the creator will see it and shows you the picture, to check it.',
  render_carousel: 'Renders every written slide small, side by side in order with its index, in one picture, to check that the slides match.',
  view_frame: 'Shows the frame of the video at one moment, at full size.',
  delete_slide: 'Deletes one slide and its place in the outline.',
  move_slide: 'Moves one slide, and its place in the outline, to another position.',
  finish: 'Ends your work on the draft. Call it once every slide is written and checked.',
}

// Structured outputs take no numeric, length or item-count bounds (zod checks them), and the JSON Schema version is implied.
const UNSUPPORTED = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems'])
/** `io: 'input'` for a tool the server parses, so a field with a default is optional to the model, as MCP lists it. */
export const jsonSchema = (schema: z.ZodType, io: 'input' | 'output' = 'output') => JSON.parse(JSON.stringify(z.toJSONSchema(schema, { io })), (key, value: unknown) => (UNSUPPORTED.has(key) ? undefined : value)) as JSONSchema

/** The tools, in a fixed order, so every turn sends the same bytes and the cache holds. None has `execute`: the Workflow runs them. */
/** ask_questions, in the draft's loop and the editor's chat. The Workflow runs it: see ./questions.ts. */
export const ASK_QUESTIONS_TOOL: Tool = {
  name: ASK_QUESTIONS,
  description: `Asks the creator 1 to ${MAX_QUESTIONS} short questions and waits for the answers, which come back as this call's result. Each choice question also lets the creator write their own answer, and they can skip the questions. Call it alone, with no other tool in the same turn.`,
  inputSchema: jsonSchema(AskQuestionsInput),
}

export const TOOLS: Tool[] = [...DRAFT_TOOLS.map((name) => ({ name, description: DESCRIPTIONS[name], inputSchema: jsonSchema(INPUTS[name]) })), ASK_QUESTIONS_TOOL]

/**
 * What every turn reads first, after the system prompt: the transcript, the storyboard sheets and the canvas. It never
 * changes during a run, so the cache holds it. Styles and uploads come later, when Glendy asks for them with tools.
 */
export function contextParts({ segments, sheets, durationMs }: DraftInput, aspect: Aspect, brandKit: BrandKit = EMPTY_BRAND_KIT): ContentPart[] {
  const transcript = segments.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
  const height = Math.round(DESIGN_WIDTH / ASPECT_RATIO[aspect])
  const brandLine = brandKitPromptLine(brandKit)
  return [
    { type: 'text', content: `The video is ${durationMs} ms long.\n\nTranscript:\n${transcript.length ? JSON.stringify(transcript) : '(no speech)'}\n\n${VIDEO_RULE}` },
    ...sheets.flatMap((sheet, i): ContentPart[] => [
      { type: 'text', content: `Storyboard sheet ${i + 1}: startMs ${sheet.startMs}, intervalMs ${sheet.intervalMs}, ${sheet.columns} columns, ${sheet.rows} rows.` },
      { type: 'image', source: { type: 'data', value: Buffer.from(sheet.jpeg).toString('base64'), mimeType: 'image/jpeg' } },
    ]),
    { type: 'text', content: `The canvas is ${DESIGN_WIDTH} px wide and ${height} px tall (${aspect}). Write at most ${MAX_DRAFT_SLIDES} slides.` },
    ...(brandLine ? [{ type: 'text' as const, content: brandLine }] : []),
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

/** list_uploads' answer: one page of uploads with metadata and the cursor for the next page. */
export function uploadsText(assets: BrandAssetView[], nextCursor: string | null, options: { type?: BrandAssetKind | null; paged?: boolean } = {}) {
  if (assets.length === 0) {
    if (options.paged) return 'No more uploads.'
    return options.type ? `The creator has no ${options.type} uploads yet.` : 'The creator has no uploads yet.'
  }
  const uploads = assets.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.kind,
    width: a.width,
    height: a.height,
    created: a.createdAt.toISOString().slice(0, 10),
    description: a.description,
    tags: a.tags ?? [],
  }))
  return `The creator's uploads, newest first:\n${JSON.stringify({ uploads, nextCursor })}`
}

/** get_upload's answer: the upload's metadata and, when available, its image as model input. */
export function uploadParts(asset: BrandAssetDetail, image: { key: string; contentType: string } | null): (TextPart | StoredImage)[] {
  const details = {
    id: asset.id,
    name: asset.name,
    type: asset.kind,
    width: asset.width,
    height: asset.height,
    created: asset.createdAt.toISOString().slice(0, 10),
    description: asset.description,
    tags: asset.tags ?? [],
    ...(asset.colors?.length && { colors: asset.colors }),
    ...(asset.visibleText && { visibleText: asset.visibleText }),
  }
  const note = image
    ? `Use "upload:${asset.id}" in a photo layer to place it on a slide.`
    : `The image preview is unavailable (unsupported format, oversized, or missing). You can still reference "upload:${asset.id}" if it fits.`
  return [
    { type: 'text', content: `Upload "${asset.name}":\n${JSON.stringify(details)}\n${note}` },
    ...(image ? [{ type: 'image' as const, source: { type: 'r2' as const, key: image.key, mimeType: image.contentType } }] : []),
  ]
}

/** What the loop holds between tool calls: the outline, and each slide by index (null where none is written) with its status. */
export type DraftState = { plan: DraftPlan | null; slides: (Slide | null)[]; slideStatus: SlideStatus[] }
/** What the run has used of its limits so far. */
export type Usage = { renders: Map<number, number>; frames: number; uploads: number; sheets: number }

/** What a tool call comes to: a change to the draft, an action for the Workflow to take, or an error for the model. */
export type Checked =
  | { kind: 'styles' }
  | { kind: 'style'; styleId: string }
  | { kind: 'uploads'; type: BrandAssetKind | null; cursor: string | null; limit: number }
  | { kind: 'upload'; uploadId: string }
  | { kind: 'edit'; state: DraftState; text: string }
  | { kind: 'render'; state: DraftState; index: number }
  | { kind: 'sheet'; state: DraftState }
  | { kind: 'frame'; ms: number }
  | { kind: 'finish' }
  | { kind: 'error'; text: string }

const moved = <T>(list: readonly T[], from: number, to: number) => {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}
const without = <T>(list: readonly T[], at: number) => list.filter((_, i) => i !== at)
const pad = <T>(list: readonly T[], length: number, fill: T) => [...list, ...Array<T>(Math.max(0, length - list.length)).fill(fill)]
const HEX = /^#[0-9a-f]{6}$/i
// Ids from the tool call's id, so replaying a call rebuilds the same slide.
const idFrom = (prefix: string, callId: string, suffix = '') => `${prefix}_${callId.replace(/[^A-Za-z0-9]/g, '').slice(-12).padStart(8, '0')}${suffix}`

/** Validates a call and works out what it does. Pure: the same state and call always come to the same thing. */
export function checkCall(state: DraftState, call: ToolCall, aspect: Aspect, usage: Usage, durationMs: number, photos: PhotoLookup = NO_PHOTOS): Checked {
  const name = call.name as DraftTool
  const schema = INPUTS[name] as z.ZodType | undefined
  if (!schema) return { kind: 'error', text: `There is no tool named ${call.name}.` }
  const parsed = schema.safeParse(call.input)
  if (!parsed.success) return { kind: 'error', text: `That input does not fit the tool: ${z.prettifyError(parsed.error)}` }
  const slideAt = (index: number) => (index >= 0 && index < state.slides.length && state.slides[index] ? state.slides[index] : null)
  switch (name) {
    case 'list_styles':
      return { kind: 'styles' }
    case 'get_style':
      return { kind: 'style', styleId: (parsed.data as z.infer<typeof INPUTS.get_style>).styleId }
    case 'list_uploads': {
      const raw = parsed.data as z.infer<typeof INPUTS.list_uploads>
      const trimmedType = raw.type.trim().toLowerCase()
      let type: BrandAssetKind | null = null
      if (trimmedType && trimmedType !== 'all') {
        if (!(BRAND_ASSET_KINDS as readonly string[]).includes(trimmedType))
          return { kind: 'error', text: `Unknown upload type "${raw.type}". Use ${BRAND_ASSET_KINDS.map((k) => `"${k}"`).join(', ')}, or "" for all types.` }
        type = trimmedType as BrandAssetKind
      }
      const cursor = raw.cursor.trim() || null
      if (cursor !== null && !cursorSchema.safeParse(cursor).success)
        return { kind: 'error', text: 'That cursor is not valid. Call list_uploads with cursor "" to start from the first page.' }
      const limit = raw.limit === 0 ? DEFAULT_UPLOAD_LIMIT : raw.limit
      if (limit < 1 || limit > MAX_UPLOAD_LIMIT) return { kind: 'error', text: `limit must be between 1 and ${MAX_UPLOAD_LIMIT}, or 0 for ${DEFAULT_UPLOAD_LIMIT}.` }
      return { kind: 'uploads', type, cursor, limit }
    }
    case 'get_upload': {
      const uploadId = (parsed.data as z.infer<typeof INPUTS.get_upload>).uploadId.trim()
      if (!uploadId) return { kind: 'error', text: 'Provide an uploadId from list_uploads.' }
      if (usage.uploads >= MAX_UPLOAD_VIEWS) return { kind: 'error', text: `You inspected ${MAX_UPLOAD_VIEWS} uploads already.` }
      return { kind: 'upload', uploadId }
    }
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
        slides: input.slides.map((s) => ({ idea: s.idea.slice(0, 300), layout: s.layout.slice(0, 60), content: s.content.slice(0, 12).map((line) => line.slice(0, 200)) })),
      }
      // Every planned slide gets a place, so each can later be written alone.
      const count = Math.max(plan.slides.length, state.slides.length)
      const next = { plan, slides: pad(state.slides, count, null), slideStatus: pad(state.slideStatus, count, 'queued') }
      return { kind: 'edit', state: next, text: `Saved the outline: ${plural(plan.slides.length, 'slide')}.` }
    }
    case 'write_slide': {
      const { index, layers } = parsed.data as z.infer<typeof INPUTS.write_slide>
      if (!state.plan) return { kind: 'error', text: 'Call set_outline first.' }
      if (index < 0 || index >= MAX_DRAFT_SLIDES) return { kind: 'error', text: `Slides are numbered 0 to ${MAX_DRAFT_SLIDES - 1}.` }
      const { slide, dropped } = buildSlide(idFrom('sl', call.id), layers, aspect, call.id, photos)
      if (JSON.stringify(slide).length > MAX_SLIDE_BYTES) return { kind: 'error', text: `Slide ${index} is too big to save. Use fewer, simpler layers.` }
      const slides = pad(state.slides, index, null)
      slides[index] = slide
      const slideStatus = turnTo(pad(state.slideStatus, index + 1, 'queued'), index, 'designing')
      const text = [
        `Saved slide ${index}: ${plural(slide.layers.length, 'layer')}.`,
        ...(dropped.length ? [`The sanitizer took out ${dropped.join(', ')}. Only the allowed tags and inline styles; a photo goes in its own layer.`] : []),
      ].join(' ')
      return { kind: 'edit', state: { ...state, slides, slideStatus }, text }
    }
    case 'render_slide': {
      const { index } = parsed.data as z.infer<typeof INPUTS.render_slide>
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
      return { kind: 'edit', state: { plan, slides: without(state.slides, index), slideStatus: without(state.slideStatus, index) }, text: `Deleted slide ${index}.` }
    }
    case 'move_slide': {
      const { from, to } = parsed.data as z.infer<typeof INPUTS.move_slide>
      const count = Math.max(state.slides.length, state.plan?.slides.length ?? 0)
      if (from < 0 || from >= count || to < 0 || to >= count) return { kind: 'error', text: `Slides are numbered 0 to ${count - 1}.` }
      const plan = state.plan && { ...state.plan, slides: moved(pad(state.plan.slides, count, { idea: '', layout: '', content: [] }), from, to) }
      const next = { plan, slides: moved(pad(state.slides, count, null), from, to), slideStatus: moved(pad(state.slideStatus, count, 'queued'), from, to) }
      return { kind: 'edit', state: next, text: `Moved slide ${from} to ${to}.` }
    }
    case 'finish':
      if (!state.slides.some(Boolean)) return { kind: 'error', text: 'Write at least one slide first.' }
      return { kind: 'finish' }
  }
}

/**
 * One of the model's layers as a slide's layer, `i` its place: a photo layer when it names a photo `photos` found, else
 * markup sanitized with no images. Its box is kept on the canvas at its size, px turned into fractions. Null when its
 * markup is too long or its photo was not found. `dropped` collects what was taken out.
 */
export function buildLayer(l: z.infer<typeof layerInput>, i: number, callId: string, height: number, dropped?: Set<string>, photos: PhotoLookup = NO_PHOTOS): Layer | null {
  const id = idFrom('ly', callId, String(i).padStart(2, '0'))
  const w = clamp(l.width, 1, DESIGN_WIDTH)
  const h = clamp(l.height, 1, height)
  const box = { x: round(clamp(l.left, 0, DESIGN_WIDTH - w) / DESIGN_WIDTH), y: round(clamp(l.top, 0, height - h) / height), w: round(w / DESIGN_WIDTH), h: round(h / DESIGN_WIDTH) }
  const opacity = clamp(l.opacity ?? 1)
  if (l.photo) {
    const found = sourceKey(l.photo) ? photos(l.photo) : undefined
    if (!found) {
      dropped?.add(`photo layer "${l.name}" (photo is "frame:<ms>" inside the video, or "upload:<id>" from the list)`)
      return null
    }
    const crop = l.crop ? { zoom: clamp(l.crop.zoom, 1, MAX_ZOOM), cx: clamp(l.crop.cx), cy: clamp(l.crop.cy), rotation: clamp(l.crop.rotation, -180, 180) } : DEFAULT_CROP
    return { id, type: 'photo', ...box, rotation: 0, opacity, photoId: found.photoId, crop }
  }
  const html = sanitizeHtml(l.html, { images: false })
  if (dropped) for (const what of removed(l.html, html)) dropped.add(what)
  if (html.length > MAX_HTML) {
    dropped?.add(`layer "${l.name}" (its markup is over ${MAX_HTML} characters)`)
    return null
  }
  return {
    id,
    type: 'html',
    ...box,
    rotation: 0,
    opacity,
    name: l.name.slice(0, 80) || 'Layer',
    html,
  }
}

/** The model's layers as a slide. `dropped` names what the sanitizer took out, for the model. */
function buildSlide(id: string, layers: z.infer<typeof layerInput>[], aspect: Aspect, callId: string, photos: PhotoLookup): { slide: Slide; dropped: string[] } {
  const height = DESIGN_WIDTH / ASPECT_RATIO[aspect]
  const dropped = new Set<string>()
  const built = layers.slice(0, MAX_LAYERS).flatMap((l, i) => buildLayer(l, i, callId, height, dropped, photos) ?? [])
  return { slide: { id, layers: built }, dropped: [...dropped] }
}

/** The items of an array in a streaming tool input that are complete: every one once the input ended, else all but the last, which may still grow. */
export const completeItems = (items: unknown, ended: boolean): unknown[] => (Array.isArray(items) ? items.slice(0, ended ? undefined : -1) : [])

/** How much of a streaming write_slide call is built: the raw layers read, the valid ones among them, and their layers. */
export type Built = { read: number; valid: number; layers: Layer[] }

/**
 * What a write_slide call's input builds so far, from its input as it streams: its index once known, and its layers
 * that are complete and valid, built as the call builds them. A layer is complete once the next one starts or the input
 * ends, and never changes after, so `built` keeps the layers built from earlier reads and only new ones are built. Null
 * before the index.
 */
export function previewSlide(callId: string, input: unknown, ended: boolean, aspect: Aspect, built: Built = { read: 0, valid: 0, layers: [] }): BuildingSlide | null {
  const { index, layers } = (input ?? {}) as { index?: unknown; layers?: unknown }
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= MAX_DRAFT_SLIDES) return null
  const complete = completeItems(layers, ended)
  const height = DESIGN_WIDTH / ASPECT_RATIO[aspect]
  for (; built.read < complete.length && built.valid < MAX_LAYERS; built.read++) {
    const parsed = layerInput.safeParse(complete[built.read])
    if (!parsed.success) continue
    const layer = buildLayer(parsed.data, built.valid++, callId, height)
    if (layer) built.layers.push(layer)
  }
  return { index, slide: { id: idFrom('sl', callId), layers: [...built.layers] } }
}

type StreamedCall = { type: 'call'; id: string; name: string; args: string; ended: boolean; input: unknown; parsedAt: number; built: Built }

/**
 * Follows an answer as it streams as message `seq`, and saves what it shows as that changes, one save at a time with
 * the newest waiting, each call's input parsed once per change:
 * - `live`, the live reply: its text and tool calls in order, each call `writing` until its input ends and `queued`
 *   after, and `thinking` until the model says or calls something, and again whenever it starts to think. At most once
 *   every `ms`, at once when a call starts or ends or the answer ends.
 * - `building`, the slides its write_slide calls build so far, when one starts or gains a layer. At most once every
 *   `ms` while the input streams, at once when a call ends.
 * `building` is what the last save of the slides was given; `done` waits for the saves.
 */
export function watchAnswer(
  seq: number,
  aspect: Aspect,
  save: { live: (live: LiveReply) => Promise<void>; building: (building: BuildingSlide[]) => Promise<void> },
  ms = 300,
) {
  const parts: ({ type: 'text'; text: string } | StreamedCall)[] = []
  const calls = new Map<string, StreamedCall>()
  let thinking = true
  const lives = throttledSaves(save.live, ms)
  const slides = throttledSaves(save.building, ms)
  const inputOf = (call: StreamedCall) => {
    if (call.parsedAt !== call.args.length) Object.assign(call, { input: parsePartialJSON(call.args), parsedAt: call.args.length })
    return call.input
  }
  const reply = (): LiveReply => ({
    seq,
    thinking,
    parts: parts.map((p) => (p.type === 'text' ? { ...p } : { type: 'call', id: p.id, name: p.name, facts: factsOf(inputOf(p)) })),
    status: Object.fromEntries([...calls.values()].map((c) => [c.id, c.ended ? 'queued' : 'writing'])),
  })
  const previews = () => [...calls.values()].flatMap((c) => (c.name === 'write_slide' ? (previewSlide(c.id, inputOf(c), c.ended, aspect, c.built) ?? []) : []))
  return {
    onChunk(chunk: StreamChunk) {
      const call = 'toolCallId' in chunk && typeof chunk.toolCallId === 'string' ? calls.get(chunk.toolCallId) : undefined
      let now = false
      if (chunk.type === 'REASONING_START') thinking = now = true
      else if (chunk.type === 'TEXT_MESSAGE_CONTENT') {
        thinking = false
        const last = parts.at(-1)
        if (last?.type === 'text') last.text += chunk.delta
        else parts.push({ type: 'text', text: chunk.delta })
      } else if (chunk.type === 'TOOL_CALL_START') {
        thinking = false
        const started: StreamedCall = { type: 'call', id: chunk.toolCallId, name: chunk.toolCallName, args: '', ended: false, input: undefined, parsedAt: -1, built: { read: 0, valid: 0, layers: [] } }
        parts.push(started)
        calls.set(started.id, started)
        now = true
      } else if (chunk.type === 'TOOL_CALL_ARGS') {
        if (call) call.args += chunk.delta
      } else if (chunk.type === 'TOOL_CALL_END') {
        // An adapter that sends no deltas sends the whole input here.
        if (call) Object.assign(call, { ended: true, args: call.args || JSON.stringify(chunk.input ?? {}) })
        now = true
      } else if (chunk.type === 'RUN_FINISHED') now = true
      else return
      lives.check(now, () => {
        const value = reply()
        return { value, key: JSON.stringify(value) }
      })
      if (call?.name === 'write_slide' && (chunk.type === 'TOOL_CALL_ARGS' || chunk.type === 'TOOL_CALL_END'))
        slides.check(chunk.type === 'TOOL_CALL_END', () => {
          const value = previews()
          return { value, key: value.map((b) => `${b.index}:${b.slide.layers.length}`).join() }
        })
    },
    get building() {
      return slides.saved ?? []
    },
    done: async () => {
      await Promise.all([lives.done(), slides.done()])
    },
  }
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

/** The tool calls the history answered, in order, each with whether its answer was an error. */
function answered(history: StoredMessage[]) {
  const failed = new Map(history.flatMap((r) => r.content.flatMap((m) => (m.role === 'tool' && m.toolCallId ? [[m.toolCallId, m.error !== undefined] as const] : []))))
  return history.flatMap(toolCalls).filter((c) => failed.has(c.id)).map((c) => ({ ...c, failed: failed.get(c.id) }))
}

/** The draft as the history left it: every answered call that changed it, applied again in order. */
export function replay(history: StoredMessage[], aspect: Aspect, durationMs: number, photos: PhotoLookup = NO_PHOTOS): { state: DraftState; usage: Usage } {
  const usage: Usage = { renders: new Map(), frames: 0, uploads: 0, sheets: 0 }
  let state: DraftState = { plan: null, slides: [], slideStatus: [] }
  for (const call of answered(history)) {
    const checked = checkCall(state, call, aspect, usage, durationMs, photos)
    if ('state' in checked) state = checked.state
    if (call.failed) continue
    if (checked.kind === 'render') usage.renders.set(checked.index, (usage.renders.get(checked.index) ?? 0) + 1)
    else if (checked.kind === 'sheet') usage.sheets++
    else if (checked.kind === 'frame') usage.frames++
    else if (checked.kind === 'upload') usage.uploads++
  }
  return { state, usage }
}

/** Every photo source the write_slide calls in `messages` name, for the Workflow to resolve before it replays them. */
export const photoSources = (messages: StoredMessage[]): PhotoSource[] =>
  messages.flatMap(toolCalls).flatMap((c) => {
    if (c.name !== 'write_slide') return []
    const parsed = INPUTS.write_slide.safeParse(c.input)
    return parsed.success ? parsed.data.layers.flatMap((l) => (l.photo ? [l.photo] : [])) : []
  })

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
  const uploads = shown.filter((id) => calls.get(id)?.name === 'get_upload')
  const sheets = shown.filter((id) => calls.get(id)?.name === 'render_carousel')
  const stale = new Set([
    ...renders.filter((id) => latest.get(indexOf(id)) !== id),
    ...frames.slice(0, -KEPT_FRAME_VIEWS),
    ...uploads.slice(0, -KEPT_UPLOAD_VIEWS),
    ...sheets.slice(0, -1),
  ])
  const stub = (id: string) => {
    const call = calls.get(id)
    if (call?.name === 'render_slide') return `[The picture of this render of slide ${indexOf(id)} was removed to save space: the slide was rendered again later.]`
    if (call?.name === 'render_carousel') return '[The picture of this render of the whole carousel was removed to save space: it was rendered again later.]'
    if (call?.name === 'get_upload') return `[The picture of upload ${(call.input as { uploadId?: unknown } | undefined)?.uploadId ?? ''} was removed to save space.]`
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

/** A stored message's content for the model: each image read back as `image(key)` gives it, or a line of text when it is gone. */
export const storedParts = (content: StoredModelMessage['content'], image: (key: string) => string | undefined): ModelMessage['content'] =>
  Array.isArray(content)
    ? content.map((p): ContentPart => {
        if (p.type !== 'image') return p
        const value = image(p.source.key)
        return value === undefined ? { type: 'text', content: MISSING_IMAGE } : { type: 'image', source: { type: 'data', value, mimeType: p.source.mimeType } }
      })
    : content

/**
 * The request for the next turn: the system prompt and tools, the context and the creator's request as the first
 * message, then the trimmed history with each image read back as `image(key)` gives it, or a line of text when it is
 * gone. Two cache breakpoints: after
 * the first message, which never changes, and at the end, so the next turn reads this one's whole prefix. They are
 * Anthropic's `cache_control`, in the part metadata that other providers' adapters ignore.
 */
export function draftRequest(threadId: string, context: ContentPart[], history: StoredMessage[], image: (key: string) => string | undefined): DraftRequest {
  const [request, ...rest] = trimHistory(history).flatMap((r) => r.content)
  const parts = (content: StoredModelMessage['content']) => storedParts(content, image)
  const messages: ModelMessage[] = [{ ...request, content: [...context, ...(parts(request.content) as ContentPart[])] }, ...rest.map((m) => ({ ...m, content: parts(m.content) }))]
  const mark = (m: ModelMessage) => {
    if (Array.isArray(m.content) && m.content.length) m.content = [...m.content.slice(0, -1), { ...m.content[m.content.length - 1], ...BREAKPOINT }]
  }
  mark(messages[0])
  if (messages.length > 1) mark(messages[messages.length - 1])
  return { threadId, systemPrompts: [SYSTEM_PROMPT], tools: TOOLS, messages }
}
