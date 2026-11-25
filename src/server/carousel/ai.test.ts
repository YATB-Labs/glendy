import { env } from 'cloudflare:workers'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startFakeAi, type FakeAiRequest } from '../../../scripts/fake-ai'
import { AiFailure, DRAFT_MODEL, DRAFT_PROMPT, IMAGE_MODEL, REMOVE_CAPTIONS_PROMPT, removeCaptions, writeDraft } from './ai'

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

describe('writeDraft', () => {
  it('sends the bare prompt, the model and the sheets, and returns the checked draft', async () => {
    const draft = await writeDraft({ segments, sheets: [sheet, sheet], durationMs: 8000, style: null })
    expect(await recorded()).toEqual([{ provider: 'anthropic', model: DRAFT_MODEL, prompt: DRAFT_PROMPT, images: 2, structured: true, style: null, styleImages: 0 }])
    expect(DRAFT_PROMPT).toMatch(/^Convert this video into a carousel\./)
    expect(draft.slides.map((s) => s.timeMs)).toEqual([0, 6000])
    expect(draft.slides[0].texts).toHaveLength(2)
    expect(draft.title).toBe('Line 0')
  })

  it('adds the style after the sheets: its words, then its reference images as images, and leaves the request alone without one', async () => {
    type Block = { type: string; text?: string; cache_control?: unknown; source?: { media_type: string; data: string } }
    const real = globalThis.fetch
    const bodies: { messages: { content: Block[] }[] }[] = []
    globalThis.fetch = async (input, init) => {
      if (String(input instanceof Request ? input.url : input).includes('/anthropic/v1/messages')) bodies.push(JSON.parse(String(init?.body ?? (await (input as Request).clone().text()))))
      return real(input, init)
    }
    try {
      await writeDraft({ segments, sheets: [sheet], durationMs: 8000, style: null })
      await writeDraft({
        segments,
        sheets: [sheet],
        durationMs: 8000,
        style: { title: 'Cozy explainer', instructions: 'Short sentences.\nNo emoji.', images: [{ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }] },
      })
    } finally {
      globalThis.fetch = real
    }
    // The SDK marks the last block for caching, wherever it is.
    const [plain, styled] = bodies.map((b) => b.messages[0].content.map(({ cache_control: _, ...block }) => block))
    expect(styled.slice(0, plain.length)).toEqual(plain)
    const [words, image, ...rest] = styled.slice(plain.length)
    expect(rest).toEqual([])
    expect(words.text).toContain('"Cozy explainer"')
    expect(words.text).toContain('<style_guidance>\nShort sentences.\nNo emoji.\n</style_guidance>')
    expect(words.text).toMatch(/next 1 images are style references.*not the content/)
    expect(image).toMatchObject({ type: 'image', source: { media_type: 'image/png', data: Buffer.from([1, 2, 3]).toString('base64') } })
    expect((await recorded()).map((r) => r.provider === 'anthropic' && [r.images, r.styleImages, r.style?.includes('<style_guidance>')])).toEqual([
      [1, 0, undefined],
      [2, 1, true],
    ])
  })

  it('still writes a draft for a video without speech', async () => {
    const draft = await writeDraft({ segments: [], sheets: [sheet], durationMs: 3000, style: null })
    expect(draft.slides).toHaveLength(3)
    expect(Math.max(...draft.slides.map((s) => s.timeMs))).toBeLessThan(3000)
  })

  it('fails as script_failed when the model answer breaks the schema', async () => {
    const real = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!url.endsWith('/anthropic/v1/messages?beta=true') && !url.endsWith('/anthropic/v1/messages')) return real(input, init)
      const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
      return new Response(
        event('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: DRAFT_MODEL, content: [], usage: { input_tokens: 1, output_tokens: 1 } } }) +
          event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
          event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: JSON.stringify({ title: 'x', slides: [] }) } }) +
          event('content_block_stop', { index: 0 }) +
          event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }) +
          event('message_stop', {}),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    }
    try {
      const failure = await writeDraft({ segments, sheets: [sheet], durationMs: 8000, style: null }).catch((e: unknown) => e)
      expect(failure).toBeInstanceOf(AiFailure)
      expect(failure).toMatchObject({ code: 'script_failed' })
      expect((failure as AiFailure).detail).not.toBe('')
    } finally {
      globalThis.fetch = real
    }
  })

  it('fails as script_failed, keeping the provider message, when the gateway errors', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: `${fake}/nowhere` })
    try {
      await expect(writeDraft({ segments, sheets: [sheet], durationMs: 8000, style: null })).rejects.toMatchObject({ code: 'script_failed', detail: expect.stringContaining('fake AI has no') })
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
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
      await writeDraft({ segments, sheets: [sheet], durationMs: 8000, style: null })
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
  it('refuses to call a model with neither the fake server nor a gateway token, so dev never reaches a real provider', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: '', AI_GATEWAY_TOKEN: '' })
    try {
      const detail = expect.stringContaining('set AI_GATEWAY_BASE_URL to the fake AI server in dev, or AI_GATEWAY_TOKEN in production')
      await expect(writeDraft({ segments, sheets: [sheet], durationMs: 8000, style: null })).rejects.toMatchObject({ code: 'script_failed', detail })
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
      const draft = await writeDraft({ segments, sheets: [sheet], durationMs: 8000, style: null }).catch((e: unknown) => e)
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
