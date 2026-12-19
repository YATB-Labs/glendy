import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultTextLayer, type CarouselDoc, type Slide } from '#/lib/carousel-doc'
import type { RawPlan } from '#/lib/takes'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
// The model is faked at the ai module's boundary, by tool. `plan` is what plan_takes answers; `failWrite` fails write_take.
// The editor's chat loop takes its answers from `chat`, one per turn, and records each request in `chatRequests`. An
// answer can be made from the request, to use what a tool returned.
type ChatAnswer = { messages: unknown[]; finishReason: string } | Error
type ChatRequest = { messages: { role: string; content: unknown }[] }
const fake = vi.hoisted(() => ({ plan: null as RawPlan | null, chat: [] as (ChatAnswer | ((request: ChatRequest) => ChatAnswer))[], chatRequests: [] as { messages: { role: string; content: unknown }[] }[], failWrite: false, rewrite: false, calls: [] as { tool: string; text: string; images: number }[], previews: [] as unknown[], photo: false }))
vi.mock('./ai', async (original) => {
  const ai = await original<typeof import('./ai')>()
  const layer = (keep: string | null, html = '') => ({ name: keep ? 'Kept' : 'Background', keep, left: 0, top: 0, width: 1080, height: 1350, html })
  const runFakeTool = async (req: { tool: { name: string }; content: { type: string; text?: string }[]; onArgs?: (json: string) => void }) => {
    fake.calls.push({ tool: req.tool.name, text: req.content.flatMap((c) => c.text ?? []).join('\n'), images: req.content.filter((c) => c.type === 'image').length })
    if (req.tool.name === 'plan_takes') return fake.plan
    if (req.tool.name === 'write_take') {
      if (fake.failWrite) throw new ai.AiFailure('takes_failed', 'refused')
      const frame = { ...layer(null), name: 'Frame', photo: 'photo:ph_frame0001', crop: { zoom: 2, cx: 0.5, cy: 0.4, rotation: 0 } }
      const answer = { layers: [layer(null, '<div style="width:100%;height:100%;background:#123456"></div>'), layer('ly_text0001'), ...(fake.photo ? [frame] : [])] }
      const json = JSON.stringify(answer)
      const firstLayerAndStartOfNext = json.slice(0, json.indexOf('},{') + 10)
      req.onArgs?.(firstLayerAndStartOfNext)
      const saved = () => harness.current.sqlite.prepare("SELECT status, slide, preview FROM slide_take WHERE preview IS NOT NULL").get() as { preview: string } | undefined
      if (req.onArgs) fake.previews.push(await vi.waitFor(() => saved() ?? Promise.reject(new Error('no preview yet'))))
      return answer
    }
    return fake.rewrite ? { problem: 'too close to the edge', layers: [layer(null, '<div style="width:100%;height:100%;background:#654321"></div>')] } : { problem: null, layers: null }
  }
  return {
    ...ai,
    askDraftModel: async (request: { messages: { role: string; content: unknown }[] }) => {
      fake.chatRequests.push(structuredClone(request))
      const queued = fake.chat.shift()
      const next = typeof queued === 'function' ? queued(request) : queued
      if (!next) throw new Error('no chat answer queued')
      if (next instanceof Error) throw next
      return next
    },
    askTool: runFakeTool,
    askToolWithUsage: async (req: { tool: { name: string }; content: { type: string; text?: string }[]; onArgs?: (json: string) => void }) => ({
      value: await runFakeTool(req),
      usage: { inputTokens: 200, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
      gatewayLogId: null,
    }),
  }
})
vi.mock('./browser', () => ({ screenshotPages: async (urls: string[]) => urls.map(() => new Uint8Array([0xff, 0xd8, 9])) }))

const { getCarousel, undoCarousel, writeDraft, applyCarouselOps } = await import('./carousels')
const { askForTakes, askGlendy, getCarouselChat, getSlideTakes, retryTake } = await import('./takes')
const { answerQuestions } = await import('./questions')
const { useTake } = await import('./versions')
const { CarouselAskWorkflow, TakeRequestWorkflow, TakeWorkflow } = await import('./take-workflows')
const { AiFailure } = await import('./ai')
const { CHAT_TOOLS } = await import('./ask-agent')
const { TOOLS: DRAFT_TOOLS } = await import('./draft-agent')
const { TOOLS } = await import('./tools')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const runs: string[] = []
const events: string[] = []
// What the creator does while a Workflow waits for answers. Null lets the wait time out.
const waits = { onWait: null as (() => Promise<void>) | null, beforeRetry: null as (() => Promise<void>) | null, beforeSleep: null as (() => Promise<void>) | null }
const bucket = new Map<string, Uint8Array>()
const binding = {
  create: async ({ id }: { id: string }) => {
    if (runs.includes(id)) throw new Error('instance.already_exists')
    runs.push(id)
  },
  get: async (id: string) => ({ sendEvent: async ({ type }: { type: string }) => void events.push(`${id} ${type}`) }),
}
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
  CAROUSEL_ASK: binding,
  TAKE_REQUEST: binding,
  TAKE: binding,
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { arrayBuffer: async () => bucket.get(key)?.slice().buffer } : null),
    head: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length } : null),
  },
  // Resizing for a model keeps the bytes as they are.
  IMAGES: { input: (stream: ReadableStream) => ({ transform: () => ({ output: async () => ({ response: () => new Response(stream) }) }) }) },
})

