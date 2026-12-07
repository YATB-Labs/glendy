// Model calls for video to carousel, through Cloudflare AI Gateway (docs/design/carousel-editor.md, "How the draft is
// written" and "The slide panel: Remove captions"). Dev and verify set AI_GATEWAY_BASE_URL to scripts/fake-ai.ts.
import { chat, maxIterations, type ModelMessage, type StreamChunk, type TokenUsage, type Tool } from '@tanstack/ai'
import { createAnthropicChat } from '@tanstack/ai-anthropic'
import { env } from 'cloudflare:workers'
import type { TranscriptSegment } from '#/server/db/schema'
import type { StoredModelMessage } from './chat'

// The model that writes the draft, one turn of its tool loop at a time. One constant, to compare against claude-sonnet-5-5.
export const DRAFT_MODEL = 'claude-haiku-5-5'
// The AI Gateway catalog id. Unified Billing covers this model only through the catalog (env.AI.run), not through
// OpenAI's provider-native images endpoint, which forwards the request with no credentials.
export const IMAGE_MODEL = 'openai/gpt-image-2.6-flare'

export const REMOVE_CAPTIONS_PROMPT = 'Remove the burned-in captions and subtitles. Change nothing else.'

/**
 * A model answer a retry won't change: `script_failed` ends a draft and `edit_failed` ends a caption removal.
 * `context_too_large` is a request past the model's limits, which only fewer sources fix. `detail` is the provider's
 * message, for support.
 */
