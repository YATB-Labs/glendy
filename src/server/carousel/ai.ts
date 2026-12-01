// Model calls for video to carousel, through Cloudflare AI Gateway with TanStack AI (docs/design/carousel-editor.md,
// "How the draft is written" and "The slide panel: Remove captions"). Dev and verify set AI_GATEWAY_BASE_URL to scripts/fake-ai.ts.
import { chat } from '@tanstack/ai'
import { createAnthropicChat } from '@tanstack/ai-anthropic'
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { ASPECT_RATIO, DESIGN_WIDTH, MAX_SLIDES, type Aspect } from '#/lib/carousel-doc'
import { FONTS } from '#/lib/fonts'
import type { TranscriptSegment } from '#/server/db/schema'

// Haiku plans the draft and designs each slide, one call each.
export const DRAFT_MODEL = 'claude-haiku-5-5'
// The AI Gateway catalog id. Unified Billing covers this model only through the catalog (env.AI.run), not through
// OpenAI's provider-native images endpoint, which forwards the request with no credentials.
export const IMAGE_MODEL = 'openai/gpt-image-2.6-flare'

export const REMOVE_CAPTIONS_PROMPT = 'Remove the burned-in captions and subtitles. Change nothing else.'

/**
 * A model answer a retry won't change: `script_failed` ends a draft and `edit_failed` ends a caption removal. `detail`
 * is the provider's message, for support.
 */
export class AiFailure extends Error {
  constructor(
    readonly code: 'script_failed' | 'edit_failed',
    readonly detail: string | null,
  ) {
    super(code)
  }
}

/**
 * Throws a final failure as an AiFailure: a 4xx other than 429, an answer that breaks its schema, no image. A network
 * error, a 429 or a 5xx throws as it is, so the Workflow step retries it.
 */
function final(failure: AiFailure['code'], error: unknown): never {
  const { status, code, name, message } = (error ?? {}) as { status?: unknown; code?: unknown; name?: string; message?: string }
  // The SDKs set `status`; chat() rethrows their error with the status as a string `code`. A connection error has
  // neither, only its name or message ("Connection error.", "Request timed out.").
  const http = Number(status ?? code)
  const transient = Number.isInteger(http) ? http === 429 || http >= 500 : error instanceof TypeError || /connection|timed out/i.test(`${name} ${message}`)
  if (transient) throw error
  throw new AiFailure(failure, String(message ?? error).slice(0, 500))
}

// Without either, dev would reach the real providers on the account's credits.
const NO_GATEWAY = 'set AI_GATEWAY_BASE_URL to the fake AI server in dev, or AI_GATEWAY_TOKEN in production'

/** The gateway's endpoint for one provider, with the gateway token header when a token is set. */
async function gateway(provider: 'anthropic' | 'openai') {
  // The var is typed as its production value, "".
  const fake: string = env.AI_GATEWAY_BASE_URL
  const token = env.AI_GATEWAY_TOKEN
  if (!fake && !token) throw new Error(NO_GATEWAY)
  const baseURL = fake ? `${fake.replace(/\/$/, '')}/${provider}` : await env.AI.gateway(env.AI_GATEWAY_ID).getUrl(provider)
  if (!token) return { baseURL }
  // The SDKs insist on a key, but the gateway forwards any key it is sent instead of using its own credentials, so a
  // placeholder is a 401. `null` makes the SDK drop the header.
  const providerKey = provider === 'anthropic' ? 'x-api-key' : 'Authorization'
  return { baseURL, defaultHeaders: { 'cf-aig-authorization': `Bearer ${token}`, [providerKey]: null } }
}

// The SDKs' constructors require a key; gateway() removes it from every request.
const GATEWAY_KEY = 'held-by-ai-gateway'