/** Runs a step's function, again after a throw, up to 3 retries, as Workflows does. A sleep runs the other instances started so far. */
const step = {
  do: async (_name: string, ...args: unknown[]) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await (args.at(-1) as () => Promise<unknown>)()
      } catch (error) {
        if (attempt === 3 || args.length === 1) throw error
        await waits.beforeRetry?.()
      }
    }
  },
  sleep: async () => {
    await waits.beforeSleep?.()
    waits.beforeSleep = null
    await drain()
  },
  waitForEvent: async () => {
    if (!waits.onWait) throw new Error('timed out')
    await waits.onWait()
  },
}
const planRun = (requestId: string) => new TakeRequestWorkflow({} as never, {} as never).run({ payload: { requestId } } as never, step as never)
const askRun = (askId: string) => new CarouselAskWorkflow({} as never, {} as never).run({ payload: { askId } } as never, step as never)
const takeRun = (takeId: string, attempt = 1) => new TakeWorkflow({} as never, {} as never).run({ payload: { takeId, attempt } } as never, step as never)

/** Runs every Workflow instance started so far that has not run, until none is left. */
let ran = 0
async function drain() {
  while (ran < runs.length) {
    const id = runs[ran++]
    const take = id.match(/^(tk_.+)-(\d+)$/)
    await (take ? takeRun(take[1], Number(take[2])) : id.startsWith('ca_') ? askRun(id) : planRun(id))
  }
}

const draft: CarouselDoc = {
  v: 1,
  title: 'Salt',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Not enough salt' })] },
    { id: 'sl_slide0002', layers: [] },
  ],
}

const ask = async (text: string, parentTakeIds: string[] = [], requestKey: string = crypto.randomUUID()) => {
  const result = await askForTakes(dana, { carouselId: 'c1', slideId: 'sl_slide0001', requestKey, text, parentTakeIds })
  if (!result.ok) throw new Error(result.error)
  return result
}
const room = async () => {
  const result = await getSlideTakes(dana, { carouselId: 'c1', slideId: 'sl_slide0001' })
  if (!result.ok) throw new Error(result.error)
  return result
}
const brief = (name: string) => ({ name, direction: `Do ${name}` })

