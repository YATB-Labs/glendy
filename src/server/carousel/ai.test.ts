import { env } from 'cloudflare:workers'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startFakeAi, type FakeAiRequest } from '../../../scripts/fake-ai'
import { AiFailure, designSlide, DRAFT_MODEL, IMAGE_MODEL, PLAN_PROMPT, planDraft, REMOVE_CAPTIONS_PROMPT, removeCaptions, SLIDE_PROMPT, type Plan } from './ai'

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
const video = { segments, sheets: [sheet], durationMs: 8000, style: null }

type Block = { type: string; text?: string; cache_control?: unknown; source?: { media_type: string; data: string } }
type Body = { max_tokens: number; messages: { content: Block[] }[] }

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

/** Answers every Anthropic request with `answer` as the structured output. */
async function answering<T>(answer: object, fn: () => Promise<T>) {
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.includes('/anthropic/v1/messages')) return real(input, init)
    const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
    return new Response(
      event('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: DRAFT_MODEL, content: [], usage: { input_tokens: 1, output_tokens: 1 } } }) +
        event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
        event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: JSON.stringify(answer) } }) +
        event('content_block_stop', { index: 0 }) +
        event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }) +
        event('message_stop', {}),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }
  try {
    return await fn()
  } finally {
    globalThis.fetch = real
  }
}

const plan: Plan = {
  title: 'Week in the Bay',
  look: { displayFont: 'Anton', bodyFont: 'Inter', colors: ['#000000', '#ffffff'], notes: 'Bold type.' },
  slides: [
    { beat: 'Line 0', timeMs: 0, needsPerson: false },
    { beat: 'Line 3', timeMs: 6000, needsPerson: true },
  ],
}

describe('planDraft', () => {
  it('sends the plan prompt, the model, the transcript and the sheets, and returns the checked plan', async () => {
    const planned = await planDraft({ ...video, sheets: [sheet, sheet] })
    expect(await recorded()).toEqual([{ provider: 'anthropic', model: DRAFT_MODEL, prompt: PLAN_PROMPT, images: 2, structured: true, style: null, styleImages: 0, maxTokens: expect.any(Number) }])
    expect(planned.slides.map((s) => s.timeMs)).toEqual([0, 6000, expect.any(Number)])
    expect(planned.title).toBe('Line 0')
    expect(planned.look).toMatchObject({ displayFont: 'Anton', bodyFont: 'Inter' })
  })

  it('cuts a long beat and a long outline, and drops colors that are not hex', async () => {
    const slides = Array.from({ length: 25 }, (_, i) => ({ beat: 'x'.repeat(200), timeMs: i * 100, needsPerson: false }))
    const planned = await answering({ ...plan, look: { ...plan.look, colors: ['#000000', 'blue', '#12345'] }, slides }, () => planDraft(video))
    expect(planned.slides).toHaveLength(20)
    expect(planned.slides[0].beat).toHaveLength(140)
    expect(planned.look.colors).toEqual(['#000000'])
  })

  it('adds the style after the sheets: its words, then its reference images as images, and leaves the request alone without one', async () => {
    const bodies = await bodiesOf(async () => {
      await planDraft(video)
      await planDraft({ ...video, style: { title: 'Cozy explainer', instructions: 'Short sentences.\nNo emoji.', images: [{ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }] } })
    })
    // The SDK marks the last block for caching, wherever it is.
    const [plain, styled] = bodies.map((b) => b.messages[0].content.map(({ cache_control: _, ...block }) => block))
    expect(styled.slice(0, plain.length)).toEqual(plain)
    const [words, image, ...rest] = styled.slice(plain.length)
    expect(rest).toEqual([])
    expect(words.text).toContain('"Cozy explainer"')
    expect(words.text).toContain('<style_guidance>\nShort sentences.\nNo emoji.\n</style_guidance>')
    expect(words.text).toMatch(/next 1 images are style references.*not the content/)
    expect(image).toMatchObject({ type: 'image', source: { media_type: 'image/png', data: Buffer.from([1, 2, 3]).toString('base64') } })
  })

  it('still plans a video without speech', async () => {
    const planned = await planDraft({ ...video, segments: [], durationMs: 3000 })
    expect(planned.slides).toHaveLength(3)
    expect(Math.max(...planned.slides.map((s) => s.timeMs))).toBeLessThan(3000)
  })

  it('fails as script_failed when the model answer breaks the schema', async () => {
    const failure = await answering({ title: 'x', slides: [] }, () => planDraft(video).catch((e: unknown) => e))
    expect(failure).toBeInstanceOf(AiFailure)
    expect(failure).toMatchObject({ code: 'script_failed' })
    expect((failure as AiFailure).detail).not.toBe('')
  })

  it('fails as script_failed, keeping the provider message, when the gateway errors', async () => {
    Object.assign(env, { AI_GATEWAY_BASE_URL: `${fake}/nowhere` })
    try {
      await expect(planDraft(video)).rejects.toMatchObject({ code: 'script_failed', detail: expect.stringContaining('fake AI has no') })
    } finally {
      Object.assign(env, { AI_GATEWAY_BASE_URL: fake })
    }
  })
})

describe('designSlide', () => {
  it('sends the slide prompt and the video, then the plan, the beat, the canvas and the slide before, with room for long markup', async () => {
    const previous = [{ name: 'Headline', left: 72, top: 900, width: 936, height: 300, html: '<p>Line 0</p>' }]
    const bodies = await bodiesOf(() => designSlide(video, { plan, index: 1, aspect: '4:5', previous }))
    const content = bodies[0].messages[0].content
    expect(content[0].text).toBe(SLIDE_PROMPT)
    expect(content[1].text).toMatch(/^The video is 8000 ms long/)
    const task = String(content.at(-1)?.text)
    expect(task).toContain('Design slide 2 of 2. Its beat: "Line 3". Its base photo is the frame at 6000 ms. It needs a person.')
    expect(task).toContain('The canvas is 1080 px wide and 1350 px tall.')
    expect(task).toContain(JSON.stringify(previous))
    expect(task).toContain('display font Anton, body font Inter')
    expect(bodies[0].max_tokens).toBe(16_000)
    expect(SLIDE_PROMPT).toContain('Person slot')
  })

  it("returns the slide's layers, back to front", async () => {
    const layers = await designSlide(video, { plan, index: 1, aspect: '1:1', previous: null })
    expect(layers.map((l) => l.name)).toEqual(['Fade', 'Headline', 'Badge', 'Card', 'Person slot'])
    expect(layers[0]).toMatchObject({ left: 0, top: 0, width: 1080, height: 1080 })
  })

  it('fails as script_failed when the layers break the schema', async () => {
    await expect(designSlide(video, { plan, index: 0, aspect: '4:5', previous: null })).rejects.toMatchObject({ code: 'script_failed' })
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
      await planDraft(video)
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
      await expect(planDraft(video)).rejects.toMatchObject({ code: 'script_failed', detail })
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
      const draft = await planDraft(video).catch((e: unknown) => e)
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