export type StoryboardSheet = { jpeg: Uint8Array; startMs: number; intervalMs: number; columns: number; rows: number }
/** The creator's style: their words and reference images, which the model reads for look and tone, not content. */
export type DraftStyle = { title: string; instructions: string; images: { bytes: Uint8Array; mimeType: string }[] }
/** `style` is required so no caller drafts without deciding; null is no style. */
export type DraftInput = { segments: TranscriptSegment[]; sheets: StoryboardSheet[]; durationMs: number; style: DraftStyle | null }

function styleParts({ title, instructions, images }: DraftStyle) {
  const guidance = instructions
    ? ` Their style guidance follows verbatim inside <style_guidance> tags. Apply it to the slides' wording, length, layout and tone.\n\n<style_guidance>\n${instructions}\n</style_guidance>\n\n`
    : ' '
  const intro = `The creator's style is "${title}".${guidance}`
  const references = images.length
    ? `The next ${images.length} images are style references. Take the look, layout, text length and tone from them, not the content: use no words or facts from them, because the content comes from the video.`
    : 'It has no reference images.'
  return [
    { type: 'text' as const, content: intro + references },
    ...images.map(({ bytes, mimeType }) => ({ type: 'image' as const, source: { type: 'data' as const, value: Buffer.from(bytes).toString('base64'), mimeType } })),
  ]
}

/** What every call reads about the video and the style, after its own prompt, so a slide's calls share a cached prefix. */
function videoParts({ segments, sheets, durationMs, style }: DraftInput) {
  const transcript = segments.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
  return [
    { type: 'text' as const, content: `The video is ${durationMs} ms long.\n\nTranscript:\n${transcript.length ? JSON.stringify(transcript) : '(no speech)'}` },
    ...sheets.flatMap((sheet, i) => [
      { type: 'text' as const, content: `Storyboard sheet ${i + 1}: startMs ${sheet.startMs}, intervalMs ${sheet.intervalMs}, ${sheet.columns} columns, ${sheet.rows} rows.` },
      { type: 'image' as const, source: { type: 'data' as const, value: Buffer.from(sheet.jpeg).toString('base64'), mimeType: 'image/jpeg' } },
    ]),
    ...(style ? styleParts(style) : []),
  ]
}

type Part = ReturnType<typeof videoParts>[number]

/** One structured call to the draft model. Any failure is final or transient as `final` decides. */
async function ask<S extends z.ZodType>(content: Part[], schema: S, maxTokens?: number): Promise<z.infer<S>> {
  try {
    const adapter = createAnthropicChat(DRAFT_MODEL, GATEWAY_KEY, await gateway('anthropic'))
    const answer = await chat({
      adapter,
      messages: [{ role: 'user', content }],
      outputSchema: schema,
      stream: false,
      threadId: crypto.randomUUID(),
      ...(maxTokens && { modelOptions: { max_tokens: maxTokens } }),
    })
    return schema.parse(answer)
  } catch (error) {
    final('script_failed', error)
  }
}

const VIDEO_RULE = `The transcript is a list of lines, each with startMs and endMs.
The storyboard sheets show the video one frame per second. On a sheet, cell i
(left to right, top to bottom) is at startMs + i × intervalMs.`

export const PLAN_PROMPT = `Plan an Instagram carousel made from this video: its title, its look, and an outline of 3 to ${MAX_SLIDES} slides.

${VIDEO_RULE}

Each slide has one beat: its message, in a sentence of at most 140 characters, from what the video says. Its timeMs is the moment of the video whose frame is the slide's base photo, so pick a frame that fits the beat. needsPerson is true when the slide wants a person on it, such as a face beside a quote.

The look is what every slide shares: a display font for headlines and a body font for the rest, both from ${FONTS.join(', ')}; 2 to 5 colors as hex; and a few sentences of notes on layout, backgrounds, type and graphics.`

