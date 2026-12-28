// Model calls through Cloudflare AI Gateway: the editor's Remove captions (docs/design/carousel-editor.md, "The slide
// panel: Remove captions"), post captions (./caption.ts), images, and the media library's picture descriptions and search embeddings
// (src/server/library/analysis.ts). Dev uses the real gateway with AI_GATEWAY_TOKEN; verify sets AI_GATEWAY_BASE_URL to scripts/fake-ai.ts.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { NANO_BANANA, type ImageSettings } from '#/lib/image-models'
import { ExpectedError } from '#/server/expected-error'
import { captureServerException } from '#/server/posthog'

// Writes a post's caption (./caption.ts).
export const CAPTION_MODEL = 'claude-haiku-5-5'
// The AI Gateway catalog id. Unified Billing covers this model only through the catalog (env.AI.run), not through
// OpenAI's provider-native images endpoint, which forwards the request with no credentials.
export const IMAGE_MODEL = 'openai/gpt-image-2.6-flare'

// Names and describes a media library picture: cheap, and it reads pictures.
export const DESCRIBE_MODEL = 'claude-haiku-5-5'
// Embeds library pictures' descriptions and search queries, 1024 dimensions (the ASSET_INDEX Vectorize index's).
export const EMBEDDING_MODEL = '@cf/baai/bge-m3'

export const REMOVE_CAPTIONS_PROMPT = 'Remove the burned-in captions and subtitles. Change nothing else.'

/**
 * A model answer a retry won't change: `edit_failed` ends a caption removal, `describe_failed` a library picture's
 * analysis, `caption_failed` a post's caption, and `generation_failed` or `refused` (by the model's safety system) an
 * image. `detail` is the provider's message, for support.
 */
