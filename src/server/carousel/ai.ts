// Model calls for video to carousel, through Cloudflare AI Gateway with TanStack AI (docs/design/carousel-editor.md,
// "How the draft is written" and "The Photo panel"). Dev and verify set AI_GATEWAY_BASE_URL to scripts/fake-ai.ts.
import { chat, generateImage } from '@tanstack/ai'
import { createAnthropicChat } from '@tanstack/ai-anthropic'
import { createOpenaiImage } from '@tanstack/ai-openai'
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import type { TranscriptSegment } from '#/server/db/schema'

export const DRAFT_MODEL = 'claude-sonnet-5-5'
export const IMAGE_MODEL = 'gpt-image-2.6-flare'
export const MAX_SLIDES = 20

/** The spec's prompt, verbatim. The transcript and the sheets follow as the message's other parts. */
export const DRAFT_PROMPT = `Convert this video into a carousel.

The transcript is a list of lines, each with startMs and endMs.
The storyboard sheets show the video one frame per second. On a sheet, cell i
(left to right, top to bottom) is at startMs + i × intervalMs.`

export const REMOVE_CAPTIONS_PROMPT = 'Remove the burned-in captions and subtitles. Change nothing else.'

/** `script_failed` ends a draft and `edit_failed` ends a caption removal. `detail` is the provider's message, for support. */
export class AiFailure extends Error {
  constructor(
    readonly code: 'script_failed' | 'edit_failed',
    readonly detail: string,
  ) {
    super(code)
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// AI_GATEWAY_BASE_URL is empty in production. It is declared in wrangler.jsonc because local dev reads only declared
// keys from .dev.vars once `secrets` is set. AI_GATEWAY_TOKEN is an optional secret, so Env doesn't type it.
type GatewayEnv = { AI_GATEWAY_ID: string; AI_GATEWAY_BASE_URL?: string; AI_GATEWAY_TOKEN?: string }

/** The gateway's endpoint for one provider, with the gateway token header when a token is set. */
async function gateway(provider: 'anthropic' | 'openai') {
  const config = env as unknown as GatewayEnv
  const baseURL = config.AI_GATEWAY_BASE_URL ? `${config.AI_GATEWAY_BASE_URL.replace(/\/$/, '')}/${provider}` : await env.AI.gateway(config.AI_GATEWAY_ID).getUrl(provider)
  const defaultHeaders = config.AI_GATEWAY_TOKEN ? { 'cf-aig-authorization': `Bearer ${config.AI_GATEWAY_TOKEN}` } : undefined
  return { baseURL, defaultHeaders }
}

// The gateway holds the provider keys, so the SDKs get a placeholder.
const GATEWAY_KEY = 'held-by-ai-gateway'

const text = z.object({
  text: z.string().max(500).describe('The words on the slide.'),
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
        texts: z.array(text).max(100),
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
    throw new AiFailure('script_failed', message(error))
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
    throw new AiFailure('edit_failed', message(error))
  }
}
