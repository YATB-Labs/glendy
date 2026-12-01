// Model calls for video to carousel, through Cloudflare AI Gateway (docs/design/carousel-editor.md, "How the draft is
// written" and "The slide panel: Remove captions"). Dev and verify set AI_GATEWAY_BASE_URL to scripts/fake-ai.ts.
import Anthropic from '@anthropic-ai/sdk'
import { env } from 'cloudflare:workers'
import type { TranscriptSegment } from '#/server/db/schema'

// The model that writes the draft, one turn of its tool loop at a time. One constant, to compare against claude-sonnet-5-5.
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
  // The SDK sets `status`. A connection error has none, only its name or message ("Connection error.", "Request timed out.").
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

// The SDK's constructor requires a key; gateway() removes it from every request.
const GATEWAY_KEY = 'held-by-ai-gateway'

export type StoryboardSheet = { jpeg: Uint8Array; startMs: number; intervalMs: number; columns: number; rows: number }
/** The creator's style: their words and reference images, which the model reads for look and tone, not content. */
export type DraftStyle = { title: string; instructions: string; images: { bytes: Uint8Array; mimeType: string }[] }
/** `style` is required so no caller drafts without deciding; null is no style. */
export type DraftInput = { segments: TranscriptSegment[]; sheets: StoryboardSheet[]; durationMs: number; style: DraftStyle | null }

/** The request for one turn of the draft, as the loop builds it (./draft-agent.ts). The model is always DRAFT_MODEL. */
export type DraftRequest = Omit<Anthropic.MessageCreateParamsStreaming, 'model' | 'stream'>

/**
 * One turn of the draft model: its whole answer to `request`. Streamed, so a long answer keeps the connection busy
 * through the gateway, and collected into one message. Any failure is final or transient as `final` decides.
 */
export async function askDraftModel(request: DraftRequest): Promise<Anthropic.Message> {
  try {
    const client = new Anthropic({ apiKey: GATEWAY_KEY, ...(await gateway('anthropic')) })
    return await client.messages.stream({ ...request, model: DRAFT_MODEL }).finalMessage()
  } catch (error) {
    final('script_failed', error)
  }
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