export class AiFailure extends ExpectedError {
  constructor(
    readonly code: 'edit_failed' | 'describe_failed' | 'caption_failed' | 'generation_failed' | 'refused',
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
  // A connection error has no status, only its name or message ("Connection error.", "Request timed out.").
  const http = Number(status ?? code)
  // The gateway's 502 for a picture Google's safety system blocked: asking again gets the same.
  const blocked = failure === 'generation_failed' && /no usable output/i.test(String(message))
  const refused = blocked || /moderation|safety|content.policy|prohibited/i.test(String(message))
  const transient = Number.isInteger(http) ? http === 429 || http >= 500 : error instanceof TypeError || /connection|timed out/i.test(`${name} ${message}`)
  if (transient && !blocked) throw error
  // A 4xx or no gateway token is our request or setup at fault, unless the model's safety system refused the picture.
  if ((Number.isInteger(http) || message === NO_GATEWAY) && !refused) captureServerException(error, failure === 'caption_failed' ? 'server_function' : 'workflow', { ai_failure: failure })
  throw new AiFailure(refused && failure === 'generation_failed' ? 'refused' : failure, String(message ?? error).slice(0, 500))
}

// The gateway is authenticated by its token, so a call without one, or a fake server, would only fail at the gateway.
const NO_GATEWAY = 'set the secret AI_GATEWAY_TOKEN and build with CLOUDFLARE_ACCOUNT_ID, or point AI_GATEWAY_BASE_URL at the fake AI server (npm run fake:ai)'

/** The gateway's Anthropic endpoint, with the gateway token header when a token is set. */
async function gateway() {
  // The var is typed as its production value, "".
  const fake: string = env.AI_GATEWAY_BASE_URL
  const token = env.AI_GATEWAY_TOKEN
  if (!fake && !token) throw new Error(NO_GATEWAY)
  // The URL AI.gateway().getUrl() returns, built here because the AI binding cannot run under GLENDY_LOCAL_BINDINGS.
  const baseURL = `${(fake || `https://gateway.ai.cloudflare.com/v1/${env.AI_GATEWAY_ACCOUNT_ID}/${env.AI_GATEWAY_ID}`).replace(/\/$/, '')}/anthropic`
  // No x-api-key: the gateway forwards any key it is sent instead of using its own credentials.
  const headers: Record<string, string> = token ? { 'cf-aig-authorization': `Bearer ${token}` } : {}
  return { baseURL, headers }
}

/** Removes the burned-in captions from a photo and returns the edited JPEG. */
export async function removeCaptions(jpeg: Uint8Array): Promise<Uint8Array> {
  try {
    return await imageBytes((await runImageModel(IMAGE_MODEL, { prompt: REMOVE_CAPTIONS_PROMPT, images: [dataUri(jpeg)], output_format: 'jpeg' })).answer)
  } catch (error) {
    final('edit_failed', error)
  }
}

/** Makes one image from a prompt and any reference JPEGs. `logId` is its request in the gateway's log, for requestCostMicros. */
export async function generateImage(settings: ImageSettings, prompt: string, references: Uint8Array[]): Promise<{ bytes: Uint8Array; logId: string }> {
  const images = references.map(dataUri)
  const input =
    settings.model === NANO_BANANA
      ? {
          prompt,
          aspect_ratio: settings.aspectRatio,
          resolution: settings.resolution,
          output_format: settings.outputFormat === 'jpeg' ? 'jpg' : 'png',
          ...(images.length > 0 && { image_input: images }),
        }
      : { prompt, size: settings.size, quality: settings.quality, output_format: settings.outputFormat, ...(images.length > 0 && { images }) }
  try {
    // The log is what the image is charged by, and a cached answer would be an old picture at no cost.
    const { answer, logId } = await runImageModel(settings.model, input, { collectLog: true, skipCache: true })
    if (!logId) throw new Error('AI Gateway did not log the image, so its cost is unknown')
    return { bytes: await imageBytes(answer), logId }
  } catch (error) {
    final('generation_failed', error)
  }
}

const dataUri = (jpeg: Uint8Array) => `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`

/** Runs a catalog image model through AI Gateway, or the fake AI server. */
async function runImageModel(model: string, input: object, options: Omit<GatewayOptions, 'id'> = {}): Promise<ModelAnswer> {
  const fake: string = env.AI_GATEWAY_BASE_URL
  if (!fake && !env.AI_GATEWAY_TOKEN) throw new Error(NO_GATEWAY)
  return fake ? answerOf(await askFake(fake, model, input)) : runModel(model, input, { gateway: { id: env.AI_GATEWAY_ID, ...options } })
}

/** A model's JSON answer, and the id of its request in the gateway's log when it went through a gateway. */
type ModelAnswer = { answer: unknown; logId: string | null }

async function answerOf(response: Response): Promise<ModelAnswer> {
  if (!response.ok) throw Object.assign(new Error((await response.text()) || `the model answered ${response.status}`), { status: response.status })
  return { answer: await response.json(), logId: response.headers.get('cf-aig-log-id') }
}

/**
 * The only call to the AI binding, and it always asks for the raw response. The binding keeps a call's options on itself
 * and reads `returnRawResponse` when the answer arrives, so one call without it would turn the Response of every other
 * call still running into parsed JSON: an image that is paid for, lost and asked for again. The raw response also has
 * the HTTP status, which `final` retries by.
 */
export async function runModel(model: string, input: object, options: AiOptions = {}): Promise<ModelAnswer> {
  // eslint-disable-next-line no-restricted-syntax -- the one call the rule sends every other one to
  return answerOf((await env.AI.run(model as never, input as never, { ...options, returnRawResponse: true })) as unknown as Response)
}

/**
 * What a finished request cost, from the gateway's log: the amount taken from the Unified Billing credits, for all of the
 * prompt, the references, the thinking and the output. Throws until the log has it.
 */
export async function requestCostMicros(logId: string): Promise<number> {
  const fake: string = env.AI_GATEWAY_BASE_URL
  const { cost } = fake ? await (await fetch(`${fake.replace(/\/$/, '')}/ai/logs/${logId}`)).json<{ cost?: number }>() : await env.AI.gateway(env.AI_GATEWAY_ID).getLog(logId)
  if (!cost) throw new Error(`AI Gateway has no cost for request ${logId}`)
  return Math.round(cost * 1_000_000)
}

const askFake = (base: string, model: string, input: object) =>
  fetch(`${base.replace(/\/$/, '')}/ai/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input }) })

/** The fake AI server's stand-in for the AI binding, which a dev server can't point anywhere else. */
export const runFake = async (base: string, model: string, input: object) => (await answerOf(await askFake(base, model, input))).answer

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
    if (!response.ok) throw Object.assign(new Error(`fetching the image failed with ${response.status}`), { status: response.status })
    return new Uint8Array(await response.arrayBuffer())
  }
  return new Uint8Array(Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64'))
}

/** What the describe model says about a library picture. */
export const ImageDescription = z.object({
  title: z.string().trim().min(1).transform((t) => t.slice(0, 80)),
  nameIsDescriptive: z.boolean(),
  description: z.string().trim().transform((t) => t.slice(0, 600)),
  tags: z.array(z.string().trim().toLowerCase().min(1)).transform((t) => t.slice(0, 15)),
  colors: z.array(z.string().trim().toLowerCase().min(1)).transform((c) => c.slice(0, 6)),
  visibleText: z.string().trim().transform((t) => t.slice(0, 2000)),
})
export type ImageDescription = z.infer<typeof ImageDescription>

const DESCRIBE_TOOL = {
  name: 'describe_image',
  description: "Names and describes the picture, so the creator can find it again by searching their media library.",
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'nameIsDescriptive', 'description', 'tags', 'colors', 'visibleText'],
    properties: {
      title: { type: 'string', description: "A short, specific name for the picture, 2 to 6 words, such as 'GitHub contributions 2024' or 'Iced latte on oak table'. No file extension." },
      nameIsDescriptive: {
        type: 'boolean',
        description:
          "True when the file name already says what the picture shows, such as 'fall-moodboard.png'. False for a camera, screenshot, download or random name, such as 'IMG_4821.jpg', 'Screenshot 2026-12-07 at 9.30.41 PM.png', 'image (3).png' or a hash.",
      },
      description: { type: 'string', description: 'One or two sentences on what the picture shows: its subject, setting, mood and style.' },
      tags: { type: 'array', items: { type: 'string' }, description: '5 to 12 lowercase keywords someone might search for to find this picture.' },
      colors: { type: 'array', items: { type: 'string' }, description: "Up to 5 main colors as plain lowercase names, such as 'green' or 'black'." },
      visibleText: { type: 'string', description: 'The words written in the picture, as written, or an empty string.' },
    },
  },
} as const

/** One Anthropic content block: text, or a base64 image. */
type ToolContent = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }

/**
 * One call to `model` that must answer with `tool`, and that tool's input parsed by `schema`. Any failure, an input that
 * breaks the schema included, is final or transient as `final` decides, final ones as `failure`.
 */
export async function askTool<T>(req: {
  model: string
  tool: { name: string; description: string; input_schema: object }
  schema: z.ZodType<T>
  system?: string
  content: ToolContent[]
  maxTokens: number
  failure: AiFailure['code']
}): Promise<T> {
  try {
    const { baseURL, headers } = await gateway()
    const response = await fetch(`${baseURL}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...headers },
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxTokens,
        ...(req.system && { system: req.system }),
        tools: [{ ...req.tool, strict: true }],
        tool_choice: { type: 'tool', name: req.tool.name },
        messages: [{ role: 'user', content: req.content }],
      }),
    })
    if (!response.ok) throw Object.assign(new Error(`${response.status} ${(await response.text()).slice(0, 400)}`), { status: response.status })
    const answer = (await response.json()) as { content?: { type: string; input?: unknown }[] }
    const call = answer.content?.find((block) => block.type === 'tool_use')
    return req.schema.parse(call?.input)
  } catch (error) {
    final(req.failure, error)
  }
}

/** Names and describes a picture, given a small copy of it and its file name. Any failure is final or transient as `final` decides. */
export const describeImage = (image: { bytes: Uint8Array; contentType: string }, fileName: string): Promise<ImageDescription> =>
  askTool({
    model: DESCRIBE_MODEL,
    tool: DESCRIBE_TOOL,
    schema: ImageDescription,
    maxTokens: 1024,
    failure: 'describe_failed',
    content: [
      { type: 'image', source: { type: 'base64', media_type: image.contentType, data: Buffer.from(image.bytes).toString('base64') } },
      { type: 'text', text: `The file name is ${JSON.stringify(fileName)}.` },
    ],
  })

/** Embeds each text with EMBEDDING_MODEL, in order. Any failure throws as it is, so a Workflow step retries it. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  const { answer } = await runModel(EMBEDDING_MODEL, { text: texts }, { gateway: { id: env.AI_GATEWAY_ID } })
  return (answer as { data: number[][] }).data
}