beforeEach(async () => {
  Object.assign(env, { AI_WALLET_ENABLED: 'true', GLENDY_AGENT_ENABLED: 'true' })
  Object.assign(fake, { chat: [], chatRequests: [], photo: false, plan: { reply: 'Three takes.', groups: [{ parent: 1, takes: [brief('Big number'), brief('Myth'), brief('Checklist')] }] }, failWrite: false, rewrite: false, calls: [], previews: [] })
  runs.length = 0
  ran = 0
  events.length = 0
  waits.onWait = null
  waits.beforeRetry = null
  waits.beforeSleep = null
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'vc1', 'b1', 'frame', 1000, 'brands/b1/conversions/vc1/photos/ph_frame0001.jpg', 1080, 1920);
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating');
  `)
  await writeDraft('c1', 1, { doc: draft, model: 'claude-haiku-5-5' })
})

describe('askForTakes', () => {
  it('saves one request for one key, and one original for the slide as it is', async () => {
    const key = crypto.randomUUID()
    const first = await ask('Show me new takes', [], key)
    expect(await ask('Show me new takes', [], key)).toEqual(first)
    await ask('Again')
    expect(rows('SELECT origin, name FROM slide_take')).toEqual([{ origin: 'original', name: 'Original' }])
    expect(rows('SELECT count(*) AS n FROM take_request')).toEqual([{ n: 2 }])
    expect(runs).toHaveLength(2)
  })

  it('refuses another creator, a missing slide, and a take that is not ready', async () => {
    expect(await askForTakes(eve, { carouselId: 'c1', slideId: 'sl_slide0001', requestKey: crypto.randomUUID(), text: 'hi' })).toEqual({ ok: false, error: 'not_found' })
    expect(await askForTakes(dana, { carouselId: 'c1', slideId: 'sl_missing01', requestKey: crypto.randomUUID(), text: 'hi' })).toEqual({ ok: false, error: 'not_found' })
    await ask('Show me new takes')
    await planRun(runs[0])
    const writing = (await room()).takes.find((t) => t.status === 'writing')
    expect(await askForTakes(dana, { carouselId: 'c1', slideId: 'sl_slide0001', requestKey: crypto.randomUUID(), text: 'smaller', parentTakeIds: [writing!.id] })).toEqual({ ok: false, error: 'take_not_ready' })
  })
})

describe('the Workflows', () => {
  it('plan a round, write each take from its parent keeping its photo and text, and read back as rounds and a tree', async () => {
    const request = await ask('Show me new takes')
    expect((await room()).chat.busy).toBe(true)
    await drain()
    const r = await room()
    expect(r.chat.busy).toBe(false)
    expect(r.chat.turns).toMatchObject([{ id: request.requestId, slideId: 'sl_slide0001', status: 'planned', reply: 'Three takes.', rounds: [{ number: 1, takes: [{ name: 'Big number', status: 'ready' }, {}, {}] }] }])
    const [original, ...made] = r.takes
    expect(original).toMatchObject({ origin: 'original', parentId: null })
    expect(made.map((t) => [t.name, t.status, t.parentId])).toEqual([
      ['Big number', 'ready', original.id],
      ['Myth', 'ready', original.id],
      ['Checklist', 'ready', original.id],
    ])
    expect(made[0].slide).toMatchObject({ id: 'sl_slide0001', layers: [{ type: 'html' }, { id: 'ly_text0001', text: 'Not enough salt' }] })
    expect(r.rounds).toEqual([expect.objectContaining({ number: 1, groups: [{ parentId: original.id, takeIds: made.map((t) => t.id) }] })])
    expect(r.inUseTakeId).toBe(original.id)
    expect([...bucket.keys()]).toHaveLength(3)
    expect(fake.calls.map((c) => c.tool)).toEqual(['plan_takes', 'write_take', 'check_take', 'write_take', 'check_take', 'write_take', 'check_take'])
  })

  it('draws a photo the writer names as a photo layer of the take', async () => {
    fake.photo = true
    fake.plan = { reply: 'One with the frame.', groups: [{ parent: 1, takes: [brief('Frame')] }] }
    await ask('Use the frame at 1s')
    await drain()
    const [, take] = (await room()).takes
    expect(take.slide?.layers.at(-1)).toMatchObject({ type: 'photo', photoId: 'ph_frame0001', crop: { zoom: 2, cy: 0.4 }, x: 0, y: 0, w: 1 })
  })

  it('save the layers written so far while a take streams, and replace them with the slide in one write', async () => {
    fake.plan = { reply: 'One take.', groups: [{ parent: 1, takes: [brief('Big number')] }] }
    await ask('Show me new takes')
    await drain()
    expect(fake.previews).toEqual([{ status: 'writing', slide: null, preview: expect.any(String) }])
    const preview = JSON.parse((fake.previews[0] as { preview: string }).preview) as Slide
    expect(preview).toMatchObject({ id: 'sl_slide0001', layers: [{ type: 'html', html: expect.stringContaining('#123456') }] })
    const take = (await room()).takes[1]
    expect(take).toMatchObject({ status: 'ready', preview: null, doing: null })
    expect(take.slide?.layers[0]).toEqual(preview.layers[0])
  })

  it('pay for nothing twice when a run repeats, and a rewrite at the check is saved and rendered again', async () => {
    fake.rewrite = true
    await ask('Show me new takes')
    await drain()
    const calls = fake.calls.length
    await planRun(runs[0])
    await takeRun(runs[1].replace(/-1$/, ''))
    expect(fake.calls).toHaveLength(calls)
    const take = (await room()).takes[1]
    expect(take.slide?.layers).toEqual([expect.objectContaining({ html: expect.stringContaining('#654321') })])
  })

  it('a chat-only answer makes no round, and a plan with no valid parent fails the request', async () => {
    fake.plan = { reply: 'Glad you like it.', groups: [] }
    await ask('thanks')
    await drain()
    fake.plan = { reply: 'Sure.', groups: [{ parent: 4, takes: [brief('Ghost')] }] }
    await ask('two more')
    await drain()
    const r = await room()
    expect(r.rounds).toEqual([])
    expect(r.chat.turns.map((t) => [t.status, t.reply, t.errorCode])).toEqual([
      ['planned', 'Glad you like it.', null],
      ['failed', null, 'takes_failed'],
    ])
  })

  it('a failed take is written again once on retry, at a new attempt', async () => {
    fake.failWrite = true
    await ask('Show me new takes')
    await drain()
    const failed = (await room()).takes[1]
    expect(failed).toMatchObject({ status: 'failed', errorCode: 'takes_failed', attempt: 1 })
    fake.failWrite = false
    const [one, two] = await Promise.all([retryTake(dana, { takeId: failed.id }), retryTake(dana, { takeId: failed.id })])
    expect([one, two]).toMatchObject([{ ok: true, take: { attempt: 2, status: 'writing' } }, { ok: true, take: { attempt: 2 } }])
    expect(runs.filter((id) => id.startsWith(failed.id))).toEqual([`${failed.id}-1`, `${failed.id}-2`])
    await takeRun(failed.id, 1)
    expect((await room()).takes[1]).toMatchObject({ status: 'writing', attempt: 2 })
    await takeRun(failed.id, 2)
    expect((await room()).takes[1]).toMatchObject({ status: 'ready', attempt: 2 })
    expect(await retryTake(dana, { takeId: failed.id })).toEqual({ ok: false, error: 'not_failed' })
  })
})

describe('askGlendy', () => {
  const askAll = async (text: string, requestKey: string = crypto.randomUUID()) => {
    const result = await askGlendy(dana, { carouselId: 'c1', requestKey, text })
    if (!result.ok) throw new Error(result.error)
    return result
  }
  const chat = async () => {
    const result = await getCarouselChat(dana, { carouselId: 'c1' })
    if (!result.ok) throw new Error(result.error)
    return result.chat
  }
  let callIds = 0
  /** One answer of the chat's model: its words, and the tools it calls. */
  const say = (words: string | null, ...calls: [string, object][]): ChatAnswer => ({
    finishReason: calls.length ? 'tool_calls' : 'stop',
    messages: [{ role: 'assistant', content: words, ...(calls.length && { toolCalls: calls.map(([name, input]) => ({ id: `call_${++callIds}`, type: 'function', function: { name, arguments: JSON.stringify(input) } })) }) }],
  })
  /** What the model was sent at request `n`: the context and the creator's words, then each tool result as text. */
  const sent = (n: number) => JSON.stringify(fake.chatRequests[n].messages)

  it('makes versions on the slides Glendy names, one round on each from the slide as it is, and answers last', async () => {
    fake.chat = [
      say(null, ['make_versions', { slides: [{ slide: 2, takes: [brief('Light')] }, { slide: 1, takes: [brief('Light')] }, { slide: 9, takes: [brief('Ghost')] }] }]),
      say('One light version of slides 1 and 2.'),
    ]
    const key = crypto.randomUUID()
    const first = await askAll('Make slides 1 and 2 light mode', key)
    expect(await askAll('Make slides 1 and 2 light mode', key)).toEqual(first)
    expect(first).toMatchObject({ status: 'planning', slideIds: [] })
    // The turn carries the client's key, so a client showing the ask before the server has it can swap in this copy.
    expect((await chat()).turns).toMatchObject([{ id: first.askId, requestKey: key, slideId: null, status: 'planning', rounds: [] }])
    await drain()
    expect(await askAll('Make slides 1 and 2 light mode', key)).toMatchObject({ status: 'planned', slideIds: ['sl_slide0002', 'sl_slide0001'] })
    const c = await chat()
    expect(c.busy).toBe(false)
    expect(c.turns).toMatchObject([
      {
        id: first.askId,
        slideId: null,
        text: 'Make slides 1 and 2 light mode',
        reply: 'One light version of slides 1 and 2.',
        rounds: [
          { slideId: 'sl_slide0002', number: 1, takes: [{ name: 'Light', status: 'ready', slide: { id: 'sl_slide0002' }, inUse: false }] },
          { slideId: 'sl_slide0001', number: 1, takes: [{ name: 'Light', status: 'ready', slide: { id: 'sl_slide0001' }, inUse: false }] },
        ],
      },
    ])
    expect(fake.chatRequests).toHaveLength(2)
    // Like an MCP client, the model starts from when the creator asked and their words, and reads the board with get_carousel.
    expect(fake.chatRequests[0].messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', content: expect.stringMatching(/^The creator asked at \d{4}-\d\d-\d\dT[\d:.]+Z \(UTC\)\.$/) },
          { type: 'text', content: 'Make slides 1 and 2 light mode' },
        ],
      },
    ])
    expect(sent(1)).toContain('{\\"ok\\":true,\\"slides\\":[{\\"slideId\\":\\"sl_slide0002\\"')
    expect(rows("SELECT slide_id, name FROM slide_take WHERE origin = 'original' ORDER BY slide_id")).toEqual([
      { slide_id: 'sl_slide0001', name: 'Original' },
      { slide_id: 'sl_slide0002', name: 'Original' },
    ])
    const r = await room()
    expect(r.rounds).toMatchObject([{ number: 1, text: 'Make slides 1 and 2 light mode' }])
    expect(r.chat.turns).toEqual(c.turns)
  })

  it('reads another carousel of the brand, never one outside it, and imports its frames into the open carousel only', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating');
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc9', 'b2', 'p1', 'u2', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c9', 'vc9', 'b2', 'u2', 'generating');
    `)
    const cta = { id: 'sl_ctaslide1', layers: [{ type: 'html', id: 'ly_ctahtml01', name: 'CTA', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, html: '<p>Made with glendy.ai</p>' }] }
    await writeDraft('c2', 1, { doc: { ...draft, title: 'Part 1', slides: [cta] } as typeof draft, model: 'm' })
    await writeDraft('c9', 1, { doc: { ...draft, title: 'Secret' }, model: 'm' })
    fake.chat = [
      say(null, ['list_carousels', {}], ['get_carousel', { carouselId: 'c2' }], ['get_carousel', { carouselId: 'c9' }]),
      say(null, ['import_frames', { carouselId: 'c2', sourceCarouselId: 'c2', slides: [1], addToCarousel: true }]),
      say('Added the CTA from Part 1.'),
    ]
    const before = await getCarousel(dana, { carouselId: 'c2' })
    await askAll('Add the CTA slide from Part 1 to the end')
    await drain()
    expect(sent(1)).toContain('Part 1')
    expect(sent(1)).toContain('Made with glendy.ai')
    expect(sent(1)).not.toContain('Secret')
    expect(sent(1)).toContain('{\\"ok\\":false,\\"error\\":\\"not_found\\"}')
    // The write ignores the carouselId the model sent: it lands on the open carousel, and the source is unchanged.
    const after = await getCarousel(dana, { carouselId: 'c1' })
    if (!after.ok || !after.doc) throw new Error('no doc')
    expect(after.doc.slides.map((sl) => sl.id)).toHaveLength(draft.slides.length + 1)
    expect(after.doc.slides.at(-1)?.layers[0]).toMatchObject({ type: 'html', html: '<p>Made with glendy.ai</p>' })
    expect(after.doc.slides.at(-1)?.id).not.toBe('sl_ctaslide1')
    expect(await getCarousel(dana, { carouselId: 'c2' })).toEqual(before)
  })

  it("applies Glendy's direct board edits, tells the model when a call fails, and lets undo revert them", async () => {
    fake.chat = [
      say(
        null,
        ['update_frame', { frameId: 'sl_slide0001', ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { opacity: 0.4 } }] }],
        ['update_frame', { frameId: 'sl_slide0001' }],
      ),
      say('Faded the headline on slide 1.'),
    ]
    const before = await getCarousel(dana, { carouselId: 'c1' })
    if (!before.ok) throw new Error(before.error)
    const asked = await askAll('Fade the headline on slide 1')
    await drain()
    const after = await getCarousel(dana, { carouselId: 'c1' })
    if (!after.ok || !after.doc) throw new Error('no doc')
    expect(after.carousel.revision).toBe(before.carousel.revision + 1)
    expect(after.doc.slides[0].layers[0]).toMatchObject({ id: 'ly_text0001', opacity: 0.4 })
    expect((await chat()).turns).toMatchObject([{ id: asked.askId, status: 'planned', reply: 'Faded the headline on slide 1.' }])
    expect(sent(1)).toContain('{\\"ok\\":false,\\"error\\":\\"invalid_input\\"}')
    // The conversation only grows: the edit shows in its result, never by rewriting what the model read first (#189).
    expect(fake.chatRequests[1].messages.slice(0, fake.chatRequests[0].messages.length)).toEqual(fake.chatRequests[0].messages)
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: draft })
  })

  it('runs no call twice when a step is retried after its first results were saved', async () => {
    fake.chat = [
      say(null, ['update_frame', { frameId: 'sl_slide0001', ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { opacity: 0.5 } }] }]),
      new Error('503 overloaded'),
      say('Faded the headline.'),
    ]
    const before = await getCarousel(dana, { carouselId: 'c1' })
    if (!before.ok) throw new Error(before.error)
    await askAll('Fade the headline on slide 1')
    await drain()
    const after = await getCarousel(dana, { carouselId: 'c1' })
    if (!after.ok) throw new Error(after.error)
    expect(after.carousel.revision).toBe(before.carousel.revision + 1)
    expect((await chat()).turns).toMatchObject([{ status: 'planned', reply: 'Faded the headline.' }])
  })

  it("reads the carousel's photos and revisions like an MCP client", async () => {
    fake.chat = [say(null, ['list_carousel_photos', {}], ['list_carousel_revisions', {}]), say('Here is what the carousel holds.')]
    await askAll('What photos and changes does this carousel have?')
    await drain()
    expect(sent(1)).toContain('{\\"ok\\":true,\\"photos\\":')
    expect(sent(1)).toContain('{\\"ok\\":true,\\"revisions\\":')
  })

  it('answers the model when a tool throws, and goes on', async () => {
    fake.chat = [say(null, ['list_uploads', { query: 'logo' }]), say('Search is down, so I could not find a logo.')]
    const asked = await askAll('Put the logo on every slide')
    await drain()
    expect(sent(1)).toContain('{\\"ok\\":false,\\"error\\":\\"tool_failed\\"}')
    expect((await chat()).turns).toMatchObject([{ id: asked.askId, status: 'planned', reply: 'Search is down, so I could not find a logo.' }])
  })

  const which = { intro: 'Two slides have numbers.', questions: [{ header: 'Slide', prompt: 'Which slide?', kind: 'single', options: ['Slide 1', 'Slide 2'] }, { header: 'Size', prompt: 'How big?', kind: 'text', options: [] }] }

  it('asks the creator which slide, stops polling while it waits, and goes on from the answer', async () => {
    fake.chat = [say('Quick check.', ['ask_questions', which]), say(null, ['make_versions', { slides: [{ slide: 1, takes: [brief('Huge')] }] }]), say('On it.')]
    const asked = await askAll('Make the number huge')
    waits.onWait = async () => {
      const c = await chat()
      expect(c.busy).toBe(false)
      expect(c.questions).toMatchObject([{ askId: asked.askId, seq: 1, intro: 'Two slides have numbers.', status: 'waiting', answers: null }])
      expect(c.turns).toMatchObject([{ status: 'planning' }])
      const questionsId = c.questions[0].id
      const answer = (answers: { picked: number[]; text: string }[]) => answerQuestions(dana, { carouselId: 'c1', questionsId, answer: { kind: 'answers', answers } })
      expect(await answer([{ picked: [0, 1], text: '' }, { picked: [], text: '' }])).toEqual({ ok: false, error: 'invalid_answer' })
      expect(await answer([{ picked: [2], text: '' }, { picked: [], text: '' }])).toEqual({ ok: false, error: 'invalid_answer' })
      expect(await answer([{ picked: [], text: 'the 40% one' }, { picked: [], text: '' }])).toEqual({ ok: true, status: 'answered' })
      expect((await chat()).busy).toBe(true)
    }
    await drain()
    expect(events).toEqual([`${asked.askId} questions-answered`])
    expect(sent(1)).toContain('1. Which slide?\\n   “the 40% one”\\n2. How big?\\n   No answer: your call.')
    const c = await chat()
    expect(c.questions).toMatchObject([{ status: 'answered', answers: [{ picked: [], text: 'the 40% one' }, { picked: [], text: '' }] }])
    expect(c.turns).toMatchObject([{ status: 'planned', reply: 'On it.', rounds: [{ slideId: 'sl_slide0001' }] }])
  })

  it("takes a reply in the creator's own words, refuses questions asked with another tool, and goes on when no answer comes", async () => {
    fake.chat = [say(null, ['ask_questions', which], ['make_versions', { slides: [{ slide: 1, takes: [brief('Huge')] }] }]), say(null, ['ask_questions', which]), say('Which one?', ['ask_questions', which]), say('Done.')]
    waits.onWait = async () => {
      const { questions } = await chat()
      expect(await answerQuestions(dana, { carouselId: 'c1', questionsId: questions[0].id, answer: { kind: 'reply', text: 'never mind, slide 2' } })).toEqual({ ok: true, status: 'replied' })
      waits.onWait = null
    }
    await askAll('Make the number huge')
    await drain()
    expect(sent(1)).toContain('call ask_questions alone')
    // The other call of that turn still runs.
    expect(rows('SELECT count(*) AS n FROM take_request')).toEqual([{ n: 1 }])
    expect(sent(2)).toContain('The creator answered in their own words instead: \\"never mind, slide 2\\"')
    expect(sent(3)).toContain('No answer came. Go on with your best judgment.')
    expect((await chat()).questions.map((q) => [q.status, q.reply])).toEqual([
      ['replied', 'never mind, slide 2'],
      ['expired', null],
    ])
  })

  it('answers without opening anything when it cannot tell which slide, and the next ask sees that turn', async () => {
    fake.chat = [say('Two slides have numbers. Which one?')]
    const asked = await askAll('Make the number huge')
    await drain()
    expect((await chat()).turns).toMatchObject([{ id: asked.askId, status: 'planned', reply: 'Two slides have numbers. Which one?', rounds: [] }])
    expect(rows('SELECT count(*) AS n FROM take_request')).toEqual([{ n: 0 }])
    fake.chat = [say(null, ['make_versions', { slides: [{ slide: 1, takes: [brief('Huge')] }] }]), say('On it.')]
    await askAll('slide 1')
    await drain()
    expect(sent(1)).toContain('Creator: Make the number huge\\nGlendy: Two slides have numbers. Which one?')
    expect((await chat()).turns.map((t) => t.rounds.length)).toEqual([0, 1])
  })

  it('refuses another creator, answers the model when a slide is not in the carousel, and fails the ask when the model does', async () => {
    expect(await askGlendy(eve, { carouselId: 'c1', requestKey: crypto.randomUUID(), text: 'slide 1' })).toEqual({ ok: false, error: 'not_found' })
    fake.chat = [say(null, ['make_versions', { slides: [{ slide: 7, takes: [brief('Ghost')] }] }]), say('There is no slide 7.')]
    await askAll('slide 7')
    await drain()
    expect(sent(1)).toContain('slide_not_found')
    fake.chat = [new AiFailure('takes_failed', 'refused')]
    await askAll('slide 1')
    await drain()
    expect((await chat()).turns).toMatchObject([
      { status: 'planned', reply: 'There is no slide 7.', rounds: [] },
      { status: 'failed', errorCode: 'takes_failed', rounds: [] },
    ])
  })

  describe('images', () => {
    it('shows the chat the frame it previewed on the next turn, and replays it from R2', async () => {
      fake.chat = [say(null, ['get_frame', { frameId: 'sl_slide0001' }]), say(null, ['get_frame', { frameId: 'sl_nope0000' }]), say('Looks right.')]
      await askAll('make a title frame, preview it and fix what looks off')
      await drain()
      const jpeg = Buffer.from([0xff, 0xd8, 9]).toString('base64')
      const results = (n: number) => fake.chatRequests[n].messages.filter((m) => m.role === 'tool').map((m) => (m.content as { content?: string }[]).map((p) => p.content ?? '').join('\n'))
      // Turn 2 sees the image as a part of the tool result; the JSON beside it has no pixels.
      expect(sent(1)).toContain(`"value":"${jpeg}"`)
      expect(results(1)[0]).toContain('"frameId":"sl_slide0001"')
      expect(results(1)[0]).not.toContain(jpeg)
      // A failed preview is words only, and the earlier image is still replayed.
      expect(results(2)[1]).toContain('"error":"not_found"')
      expect([...bucket.keys()].filter((k) => k.includes('/asks/'))).toHaveLength(1)
      expect(sent(2)).toContain(`"value":"${jpeg}"`)
    })
  })

  describe('styles', () => {
    beforeEach(() => {
      harness.current.sqlite.exec(`
        INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES
          ('s1', 'b1', 'u1', 'yatb', 'Black and yellow, huge type.'), ('s2', 'b1', 'u1', 'Bold serif', 'Serif.'), ('s3', 'b1', 'u1', 'Bold sans', 'Sans.'),
          ('s4', 'b2', 'u2', 'Eve style', 'Not yours.');
        INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
          VALUES ('i1', 's1', 0, 'brands/b1/styles/s1/i1', 'a.png', 'image/png', 3, 1080, 1350);
      `)
      bucket.set('brands/b1/styles/s1/i1', new Uint8Array([7, 8, 9]))
    })
    /** The tool results the model was sent at request `n`, as text. */
    const results = (n: number) => fake.chatRequests[n].messages.filter((m) => m.role === 'tool').map((m) => (m.content as { content: string }[]).map((p) => p.content).join('\n'))

    it("has the draft's list_styles and the shared get_style", () => {
      expect(CHAT_TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining(['create_frame', 'update_frame', 'update_carousel', 'list_styles', 'get_style', 'ask_questions']))
      expect(CHAT_TOOLS.find((t) => t.name === 'list_styles')).toBe(DRAFT_TOOLS.find((t) => t.name === 'list_styles'))
      expect(CHAT_TOOLS.find((t) => t.name === 'get_style')?.description).toBe(TOOLS.find((t) => t.name === 'get_style')?.description)
    })

    it("lists the creator's styles and reads one, with its reference images", async () => {
      fake.chat = [say(null, ['list_styles', {}], ['get_style', { styleId: 's1' }], ['get_style', { styleId: 's4' }]), say('You have yatb, Bold serif and Bold sans.')]
      await askAll('what styles do I have?')
      await drain()
      const [list, yatb, eves] = results(1)
      expect(list).toContain('"title":"yatb"')
      expect(list).toContain('"title":"Bold sans"')
      expect(list).not.toContain('Eve style')
      expect(yatb).toContain('"instructions":"Black and yellow, huge type."')
      expect(yatb).toContain('"references":[{"kind":"image","imageId":"i1","shown":true}],"referenceCount":1,"nextCursor":null')
      // The chat sees the style's reference image.
      expect(sent(1)).toContain(`"value":"${Buffer.from([7, 8, 9]).toString('base64')}"`)
      expect(eves).toContain('"error":"not_found"')
      expect((await chat()).turns).toMatchObject([{ status: 'planned', reply: 'You have yatb, Bold serif and Bold sans.', rounds: [] }])
    })

    it('reads a portion of the references with limit, and the rest with cursor', async () => {
      harness.current.sqlite.exec(`
        INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
          VALUES ('i2', 's1', 1, 'brands/b1/styles/s1/i2', 'b.png', 'image/png', 3, 1080, 1350);
      `)
      bucket.set('brands/b1/styles/s1/i2', new Uint8Array([4, 5, 6]))
      fake.chat = [say(null, ['get_style', { styleId: 's1', limit: 1 }]), say(null, ['get_style', { styleId: 's1', cursor: '1' }]), say('Two references.')]
      await askAll('show me my yatb style')
      await drain()
      expect(results(1)[0]).toContain('"references":[{"kind":"image","imageId":"i1","shown":true}],"referenceCount":2,"nextCursor":"1"')
      expect(results(2)[1]).toContain('"references":[{"kind":"image","imageId":"i2","shown":true}],"referenceCount":2,"nextCursor":null')
      expect(sent(2)).toContain(`"value":"${Buffer.from([4, 5, 6]).toString('base64')}"`)
    })
  })
})