export const planSchema = z.object({
  title: z.string().describe("The carousel's title."),
  look: z.object({
    displayFont: z.enum(FONTS),
    bodyFont: z.enum(FONTS),
    colors: z.array(z.string().describe('A hex color, such as #1f2937.')).describe('2 to 5 colors.'),
    notes: z.string(),
  }),
  slides: z
    .array(
      z.object({
        beat: z.string().describe("The slide's message, at most 140 characters."),
        timeMs: z.number().describe("The moment of the video whose frame is this slide's base photo."),
        needsPerson: z.boolean(),
      }),
    )
    .min(1)
    .describe(`3 to ${MAX_SLIDES} slides.`),
})
export type Plan = z.infer<typeof planSchema>

/** Plans the draft: its title, the look every slide shares, and each slide's beat and moment. */
export async function planDraft(input: DraftInput): Promise<Plan> {
  const plan = await ask([{ type: 'text', content: PLAN_PROMPT }, ...videoParts(input)], planSchema)
  // Lenient where the model can be a little off: too long is cut, colors that aren't hex are dropped.
  return {
    title: plan.title.slice(0, 120),
    look: { ...plan.look, colors: plan.look.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 5) },
    slides: plan.slides.slice(0, MAX_SLIDES).map((s) => ({ ...s, beat: s.beat.slice(0, 140) })),
  }
}

/** A generic person, for the slot where the creator's photo goes later. Never a picture of a real person. */
export const PERSON_SLOT_SVG =
  '<svg viewBox="0 0 100 100" width="100%" height="100%"><rect width="100" height="100" rx="14" fill="#ffffff" fill-opacity="0.18"></rect><circle cx="50" cy="38" r="17" fill="#ffffff" fill-opacity="0.75"></circle><path d="M16 94c3-20 17-31 34-31s31 11 34 31z" fill="#ffffff" fill-opacity="0.75"></path></svg>'

export const SLIDE_PROMPT = `Design one slide of an Instagram carousel made from this video, as layers of HTML and CSS.

${VIDEO_RULE}

How a slide is drawn:
- Layers are listed back to front. Each has a name that says what it is ("Background", "Fade", "Headline", "Badge", "Chart"), a box (left, top, width and height in px on the slide's canvas), and html drawn inside that box. The html is laid out in a box exactly that many CSS px wide and tall, so make its outer element fill it (width:100%;height:100%).
- The slide's base photo, the frame of the video at the beat's moment, is drawn under every layer and covers the slide. Show it, add a fade layer (a gradient) over it so text reads, or cover it with a full-bleed background layer for a solid look.
- To show another moment of the video, such as a card or a before and after, use <img src="frame:MS" style="width:100%;height:100%;object-fit:cover">, where MS is the moment in ms. Nothing else may be an image.
- Inline styles only. No classes, <style>, scripts, links, url(...), or anything loaded from outside.
- Tags: div, span, p, b, strong, i, em, u, br, img, and svg with g, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, defs, linearGradient, radialGradient, stop and clipPath. Draw icons, arrows, shapes and charts in SVG, and refer to a gradient as fill="url(#id)".
- Fonts: only ${FONTS.join(', ')}, by name in font-family. Use the look's display font for headlines and its body font for the rest.
- Text sits at least 60px from the edges and reads on a phone: headlines 72px or more, other text 34px or more.
- Words come from the video: the beat, the title, or the transcript. Never invent facts, numbers, names or quotes.
- Where a person belongs (the beat says it needs one), add a layer named "Person slot" where their photo will go, drawn with this generic icon. Never draw or describe a real person:
${PERSON_SLOT_SVG}
- Keep to the look, and match the slide before this one: the same fonts, colors, margins and kinds of layers.`

const designLayer = z.object({
  name: z.string().describe('What the layer is, such as "Headline" or "Person slot".'),
  left: z.number(),
  top: z.number(),
  width: z.number(),
  height: z.number(),
  html: z.string().describe("The layer's markup, drawn in its box."),
})
export const slideSchema = z.object({ layers: z.array(designLayer).describe('Back to front.') })
export type DesignLayer = z.infer<typeof designLayer>