export class AiFailure extends Error {
  constructor(
    readonly code: 'script_failed' | 'edit_failed' | 'context_too_large',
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
  // chat() throws the SDK's error with its HTTP status as a string `code`. A connection error has no status, only its
  // name or message ("Connection error.", "Request timed out.").
  const http = Number(status ?? code)
  const transient = Number.isInteger(http) ? http === 429 || http >= 500 : error instanceof TypeError || /connection|timed out/i.test(`${name} ${message}`)
  if (transient) throw error
  const detail = String(message ?? error).slice(0, 500)
  throw new AiFailure(http === 413 || TOO_LONG.test(detail) ? 'context_too_large' : failure, detail)
}

// Anthropic's answers to a request past its limits: "prompt is too long: 215000 tokens > 200000 maximum", a body over
// the request cap (413, request_too_large), and more images than a request takes.
const TOO_LONG = /prompt is too long|request_too_large|request exceeds|too many (images|tokens)|maximum of \d+ (pdf pages|images)/i

// Anthropic refuses a request over 32 MB. A little under, for the headers and the strict tool text.
export const MAX_REQUEST_BYTES = 30 * 1024 * 1024

/** About how many bytes `request` takes as JSON: its system prompts, tools and messages, images as base64. */
export const requestBytes = (request: DraftRequest) => JSON.stringify([request.systemPrompts, request.tools, request.messages]).length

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

// Every turn sends the same tools, so after the first request their text is swapped for the strict text instead of
// parsing and writing again a body that holds every image as base64. A body without that exact text is parsed.
let toolsText: { sent: string; strict: string } | undefined

// shortcut: @tanstack/ai-anthropic 1.2 sends neither a tool's `strict` nor its schema's top-level
// `additionalProperties`, so they go back on here. Drop this once the adapter sends them.
const strictTools: typeof fetch = (input, init) => {
  if (typeof init?.body !== 'string') return fetch(input, init)
  const cached = toolsText
  if (cached && init.body.includes(cached.sent)) return fetch(input, { ...init, body: init.body.replace(cached.sent, () => cached.strict) })
  const body = JSON.parse(init.body) as { tools?: { input_schema: object }[] }
  const sent = body.tools && `"tools":${JSON.stringify(body.tools)}`
  for (const tool of body.tools ?? []) Object.assign(tool, { strict: true, input_schema: { ...tool.input_schema, additionalProperties: false } })
  if (sent) toolsText = { sent, strict: `"tools":${JSON.stringify(body.tools)}` }
  return fetch(input, { ...init, body: JSON.stringify(body) })
}

/** The draft model and its provider's options: the one place to change for another model or provider. */
async function draftModel() {
  return {
    adapter: createAnthropicChat(DRAFT_MODEL, GATEWAY_KEY, { ...(await gateway('anthropic')), fetch: strictTools }),
    // A turn's answer can hold a whole slide of markup, after the model's thinking.
    modelOptions: { max_tokens: 16_000 },
  }
}

type StoryboardSheet = { jpeg: Uint8Array; startMs: number; intervalMs: number; columns: number; rows: number }
/** One source video as the model reads it: who posted it, its transcript and every storyboard sheet. */
export type SourceInput = { sourceId: string; account: string | null; caption: string | null; segments: TranscriptSegment[]; sheets: StoryboardSheet[]; durationMs: number }
/** What the model reads of the board's sources, oldest first. None on a board started from scratch. */
export type DraftInput = { sources: SourceInput[] }

/** One turn of the draft, as the loop builds it (./draft-agent.ts), in no provider's shape. `threadId` names the conversation. */
export type DraftRequest = { threadId: string; systemPrompts: string[]; tools: Tool[]; messages: ModelMessage[] }
/**
 * The model's answer to one turn: its messages, ready to store, and why it stopped. `length` is an answer cut off at
 * the limit, which comes with no messages: a tool call in it may have half its input.
 */
export type DraftAnswer = { messages: StoredModelMessage[]; finishReason: string | null; usage?: TokenUsage }

/**
 * One turn of the draft model: its whole answer to `request`, streamed so a long answer keeps the connection busy
 * through the gateway, with each chunk handed to `watch` as it arrives. No tool has `execute` and the loop stops after
 * one model call, so the Workflow runs the tool calls itself. Any failure is final or transient as `final` decides.
 */
export async function askDraftModel(request: DraftRequest, watch?: (chunk: StreamChunk) => void): Promise<DraftAnswer> {
  // Sending it would only come back refused.
  const bytes = requestBytes(request)
  if (bytes > MAX_REQUEST_BYTES) throw new AiFailure('context_too_large', `the request is ${Math.round(bytes / 1024 ** 2)} MB, over the ${MAX_REQUEST_BYTES / 1024 ** 2} MB cap`)
  let answer: DraftAnswer | undefined
  try {
    await chat({
      ...(await draftModel()),
      ...request,
      stream: false,
      agentLoopStrategy: maxIterations(1),
      middleware: [
        {
          onChunk: (_, chunk) => watch?.(chunk),
          onFinish: (ctx, info) => {
            // An answer's content is its text, never parts.
            const messages = ctx.messages.slice(ctx.messageCount).map((m) => ({ ...m, content: typeof m.content === 'string' ? m.content : null }))
            answer = { messages, finishReason: info.finishReason, usage: info.usage }
          },
        },
      ],
    })
    // chat() asks nothing while a tool call in the history has no result.
    if (!answer) throw new Error('chat() ended without asking the model')
    return answer
  } catch (error) {
    // The Anthropic adapter ends a cut-off answer with an error, and the answer goes with it.
    if ((error as { code?: unknown } | null)?.code === 'max_tokens') return { messages: [], finishReason: 'length' }
    final('script_failed', error)
  }
}

/** Removes the burned-in captions from a photo and returns the edited JPEG. */
export async function removeCaptions(image: Uint8Array, contentType = 'image/jpeg'): Promise<Uint8Array> {
  try {
    const fake: string = env.AI_GATEWAY_BASE_URL
    if (!fake && !env.AI_GATEWAY_TOKEN) throw new Error(NO_GATEWAY)
    const input = { prompt: REMOVE_CAPTIONS_PROMPT, images: [`data:${contentType};base64,${Buffer.from(image).toString('base64')}`], output_format: 'jpeg' }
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