describe('useTake', () => {
  it('puts the take in the carousel as one undoable revision, keeping the slide id, and in use follows it', async () => {
    await ask('Show me new takes')
    await drain()
    const [original, big] = (await room()).takes
    const used = await useTake(dana, { takeIds: [big.id], batchId: crypto.randomUUID() })
    expect(used).toMatchObject({ ok: true })
    const doc = await getCarousel(dana, { carouselId: 'c1' })
    expect(doc.ok && doc.doc?.slides.map((s) => s.id)).toEqual(['sl_slide0001', 'sl_slide0002'])
    expect((await room()).inUseTakeId).toBe(big.id)

    const next = await ask('make it smaller', [big.id])
    expect(next.parentTakeIds).toEqual([big.id])
    const fresh = await ask('Show me new takes')
    expect(fresh.parentTakeIds).toEqual([big.id])

    expect(await undoCarousel(dana, { carouselId: 'c1', revision: used.ok ? used.revision : 0 })).toMatchObject({ ok: true })
    expect((await room()).inUseTakeId).toBe(original.id)
    expect(await useTake(eve, { takeIds: [big.id], batchId: crypto.randomUUID() })).toEqual({ ok: false, error: 'not_found' })
  })

  it('a hand edit leaves no take in use, and the next open ask saves it as a second original', async () => {
    await ask('Show me new takes')
    await applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'More salt' } }] })
    expect((await room()).inUseTakeId).toBeNull()
    await ask('Show me new takes')
    expect(rows("SELECT count(*) AS n FROM slide_take WHERE origin = 'original'")).toEqual([{ n: 2 }])
  })
})

