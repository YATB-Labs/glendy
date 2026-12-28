import { env } from 'cloudflare:workers'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { startFakeAi, type FakeAiRequest } from '../../../scripts/fake-ai'
import { AiFailure, askTool, CAPTION_MODEL, IMAGE_MODEL, REMOVE_CAPTIONS_PROMPT, removeCaptions } from './ai'

const captureServerException = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ captureServerException }))

let fake: string
let server: Server
beforeAll(async () => {
  // Port 0 picks a free one, so the test runs beside a fake AI server that dev or a verify script started.
  server = await startFakeAi(0)
  fake = `http://localhost:${(server.address() as AddressInfo).port}`
  Object.assign(env, { AI_GATEWAY_ID: 'glendy', AI_GATEWAY_BASE_URL: fake })
})
afterAll(() => void server.close())
beforeEach(() => fetch(`${fake}/__fake/reset`, { method: 'POST' }))
const recorded = async () => (await (await fetch(`${fake}/__fake/requests`)).json()) as FakeAiRequest[]

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
const caption = () =>
  askTool({
    model: CAPTION_MODEL,
    tool: { name: 'write_caption', description: 'Writes the caption.', input_schema: { type: 'object' } },
    schema: z.object({ caption: z.string() }),
    content: [{ type: 'text', text: '1. Salt it' }],
    maxTokens: 100,
    failure: 'caption_failed',
  })

describe('askTool', () => {
  it("returns the forced tool's input", async () => {
    expect(await caption()).toEqual({ caption: expect.stringContaining('Salt it') })
    expect(await recorded()).toEqual([{ provider: 'anthropic-tool', kind: 'caption', model: CAPTION_MODEL }])
  })

  it('fails with the code it was given, keeping the provider message, when the gateway errors', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: `${fake}/nowhere` })
    try {
      await expect(caption()).rejects.toMatchObject({ code: 'caption_failed', detail: expect.stringContaining('fake AI has no') })
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
  })
})

describe('Error Tracking', () => {
  const failWith = async (response: () => Response) => {
    captureServerException.mockClear()
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response())
    const error = await caption().catch((e: unknown) => e)
    spy.mockRestore()
    expect(error).toBeInstanceOf(AiFailure)
    return captureServerException.mock.calls
  }

  it('gets a refused token or request, which the AiFailure would hide', async () => {
    for (const status of [400, 401]) expect(await failWith(() => new Response('no', { status }))).toEqual([[expect.objectContaining({ status }), 'server_function', { ai_failure: 'caption_failed' }]])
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
      await caption()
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
      await expect(caption()).rejects.toMatchObject({ code: 'caption_failed' })
      expect(urls[0]).toMatch(/^https:\/\/gateway\.ai\.cloudflare\.com\/v1\/acct1\/glendy\/anthropic\//)
      Object.assign(env, { AI_GATEWAY_BASE_URL: 'http://gateway.test/' })
      await expect(caption()).rejects.toMatchObject({ code: 'caption_failed' })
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
      const detail = expect.stringContaining('set the secret AI_GATEWAY_TOKEN and build with CLOUDFLARE_ACCOUNT_ID, or point AI_GATEWAY_BASE_URL at the fake AI server')
      await expect(caption()).rejects.toMatchObject({ code: 'caption_failed', detail })
      await expect(removeCaptions(jpeg)).rejects.toMatchObject({ code: 'edit_failed', detail })
      expect(await recorded()).toEqual([])
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
  })

  it.each([429, 503])('lets a %i throw as it is, so the Workflow step retries it instead of failing for good', async (status) => {
    const real = globalThis.fetch
    globalThis.fetch = async () =>
      Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'busy (Provider returned no usable output)' } }, { status, headers: { 'retry-after-ms': '0' } })
    try {
      const asked = await caption().catch((e: unknown) => e)
      const edit = await removeCaptions(jpeg).catch((e: unknown) => e)
      expect(asked).toBeInstanceOf(Error)
      expect(asked).not.toBeInstanceOf(AiFailure)
      expect(edit).toBeInstanceOf(Error)
      expect(edit).not.toBeInstanceOf(AiFailure)
    } finally {
      globalThis.fetch = real
    }
  })
})