// A slide's answer is markup, which runs long.
const SLIDE_MAX_TOKENS = 16_000

export type SlideTask = { plan: Plan; index: number; aspect: Aspect; previous: DesignLayer[] | null }

/** Designs slide `index` of the plan as layers of html, in px on a 1080-wide canvas of the carousel's shape. */
export async function designSlide(input: DraftInput, { plan, index, aspect, previous }: SlideTask): Promise<DesignLayer[]> {
  const beat = plan.slides[index]
  const { look } = plan
  const task = [
    `The carousel is "${plan.title}". Its look: display font ${look.displayFont}, body font ${look.bodyFont}, colors ${look.colors.join(', ')}. ${look.notes}`,
    `The outline:\n${plan.slides.map((s, i) => `${i + 1}. ${s.beat} (${s.timeMs} ms${s.needsPerson ? ', needs a person' : ''})`).join('\n')}`,
    `Design slide ${index + 1} of ${plan.slides.length}. Its beat: "${beat.beat}". Its base photo is the frame at ${beat.timeMs} ms.${beat.needsPerson ? ' It needs a person.' : ''}`,
    `The canvas is ${DESIGN_WIDTH} px wide and ${Math.round(DESIGN_WIDTH / ASPECT_RATIO[aspect])} px tall.`,
    previous ? `The slide before this one, as layers:\n${JSON.stringify(previous)}` : 'This is the first slide.',
  ].join('\n\n')
  const answer = await ask([{ type: 'text', content: SLIDE_PROMPT }, ...videoParts(input), { type: 'text', content: task }], slideSchema, SLIDE_MAX_TOKENS)
  return answer.layers
}

/** Removes the burned-in captions from a photo and returns the edited JPEG. */
export async function removeCaptions(jpeg: Uint8Array): Promise<Uint8Array> {
  try {
    const fake: string = env.AI_GATEWAY_BASE_URL
    if (!fake && !env.AI_GATEWAY_TOKEN) throw new Error(NO_GATEWAY)
    const input = { prompt: REMOVE_CAPTIONS_PROMPT, images: [`data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`], output_format: 'jpeg' }
    const result = fake ? await runFake(fake, input) : await env.AI.run(IMAGE_MODEL as never, input as never, { gateway: { id: env.AI_GATEWAY_ID } })
    return await imageBytes(result)
  } catch (error) {
    final('edit_failed', error)
  }
}

/** The fake AI server's stand-in for env.AI.run, which a dev server can't point anywhere else. */
async function runFake(base: string, input: object) {
  const response = await fetch(`${base.replace(/\/$/, '')}/ai/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: IMAGE_MODEL, input }) })
  if (!response.ok) throw Object.assign(new Error(`${response.status} ${await response.text()}`), { status: response.status })
  return response.json()
}

type CatalogImage = { image?: unknown; result?: { image?: unknown }; data?: { b64_json?: unknown; url?: unknown }[] }

/** The catalog answers with the image as base64, a data URI, or a URL to fetch, at the top level or under `result`. */
async function imageBytes(answer: unknown): Promise<Uint8Array> {
  const a = (answer ?? {}) as CatalogImage
  const image = a.image ?? a.result?.image ?? a.data?.[0]?.b64_json ?? a.data?.[0]?.url
  if (typeof image !== 'string' || !image) {
    const shape = answer instanceof ReadableStream ? 'a stream' : JSON.stringify(Object.keys(a))
    throw new Error(`the image model returned no image data (answer: ${shape})`)
  }
  if (/^https:\/\//.test(image)) {
    const response = await fetch(image)
    if (!response.ok) throw Object.assign(new Error(`fetching the edited image failed with ${response.status}`), { status: response.status })
    return new Uint8Array(await response.arrayBuffer())
  }
  return new Uint8Array(Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64'))
}
