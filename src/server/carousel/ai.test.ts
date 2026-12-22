import { env } from 'cloudflare:workers'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFakeAi, type FakeAiRequest } from '../../../scripts/fake-ai'
import { AiFailure, askDraftModel, askTool, DRAFT_MODEL, IMAGE_MODEL, REMOVE_CAPTIONS_PROMPT, removeCaptions } from './ai'
import type { StoredMessage } from './conversations'
import { carouselRequest } from '#/lib/carousel'
import { contextParts, draftRequest, SYSTEM_PROMPT } from './draft-agent'
import { WRITE_TOOL } from './take-agent'

const captureServerException = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ captureServerException }))

let fake: string
let server: Server
beforeAll(async () => {
  // Port 0 picks a free one, so the test runs beside a fake AI server that dev or verify:flow started.
  server = await startFakeAi(0)
  fake = `http://localhost:${(server.address() as AddressInfo).port}`
  Object.assign(env, { AI_GATEWAY_ID: 'glendy', AI_GATEWAY_BASE_URL: fake })
})
afterAll(() => void server.close())
beforeEach(() => fetch(`${fake}/__fake/reset`, { method: 'POST' }))
const recorded = async () => (await (await fetch(`${fake}/__fake/requests`)).json()) as FakeAiRequest[]

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
const sheet = { jpeg, startMs: 0, intervalMs: 1000, columns: 4, rows: 4 }
const segments = [0, 1, 2, 3].map((i) => ({ startMs: i * 2000, endMs: i * 2000 + 1500, text: `Line ${i}`, words: [] }))
const video = { segments, sheets: [sheet], durationMs: 8000 }

const context = contextParts(video, '4:5')
const request = (history: StoredMessage[]) => draftRequest('draft-c1', context, history, () => '')
const opening: StoredMessage = { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: carouselRequest(null) }] }] }

type Body = { model: string; max_tokens: number; stream: boolean; system: unknown; tools: { strict?: boolean; input_schema: object }[]; messages: { content: unknown }[] }

/** Runs `fn` and returns the bodies of the Anthropic requests it made. */
async function bodiesOf(fn: () => Promise<unknown>) {
  const real = globalThis.fetch
  const bodies: Body[] = []
  globalThis.fetch = async (input, init) => {
    if (String(input instanceof Request ? input.url : input).includes('/anthropic/v1/messages')) bodies.push(JSON.parse(String(init?.body ?? (await (input as Request).clone().text()))))
    return real(input, init)
  }
  try {
    await fn()
  } finally {
    globalThis.fetch = real
  }
  return bodies
}

describe('askDraftModel', () => {
  it("streams one turn to the draft model, and returns the fake's tool call without running it", async () => {
    const bodies = await bodiesOf(async () => {
      const answer = await askDraftModel(request([opening]))
      expect(answer.finishReason).toBe('tool_calls')
      expect(answer.messages).toEqual([expect.objectContaining({ role: 'assistant', content: expect.any(String), toolCalls: [expect.objectContaining({ function: expect.objectContaining({ name: 'set_outline' }) })] })])
      expect(JSON.parse(answer.messages[0].toolCalls?.[0].function.arguments ?? '')).toMatchObject({ slides: [{ idea: 'Line 0' }, expect.anything(), expect.anything()] })
    })
    expect(bodies).toEqual([expect.objectContaining({ model: DRAFT_MODEL, stream: true, max_tokens: 16_000, system: [{ type: 'text', text: SYSTEM_PROMPT }] })])
    expect(JSON.stringify(bodies[0].messages[0].content).match(/cache_control/g)).toHaveLength(1)
    expect(await recorded()).toEqual([expect.objectContaining({ provider: 'anthropic', model: DRAFT_MODEL, turn: 1, strict: false, called: ['set_outline'], cacheRead: 0 })])
  })

  it('sends strict tools on every turn when strict is enabled, the same as a body parsed whole', async () => {
    const strictLoop = { strict: true, failure: 'script_failed' as const }
    const bodies = await bodiesOf(async () => {
      await askDraftModel(request([opening]), undefined, strictLoop)
      await askDraftModel(request([opening]), undefined, strictLoop)
    })
    expect(bodies).toHaveLength(2)
    for (const body of bodies) expect(body.tools.every((t) => t.strict === true && 'additionalProperties' in t.input_schema)).toBe(true)
    expect(bodies[1].tools).toEqual(bodies[0].tools)
  })

  it('reads the cached prefix on the next turn: the context and the turn before it', async () => {
    const turn = (seq: number, answer: Awaited<ReturnType<typeof askDraftModel>>): StoredMessage[] => [
      { seq, role: 'assistant', content: answer.messages },
      { seq: seq + 1, role: 'user', content: [{ role: 'tool', toolCallId: answer.messages[0].toolCalls?.[0].id, content: [{ type: 'text', content: 'Saved.' }] }] },
    ]
    const first = turn(1, await askDraftModel(request([opening])))
    const second = turn(3, await askDraftModel(request([opening, ...first])))
    const third = await askDraftModel(request([opening, ...first, ...second]))
    const [, read, readMore] = (await recorded()).map((r) => (r.provider === 'anthropic' ? r.cacheRead : 0))
    expect(read).toBeGreaterThan(0)
    expect(readMore).toBeGreaterThan(read)
    expect(third.usage?.promptTokensDetails?.cachedTokens).toBe(readMore)
  })

  it('answers a turn cut off at max_tokens as length with nothing kept, and a refusal as content_filter', async () => {
    await fetch(`${fake}/__fake/stop-next?reason=max_tokens`, { method: 'POST' })
    expect(await askDraftModel(request([opening]))).toMatchObject({
      messages: [],
      finishReason: 'length',
      aiUsage: { inputTokens: expect.any(Number), outputTokens: expect.any(Number) },
    })
    await fetch(`${fake}/__fake/stop-next?reason=refusal`, { method: 'POST' })
    expect(await askDraftModel(request([opening]))).toMatchObject({ finishReason: 'content_filter' })
  })

  it('fails as script_failed, keeping the provider message, when the gateway errors', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: `${fake}/nowhere` })
    try {
      await expect(askDraftModel(request([opening]))).rejects.toMatchObject({ code: 'script_failed', detail: expect.stringContaining('fake AI has no') })
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
  })
})

