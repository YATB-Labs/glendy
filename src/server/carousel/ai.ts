// Model calls for video to carousel, through Cloudflare AI Gateway with TanStack AI (docs/design/carousel-editor.md,
// "How the draft is written" and "The Photo panel"). Dev and verify set AI_GATEWAY_BASE_URL to scripts/fake-ai.ts.
import { chat, generateImage } from '@tanstack/ai'
import { createAnthropicChat } from '@tanstack/ai-anthropic'
import { createOpenaiImage } from '@tanstack/ai-openai'
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { MAX_LAYERS, MAX_SLIDES, MAX_TEXT } from '#/lib/carousel-doc'
import type { TranscriptSegment } from '#/server/db/schema'

export const DRAFT_MODEL = 'claude-sonnet-5-5'
export const IMAGE_MODEL = 'gpt-image-2.6-flare'

/** The spec's prompt, verbatim. The transcript and the sheets follow as the message's other parts. */
export const DRAFT_PROMPT = `Convert this video into a carousel.

The transcript is a list of lines, each with startMs and endMs.
The storyboard sheets show the video one frame per second. On a sheet, cell i
(left to right, top to bottom) is at startMs + i × intervalMs.`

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

/** The gateway's endpoint for one provider, with the gateway token header when a token is set. */
async function gateway(provider: 'anthropic' | 'openai') {
  // The var is typed as its production value, "".
  const fake: string = env.AI_GATEWAY_BASE_URL
  const token = env.AI_GATEWAY_TOKEN
  // Without either, a call would reach the real providers through an unauthenticated gateway.
  if (!fake && !token) throw new Error('set AI_GATEWAY_BASE_URL to the fake AI server in dev, or AI_GATEWAY_TOKEN in production')
  const baseURL = fake ? `${fake.replace(/\/$/, '')}/${provider}` : await env.AI.gateway(env.AI_GATEWAY_ID).getUrl(provider)
  if (!token) return { baseURL }
  // The SDKs insist on a key, but the gateway forwards any key it is sent instead of using its own credentials, so a
  // placeholder is a 401. `null` makes the SDK drop the header.
  const providerKey = provider === 'anthropic' ? 'x-api-key' : 'Authorization'
  return { baseURL, defaultHeaders: { 'cf-aig-authorization': `Bearer ${token}`, [providerKey]: null } }
}

// The SDKs' constructors require a key; gateway() removes it from every request.
const GATEWAY_KEY = 'held-by-ai-gateway'

const text = z.object({
  text: z.string().max(MAX_TEXT).describe('The words on the slide.'),
  x: z.number().describe("The text box's left edge, as a fraction of the slide's width."),
  y: z.number().describe("The text box's top edge, as a fraction of the slide's height."),
  size: z.number().describe("The font size, as a fraction of the slide's width."),
})
export const draftSchema = z.object({
  title: z.string().describe("The carousel's title."),
  slides: z
    .array(
      z.object({
        timeMs: z.number().describe("The moment of the video whose frame is this slide's photo."),
        texts: z.array(text).max(MAX_LAYERS),
      }),
    )
    .min(1)
    .max(MAX_SLIDES),
})
export type Draft = z.infer<typeof draftSchema>

export type StoryboardSheet = { jpeg: Uint8Array; startMs: number; intervalMs: number; columns: number; rows: number }
export type DraftInput = { segments: TranscriptSegment[]; sheets: StoryboardSheet[]; durationMs: number }

/** Writes the first draft: the title, and for each slide its moment and its texts. */
export async function writeDraft({ segments, sheets, durationMs }: DraftInput): Promise<Draft> {
  try {
    const transcript = segments.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
    const adapter = createAnthropicChat(DRAFT_MODEL, GATEWAY_KEY, await gateway('anthropic'))
    const content = [
      { type: 'text' as const, content: DRAFT_PROMPT },
      { type: 'text' as const, content: `The video is ${durationMs} ms long.\n\nTranscript:\n${transcript.length ? JSON.stringify(transcript) : '(no speech)'}` },
      ...sheets.flatMap((sheet, i) => [
        { type: 'text' as const, content: `Storyboard sheet ${i + 1}: startMs ${sheet.startMs}, intervalMs ${sheet.intervalMs}, ${sheet.columns} columns, ${sheet.rows} rows.` },
        { type: 'image' as const, source: { type: 'data' as const, value: Buffer.from(sheet.jpeg).toString('base64'), mimeType: 'image/jpeg' } },
      ]),
    ]
    return draftSchema.parse(await chat({ adapter, messages: [{ role: 'user', content }], outputSchema: draftSchema, stream: false, threadId: crypto.randomUUID() }))
  } catch (error) {
    final('script_failed', error)
  }
}

/** Removes the burned-in captions from a photo and returns the edited JPEG. */
export async function removeCaptions(jpeg: Uint8Array): Promise<Uint8Array> {
  try {
    // @tanstack/ai-openai 1.1.1 lists gpt-image-2.5-flare, not 2.6; the endpoint takes any model name.
    const adapter = createOpenaiImage(IMAGE_MODEL as 'gpt-image-2.5-flare', GATEWAY_KEY, await gateway('openai'))
    const result = await generateImage({
      adapter,
      threadId: crypto.randomUUID(),
      prompt: [
        { type: 'text', content: REMOVE_CAPTIONS_PROMPT },
        { type: 'image', source: { type: 'data', value: Buffer.from(jpeg).toString('base64'), mimeType: 'image/jpeg' } },
      ],
      modelOptions: { output_format: 'jpeg' },
    })
    const b64 = result.images[0]?.b64Json
    if (!b64) throw new Error('the image model returned no image data')
    return new Uint8Array(Buffer.from(b64, 'base64'))
  } catch (error) {
    final('edit_failed', error)
  }
}