describe('AI billing across TakeRequestWorkflow, TakeWorkflow, and CarouselAskWorkflow', () => {
  it('writes auditable ai_charge rows for take_plan, take_write, take_check, and ask_turn when BILLING_ENABLED is true', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'true'
    ;(env as unknown as Record<string, unknown>).AI_WALLET_ENABLED = 'true'
    try {
      await ask('Show me new takes')
      await drain()

      fake.chat = [
        {
          messages: [{ role: 'assistant', content: 'Looks crisp.' }],
          finishReason: 'stop',
          aiUsage: { inputTokens: 1_500, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
        } as unknown as ChatAnswer,
      ]
      await askGlendy(dana, { carouselId: 'c1', requestKey: crypto.randomUUID(), text: 'How does slide 1 look?' })
      await drain()

      const charges = harness.current.sqlite
        .prepare(`SELECT entry_type, amount_micros, carousel_id, metadata FROM wallet_ledger WHERE entry_type = 'ai_charge'`)
        .all() as { entry_type: string; amount_micros: number; carousel_id: string; metadata: string }[]
      const ops = charges.map((c) => (JSON.parse(c.metadata) as { operation: string }).operation)
      expect(ops).toContain('take_plan')
      expect(ops).toContain('take_write')
      expect(ops).toContain('take_check')
      expect(ops).toContain('ask_turn')
      for (const c of charges) {
        const meta = JSON.parse(c.metadata) as { marginBps: number; chargedMicros: number; apiCostMicros: number; model: string }
        expect(c.carousel_id).toBe('c1')
        expect(c.amount_micros).toBe(-meta.chargedMicros)
        expect(meta.marginBps).toBe(2000)
        expect(meta.apiCostMicros).toBeGreaterThan(0)
        expect(meta.model).toBe('claude-haiku-5-5')
      }
    } finally {
      ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
      ;(env as unknown as Record<string, unknown>).AI_WALLET_ENABLED = 'false'
    }
  })

  it('allows starting when balance > 0, finishes turn 1 even if dipping < 0, stops before turn 2, and blocks new asks', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'true'
    ;(env as unknown as Record<string, unknown>).AI_WALLET_ENABLED = 'true'
    try {
      // Seed welcome credit ($1.00) and debit $0.9999 so only 100 micros remain (> 0).
      harness.current.sqlite.exec(`
        INSERT INTO wallet_ledger (id, user_id, entry_type, amount_micros, idempotency_key)
          VALUES ('w1', 'u1', 'free_grant', 1000000, 'free_grant:welcome:u1'),
                 ('w2', 'u1', 'ai_charge', -999900, 'ai:prior-drain');
      `)

      fake.chat = [
        {
          messages: [
            {
              role: 'assistant',
              content: null,
              toolCalls: [{ id: 'tc_1', type: 'function', function: { name: 'get_carousel', arguments: '{}' } }],
            },
          ],
          finishReason: 'tool_calls',
          // 1,000 in (100 micros) + 500 out (250 micros) = 350 micros -> +20% = 420 micros -> balance becomes -320 micros.
          aiUsage: { inputTokens: 1_000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
        } as unknown as ChatAnswer,
        {
          messages: [{ role: 'assistant', content: 'Turn 2 should never run' }],
          finishReason: 'stop',
          aiUsage: { inputTokens: 1_000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
        } as unknown as ChatAnswer,
      ]

      const started = await askGlendy(dana, { carouselId: 'c1', requestKey: crypto.randomUUID(), text: 'Inspect slides' })
      expect(started.ok).toBe(true)
      await drain()

      // Turn 1 finished & billed 420 micros (dipping balance to -320 micros); Turn 2 never ran.
      expect(fake.chatRequests).toHaveLength(1)
      const balance = harness.current.sqlite
        .prepare(`SELECT sum(amount_micros) AS total FROM wallet_ledger WHERE user_id = 'u1'`)
        .get() as { total: number }
      expect(balance.total).toBe(-320)

      // Queuing another ask is now blocked until topped up.
      const next = await askGlendy(dana, { carouselId: 'c1', requestKey: crypto.randomUUID(), text: 'One more thing' })
      expect(next).toEqual({ ok: false, error: 'insufficient_funds' })
    } finally {
      ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
      ;(env as unknown as Record<string, unknown>).AI_WALLET_ENABLED = 'false'
      ;(env as unknown as Record<string, unknown>).GLENDY_AGENT_ENABLED = 'false'
    }
  })

  it('blocks askGlendy, askForTakes, and retryTake when hosted AI is disabled without writing rows or starting workflows', async () => {
    for (const flags of [
      { BILLING_ENABLED: 'false', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' },
      { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' },
      { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'true', GLENDY_AGENT_ENABLED: 'false' },
      { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'true' },
    ]) {
      Object.assign(env, flags)
      expect(await askGlendy(dana, { carouselId: 'c1', requestKey: crypto.randomUUID(), text: 'Brighter' })).toEqual({
        ok: false,
        error: 'hosted_ai_disabled',
      })
      expect(await askForTakes(dana, { carouselId: 'c1', slideId: 'sl_slide0001', requestKey: crypto.randomUUID(), text: 'Shorter' })).toEqual({
        ok: false,
        error: 'hosted_ai_disabled',
      })
      expect(await retryTake(dana, { takeId: 'tk_any' })).toEqual({
        ok: false,
        error: 'hosted_ai_disabled',
      })
    }
    Object.assign(env, { BILLING_ENABLED: 'false', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' })
    expect(rows('SELECT count(*) AS n FROM carousel_ask')).toEqual([{ n: 0 }])
    expect(rows('SELECT count(*) AS n FROM take_request')).toEqual([{ n: 0 }])
    expect(runs).toHaveLength(0)
  })
})