describe('askTool', () => {
  const write = (onArgs?: (json: string) => void) =>
    askTool({ model: DRAFT_MODEL, ...WRITE_TOOL, maxTokens: 16_000, failure: 'takes_failed', onArgs, content: [{ type: 'text', text: 'The canvas is 1080 px wide and 1350 px tall (4:5).\nWrite the version "Big number": go big.' }] })

  it('streams a forced tool call when watched, handing over its input as it grows, and returns the same input as unstreamed', async () => {
    const seen: string[] = []
    const bodies = await bodiesOf(async () => {
      expect(await write((json) => seen.push(json))).toEqual(await write())
    })
    expect(bodies.map((b) => b.stream)).toEqual([true, undefined])
    expect(seen.length).toBeGreaterThan(3)
    expect(seen.every((json, i) => i === 0 || json.startsWith(seen[i - 1]))).toBe(true)
    expect(JSON.parse(seen.at(-1) ?? '')).toMatchObject({ layers: [expect.anything(), expect.objectContaining({ html: expect.stringContaining('Big number') })] })
  })

  it('lets an overloaded error inside the stream throw as it is, so the step retries it', async () => {
    const real = globalThis.fetch
    const sse = 'event: message_start\ndata: {"type":"message_start"}\n\nevent: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"busy"}}\n\n'
    globalThis.fetch = async () => new Response(sse, { headers: { 'content-type': 'text/event-stream' } })
    try {
      const error = await write(() => {}).catch((e: unknown) => e)
      expect(error).toMatchObject({ status: 529 })
      expect(error).not.toBeInstanceOf(AiFailure)
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('Error Tracking', () => {
  const failWith = async (response: () => Response) => {
    captureServerException.mockClear()
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response())
    const error = await askTool({ model: DRAFT_MODEL, ...WRITE_TOOL, maxTokens: 100, failure: 'takes_failed', content: [] }).catch((e: unknown) => e)
    spy.mockRestore()
    expect(error).toBeInstanceOf(AiFailure)
    return captureServerException.mock.calls
  }

  it('gets a refused token or request, which the AiFailure would hide', async () => {
    for (const status of [400, 401]) expect(await failWith(() => new Response('no', { status }))).toEqual([[expect.objectContaining({ status }), 'workflow', { ai_failure: 'takes_failed' }]])
  })

  it("does not get an answer that breaks the schema, or the safety system's refusal", async () => {
    expect(await failWith(() => Response.json({ content: [] }))).toEqual([])
    expect(await failWith(() => new Response('moderation_blocked', { status: 400 }))).toEqual([])
  })
})

describe('the gateway token', () => {
  it('authenticates with cf-aig-authorization and sends no provider key the gateway would forward', async () => {
    const real = globalThis.fetch
    const seen: Headers[] = []
    globalThis.fetch = async (input, init) => {
      seen.push(new Headers(input instanceof Request ? input.headers : init?.headers))
      return real(input, init)
    }
    Object.assign(env, { AI_GATEWAY_TOKEN: 'gateway-token' })
    try {
      await askDraftModel(request([opening]))
      const sent = seen.filter((h) => h.has('cf-aig-authorization'))
      expect(sent).toHaveLength(1)
      for (const h of sent) {
        expect(h.get('cf-aig-authorization')).toBe('Bearer gateway-token')
        expect(h.has('x-api-key')).toBe(false)
        expect(h.has('authorization')).toBe(false)
      }
    } finally {
      globalThis.fetch = real
      Object.assign(env, { AI_GATEWAY_TOKEN: '' })
    }
  })
})

describe('the gateway URL', () => {
  it('is the real gateway of the account and gateway id when no base URL is set, and the base URL when one is', async () => {
    const real = globalThis.fetch
    const urls: string[] = []
    globalThis.fetch = async (input) => {
      urls.push(String(input instanceof Request ? input.url : input))
      return new Response('{}', { status: 400 })
    }
    Object.assign(env, { AI_GATEWAY_BASE_URL: '', AI_GATEWAY_TOKEN: 'gateway-token', AI_GATEWAY_ACCOUNT_ID: 'acct1' })
    try {
      await expect(askDraftModel(request([opening]))).rejects.toMatchObject({ code: 'script_failed' })
      expect(urls[0]).toMatch(/^https:\/\/gateway\.ai\.cloudflare\.com\/v1\/acct1\/glendy\/anthropic\//)
      Object.assign(env, { AI_GATEWAY_BASE_URL: 'http://gateway.test/' })
      await expect(askDraftModel(request([opening]))).rejects.toMatchObject({ code: 'script_failed' })
      expect(urls.at(-1)).toMatch(/^http:\/\/gateway\.test\/anthropic\//)
    } finally {
      globalThis.fetch = real
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake, AI_GATEWAY_TOKEN: '' })
    }
  })
})

describe('removeCaptions', () => {
  it('sends the one fixed instruction with the photo and returns a JPEG', async () => {
    const edited = await removeCaptions(jpeg)
    expect(await recorded()).toEqual([{ provider: 'openai', model: IMAGE_MODEL, prompt: REMOVE_CAPTIONS_PROMPT, imageBytes: jpeg.length }])
    expect([...edited.subarray(0, 2)]).toEqual([0xff, 0xd8])
    expect(edited.length).toBeGreaterThan(jpeg.length)
  })

  it('fails as edit_failed, once and without a retry, when the fake is told to fail the next edit', async () => {
    await fetch(`${fake}/__fake/fail-next-edit`, { method: 'POST' })
    await expect(removeCaptions(jpeg)).rejects.toMatchObject({ code: 'edit_failed', detail: expect.stringContaining('did not finish') })
    expect(await recorded()).toHaveLength(1)
    expect([...(await removeCaptions(jpeg)).subarray(0, 2)]).toEqual([0xff, 0xd8])
  })

  it('fails as edit_failed when the gateway errors', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: `${fake}/nowhere` })
    try {
      await expect(removeCaptions(jpeg)).rejects.toMatchObject({ code: 'edit_failed' })
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
  })
})

describe('the gateway', () => {
  it('refuses to call a model with neither the fake server nor a gateway token', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: '', AI_GATEWAY_TOKEN: '' })
    try {
      const detail = expect.stringContaining('set AI_GATEWAY_TOKEN (npm run env:pull), or point AI_GATEWAY_BASE_URL at the fake AI server')
      await expect(askDraftModel(request([opening]))).rejects.toMatchObject({ code: 'script_failed', detail })
      await expect(removeCaptions(jpeg)).rejects.toMatchObject({ code: 'edit_failed', detail })
      expect(await recorded()).toEqual([])
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
  })

  it.each([429, 503])('lets a %i throw as it is, so the Workflow step retries it instead of failing for good', async (status) => {
    const real = globalThis.fetch
    globalThis.fetch = async () =>
      Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }, { status, headers: { 'retry-after-ms': '0' } })
    try {
      const draft = await askDraftModel(request([opening])).catch((e: unknown) => e)
      const edit = await removeCaptions(jpeg).catch((e: unknown) => e)
      expect(draft).toBeInstanceOf(Error)
      expect(draft).not.toBeInstanceOf(AiFailure)
      expect(edit).toBeInstanceOf(Error)
      expect(edit).not.toBeInstanceOf(AiFailure)
    } finally {
      globalThis.fetch = real
    }
  })
})
