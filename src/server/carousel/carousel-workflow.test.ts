import { env } from 'cloudflare:workers'
import type { StreamChunk } from '@tanstack/ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarouselProgress, ConversationPart } from '#/lib/carousel'
import { boardSql, migratedDrizzle } from '#/server/db/test-db'
import type { DraftAnswer, DraftRequest } from './ai'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

type Script = (turn: number) => { say?: string; calls?: { name: string; input: object }[]; finish?: string }
// The model, the browser and the ffmpeg container are faked at the ai, browser and media modules' boundaries.
const fake = vi.hoisted(() => ({
  script: (() => ({})) as unknown as Script,
  requests: [] as unknown[],
  // The URL of each render, and what the progress and the conversation's live reply held when it started.
  renders: [] as { url: string; progress: unknown; live: unknown }[],
  cuts: [] as number[][],
  failCut: false,
  failAt: null as number | null,
  // Set to stream each write_slide input in two pieces, the last layer cut in half, calling it after each piece.
  onStream: null as ((at: string) => Promise<void>) | null,
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is faked in media.ts')) }))
vi.mock('./ai', async (original) => {
  const ai = await original<typeof import('./ai')>()
  return {
    ...ai,
    askDraftModel: async (request: DraftRequest, watch?: (chunk: StreamChunk) => void): Promise<DraftAnswer> => {
      fake.requests.push(request)
      const turn = request.messages.filter((m) => m.role === 'assistant').length + 1
      if (turn === fake.failAt) throw new ai.AiFailure('script_failed', 'the model answered with a 400')
      const { say, calls = [], finish = calls.length ? 'tool_calls' : 'stop' } = fake.script(turn)
      if (finish === 'length') return { messages: [], finishReason: 'length' }
      const toolCalls = calls.map((c, i) => ({ id: `toolu_${turn}x${i}abcdef`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input) } }))
      for (const { id, function: call } of toolCalls) {
        if (!fake.onStream || !watch || call.name !== 'write_slide') continue
        const cut = call.arguments.lastIndexOf('{"name"') + 12
        const index = (JSON.parse(call.arguments) as { index: number }).index
        // Past the preview's 300 ms throttle.
        vi.setSystemTime(Date.now() + 1000)
        watch({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: call.name } as StreamChunk)
        watch({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta: call.arguments.slice(0, cut) } as StreamChunk)
        await fake.onStream(`${index} streaming`)
        watch({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta: call.arguments.slice(cut) } as StreamChunk)
        watch({ type: 'TOOL_CALL_END', toolCallId: id } as StreamChunk)
        await fake.onStream(`${index} written`)
      }
      return { messages: [{ role: 'assistant', content: say ?? null, ...(toolCalls.length && { toolCalls }) }], finishReason: finish }
    },
  }
})
vi.mock('./browser', () => ({
  screenshotPages: async (urls: string[]) => {
    const row = harness.current.sqlite.prepare(`SELECT progress, live FROM carousel JOIN glendy_turn ON carousel_id = carousel.id WHERE carousel.status = 'generating'`).get() as { progress: string; live: string }
    fake.renders.push({ url: urls[0], progress: JSON.parse(row.progress), live: JSON.parse(row.live) })
    return [new Uint8Array([0xff, 0xd8, fake.renders.length])]
  },
}))
vi.mock('./media', async (original) => ({
  ...(await original<typeof import('./media')>()),
  cutFrames: async (_key: string, timesMs: number[]) => {
    fake.cuts.push(timesMs)
    await new Promise((resolve) => setTimeout(resolve, 1))
    if (fake.failCut) throw new Error('ffmpeg exited 1')
    return timesMs.map((timeMs) => ({ timeMs, width: 1080, height: 1920, jpeg: new Uint8Array([0xff, 0xd8, timeMs % 256]) }))
  },
}))

const { captureFrame, deleteCarousel, getCarousel } = await import('./carousels')
const { CarouselWorkflow } = await import('./carousel-workflow')
const { TurnWorkflow } = await import('./turn-workflow')
const { getBoardChat, retryTurn, sendMessage } = await import('./turns')
const { MAX_TURNS, PERSON_SVG } = await import('./draft-agent')
const { renderSheet, renderSlide } = await import('./render')
const { boardPhotoKey, framePhotos } = await import('./photos')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const round = (n: number) => Math.round(n * 1e4) / 1e4

const runs: string[] = []
const turnRuns: string[] = []
const processed: string[] = []
const terminated: string[] = []
/** What the post's processing does while the run waits for it, called at each of the run's sleeps. */
let whileWaiting: () => void | Promise<void> = () => {}
const bucket = new Map<string, Uint8Array>()
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
  CAROUSEL: {
    create: async ({ id }: { id: string }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  TURN: {
    create: async ({ id }: { id: string }) => {
      if (turnRuns.includes(id)) throw new Error('instance.already_exists')
      turnRuns.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  PROCESS: {
    create: async ({ id }: { id: string }) => {
      if (processed.includes(id)) throw new Error('instance.already_exists')
      processed.push(id)
    },
  },
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length, arrayBuffer: async () => bucket.get(key)?.buffer } : null),
    head: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/** A Workflow step runner: a step that throws runs once more, after `beforeRetry`, as Workflows would retry it. */
const steps = (beforeRetry = () => {}) => ({
  do: async (_name: string, ...args: unknown[]) => {
    const fn = args.at(-1) as () => Promise<unknown>
    try {
      return await fn()
    } catch {
      beforeRetry()
      return fn()
    }
  },
  sleep: async () => whileWaiting(),
})

/** The turn that drafts the carousel. */
const turnOf = (carouselId: string) => String(rows(`SELECT id FROM glendy_turn WHERE carousel_id = '${carouselId}' ORDER BY created_at DESC`)[0]?.id)

/** Runs the draft's Workflow inline, for the turn that drafts the carousel. */
function runWorkflow(carouselId: string, attempt = 1, beforeRetry = () => {}) {
  return new CarouselWorkflow({} as never, {} as never).run({ payload: { carouselId, attempt, turnId: turnOf(carouselId) } } as never, steps(beforeRetry) as never)
}

/** Runs a turn's Workflow inline: its sources' processing, then it hands the carousel to its draft. */
function runTurn(turnId: string, attempt = 1) {
  return new TurnWorkflow({} as never, {} as never).run({ payload: { turnId, attempt } } as never, steps() as never)
}

/** Sends a message on the board and runs its turn up to the draft; the carousel the turn drafts. */
async function generated(message?: string, boardId = 'bd1') {
  const result = await sendMessage(dana, { boardId, messageId: crypto.randomUUID(), ...(message && { text: message }) })
  if (!result.ok || !result.turn.carouselId) throw new Error(result.ok ? 'no carousel' : result.error)
  // The turn's processing writes two messages before the draft; the draft's tests read it from seq 1 on.
  harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'running' WHERE id = '${result.turn.id}'`)
  return result.turn.carouselId
}

async function drafted() {
  const id = await generated()
  expect(await runWorkflow(id)).toEqual({ status: 'draft' })
  const result = await getCarousel(dana, { carouselId: id })
  if (!result.ok || !result.doc) throw new Error('expected a draft')
  return { id, doc: result.doc }
}

const outline = {
  title: 'Three things I learned',
  look: {
    displayFont: 'Anton',
    bodyFont: 'Inter',
    sizes: { headline: 120, subhead: 64, body: 40, label: 28 },
    colors: { background: '#000000', text: '#ffffff', muted: '#a1a1aa', accent: '#548cff', highlight: '#facc15' },
    margin: 72,
    background: 'Flat black.',
    decoration: 'None.',
  },
  slides: [
    { idea: 'Hook', layout: 'big statement', content: ['Three things I learned'], needsPerson: true },
    { idea: 'The end', layout: 'quote', content: ['The end'], needsPerson: false },
  ],
}
const hook = {
  index: 0,
  note: null,
  layers: [
    { name: 'Background', role: null, left: 0, top: 0, width: 1080, height: 1350, html: '<div style="width:100%;height:100%;background:#000"><img src="photo:ph_abc12345"></div>' },
    { name: 'Me', role: 'person', left: 540, top: 700, width: 540, height: 650, html: PERSON_SVG },
  ],
}
const end = { index: 1, note: null, layers: [{ name: 'Headline', role: null, left: 72, top: 900, width: 936, height: 200, html: '<p>The end</p>' }] }

/** Outline, slide 0, a render and a frame, slide 1, the whole carousel, finish. */
const story: Script = (turn) =>
  [
    { say: 'Bold type on black.', calls: [{ name: 'set_outline', input: outline }] },
    { calls: [{ name: 'write_slide', input: hook }] },
    { calls: [{ name: 'render_slide', input: { index: 0 } }, { name: 'view_frame', input: { ms: 7010 } }] },
    { calls: [{ name: 'write_slide', input: end }] },
    { calls: [{ name: 'render_carousel', input: {} }] },
    { calls: [{ name: 'finish', input: { summary: 'Two slides, hook first.' } }] },
  ][turn - 1] ?? {}

beforeEach(() => {
  Object.assign(fake, { script: story, requests: [], renders: [], cuts: [], failCut: false, failAt: null, onStream: null })
  vi.useRealTimers()
  runs.length = 0
  turnRuns.length = 0
  processed.length = 0
  terminated.length = 0
  whileWaiting = () => {}
  bucket.clear()
  bucket.set('accounts/a1/posts/p1/derived/v1/storyboard/0.jpg', new Uint8Array([1, 2, 3]))
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 2000);
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, duration_ms, fps, source) VALUES
      ('v1', 'p1', 'video', 0, 'accounts/a1/posts/p1/source/video-0.mp4', 'video/mp4', 2048, 10000, 30, 'apify');
    INSERT INTO video_transcript (asset_id, model, has_speech, text, segments) VALUES
      ('v1', 'whisper', 1, 'Hi, I am Dana.', '[{"startMs":0,"endMs":1200,"text":"Hi, I am Dana.","words":[]}]');
    INSERT INTO storyboard_sheet (asset_id, sheet, r2_key, start_ms, interval_ms, columns, rows, frame_count, tile_width, tile_height) VALUES
      ('v1', 0, 'accounts/a1/posts/p1/derived/v1/storyboard/0.jpg', 0, 1000, 4, 4, 10, 270, 480);
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    ${boardSql('bd2', 'b1', 'p2', 'u1', null)}
  `)
})

const requests = () => fake.requests as DraftRequest[]
/** The ids of the calls in the answer saved at `seq`, in order. */
const toolCallIds = (seq: number) => {
  const [answer] = JSON.parse(String(rows(`SELECT content FROM chat_message WHERE seq = ${seq}`)[0].content)) as { toolCalls: { id: string }[] }[]
  const ids = answer.toolCalls.map((c) => c.id)
  return [ids.slice(0, 3), ids[3]] as const
}
const askedTurns = () => requests().map((r) => r.messages.filter((m) => m.role === 'assistant').length + 1)
const seqs = () => rows(`SELECT seq, role FROM chat_message ORDER BY seq`).map((r) => `${r.seq}${String(r.role)[0]}`).join(' ')
const FULL_RUN = '0u 1a 2u 3a 4u 5a 6u 7a 8u 9a 10u 11a 12u'

/** A part as one line. */
const said = (p: ConversationPart) => (p.type === 'text' ? p.text : p.label)

describe('the CAROUSEL Workflow', () => {
  it('writes the draft as a tool loop: outline, slides drawn in layers with no photo, a render and a frame it looked at, the whole carousel, then finish', async () => {
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])

    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.carousel).toMatchObject({ status: 'draft', revision: 1, title: 'Three things I learned', model: 'claude-haiku-5-5', progress: null })
    const { doc } = result
    expect(doc.slides.map((s) => s.layers.some((l) => l.type === 'image'))).toEqual([false, false])
    expect(doc.slides[0].layers).toEqual([
      expect.objectContaining({ type: 'html', name: 'Background', html: '<div style="width:100%;height:100%;background:#000"></div>' }),
      expect.objectContaining({ type: 'html', name: 'Person', role: 'person', x: 0.5, y: round(700 / 1350), w: 0.5, h: round(650 / 1080) }),
    ])
    expect(rows(`SELECT revision, actor_via FROM carousel_revision`)).toEqual([{ revision: 1, actor_via: 'system' }])

    // The render loaded slide 0 from the progress through a signed URL, and its picture went to R2 under the carousel.
    const [render, sheet] = fake.renders
    expect(render.progress).toMatchObject({ aspect: '4:5', plan: { title: 'Three things I learned' }, slides: [{ id: doc.slides[0].id }, null], slideStatus: ['checking', 'queued'] })
    expect([...new URL(render.url).searchParams.keys()].sort()).toEqual(['attempt', 'slide', 'token'])
    // render_carousel loaded every written slide through a sheet URL, once each was done.
    expect(sheet.progress).toMatchObject({ slides: [{ id: doc.slides[0].id }, { id: doc.slides[1].id }], slideStatus: ['done', 'done'] })
    expect([...new URL(sheet.url).searchParams.keys()].sort()).toEqual(['attempt', 'sheet', 'token'])
    expect([...bucket.keys()].filter((k) => k.includes('/drafts/'))).toEqual([`brands/b1/boards/bd1/carousels/${id}/drafts/1/toolu_3x0abcdef.jpg`, `brands/b1/boards/bd1/carousels/${id}/drafts/1/toolu_5x0abcdef.jpg`])

    // The next turn saw the render and the frame as images, read back from R2.
    const shown = JSON.stringify(requests()[3].messages.slice(-2))
    expect(shown).toContain(Buffer.from([0xff, 0xd8, 1]).toString('base64'))
    expect(shown).toContain(Buffer.from([0xff, 0xd8, 7000 % 256]).toString('base64'))
    expect(fake.cuts).toEqual([[7000]])
    expect(rows(`SELECT origin, time_ms FROM photo`)).toEqual([{ origin: 'frame', time_ms: 7000 }])

    // The run is the board chat's first turn.
    expect(seqs()).toBe(FULL_RUN)
    const conversation = await getBoardChat(dana, { boardId: 'bd1' })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages.flatMap((m) => m.parts.map(said))).toEqual([
      'Turn this video into an Instagram carousel.',
      'Bold type on black.',
      'Wrote the outline: 2 slides',
      'Wrote slide 1',
      'Checked slide 1',
      'Looked closer at 0:07 in your video',
      'Wrote slide 2',
      'Looked at the whole carousel',
      'Two slides, hook first.',
    ])
    expect(conversation.messages.flatMap((m) => m.parts.map((p) => (p.type === 'step' ? p.status : 'text')))).not.toContain('queued')
    // Once saved, nothing is live, and the draft ended its turn.
    expect(rows(`SELECT live, status, finished_at IS NOT NULL AS finished FROM glendy_turn`)).toEqual([{ live: null, status: 'done', finished: 1 }])
    // Deleting the carousel takes its renders with it.
    await deleteCarousel(dana, { carouselId: id })
    expect([...bucket.keys()].filter((k) => k.includes('/drafts/'))).toEqual([])
  })

  it('runs the calls of one answer in order, so a render sees the slide written earlier in the same answer', async () => {
    fake.script = (turn) =>
      [
        { calls: [{ name: 'set_outline', input: outline }] },
        {
          calls: [
            { name: 'write_slide', input: hook },
            { name: 'write_slide', input: end },
            { name: 'render_slide', input: { index: 0 } },
            { name: 'render_slide', input: { index: 1 } },
          ],
        },
        { calls: [{ name: 'finish', input: { summary: 'Two slides.' } }] },
      ][turn - 1] ?? {}
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(fake.renders.map((r) => r.progress)).toMatchObject([
      { slideStatus: ['checking', 'done'] },
      { slideStatus: ['done', 'checking'] },
    ])
    expect(JSON.stringify(rows(`SELECT content FROM chat_message WHERE seq = 4`))).not.toContain('not written yet')
    // While each render runs, the live reply has the calls before it done, it running, and the rest waiting.
    const [first, second] = toolCallIds(3)
    expect(fake.renders.map((r) => r.live)).toEqual([
      { seq: 3, thinking: false, parts: [], status: { [first[0]]: 'done', [first[1]]: 'done', [first[2]]: 'running' } },
      { seq: 3, thinking: false, parts: [], status: { [first[0]]: 'done', [first[1]]: 'done', [first[2]]: 'done', [second]: 'running' } },
    ])
  })

  it('marks a call that fails as failed in the live reply and in the conversation', async () => {
    let live: unknown
    fake.script = (turn) => {
      if (turn === 2) return { calls: [{ name: 'render_slide', input: { index: 5 } }, { name: 'write_slide', input: hook }, { name: 'render_slide', input: { index: 0 } }] }
      if (turn === 3) live = rows(`SELECT live FROM glendy_turn`)[0].live
      return turn === 1 ? { calls: [{ name: 'set_outline', input: outline }] } : { calls: [{ name: 'finish', input: { summary: 'One slide.' } }] }
    }
    const id = await generated()
    await runWorkflow(id)
    expect(fake.renders[0].live).toMatchObject({ status: { 'toolu_2x0abcdef': 'failed', 'toolu_2x1abcdef': 'done', 'toolu_2x2abcdef': 'running' } })
    // The next turn starts thinking.
    expect(JSON.parse(String(live))).toEqual({ seq: 5, thinking: true, parts: [], status: {} })
    const conversation = await getBoardChat(dana, { boardId: 'bd1' })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages[2].parts.map((p) => (p.type === 'step' ? `${p.label} ${p.status}` : p.text))).toEqual(["Couldn't check slide 6 failed", 'Wrote slide 1 done', 'Checked slide 1 done'])
  })

  describe('while an answer streams', () => {
    const twoSlides: Script = (turn) =>
      [
        { calls: [{ name: 'set_outline', input: outline }] },
        { calls: [{ name: 'write_slide', input: hook }, { name: 'write_slide', input: end }, { name: 'render_slide', input: { index: 0 } }] },
        { calls: [{ name: 'finish', input: { summary: 'Two slides.' } }] },
      ][turn - 1] ?? {}
    const progressNow = () => JSON.parse(String(rows(`SELECT progress FROM carousel`)[0].progress)) as CarouselProgress
    const building = (p: CarouselProgress) => (p.building ?? []).map((b) => `${b.index}:${b.slide.layers.map((l) => (l.type === 'html' ? l.name : l.type)).join(',')}`).join(' ')
    /** Lets the preview's save land, then notes what the progress shows. */
    const watching = (seen: string[], then?: (at: string) => void) => async (at: string) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      const p = progressNow()
      seen.push(`${at}: ${building(p)} | ${p.slides.map((s) => s?.layers.length ?? '-').join(',')}`)
      then?.(at)
    }

    it("shows each slide's complete layers in progress.building as they arrive, and the write that saves a slide replaces its preview", async () => {
      fake.script = twoSlides
      const seen: string[] = []
      let previewIds: string[] = []
      fake.onStream = watching(seen, (at) => at === '1 written' && (previewIds = (progressNow().building ?? []).map((b) => b.slide.id)))
      const id = await generated()
      expect(await runWorkflow(id)).toEqual({ status: 'draft' })
      expect(seen).toEqual([
        '0 streaming: 0:Background | -,-',
        '0 written: 0:Background,Person | -,-',
        '1 streaming: 0:Background,Person 1: | -,-',
        '1 written: 0:Background,Person 1:Headline | -,-',
      ])
      // Both writes ran before the render, each taking its own slide out of the preview.
      const atRender = fake.renders[0].progress as CarouselProgress
      expect(building(atRender)).toBe('')
      // The preview is the slide the write saved, ids included, so it turns into it in place.
      expect(atRender.slides.map((s) => s?.id)).toEqual(previewIds)
    })

    it('clears a preview whose call fails', async () => {
      let afterFailure = ''
      fake.script = (turn) => {
        if (turn === 3) afterFailure = `${building(progressNow())} | ${progressNow().slides.map((s) => s?.layers.length ?? '-').join(',')}`
        return turn === 2 ? { calls: [{ name: 'write_slide', input: { ...hook, layers: [...hook.layers, { name: 'Bad', left: 0 }] } }] } : twoSlides(turn)
      }
      const seen: string[] = []
      fake.onStream = watching(seen)
      const id = await generated()
      await runWorkflow(id)
      expect(seen.at(-1)).toBe('0 written: 0:Background,Person | -,-')
      expect(afterFailure).toBe(' | -,-')
    })

    it('writes no preview for a stale attempt', async () => {
      const id = await generated()
      const seen: string[] = []
      fake.script = twoSlides
      fake.onStream = watching(seen, (at) => at === '0 streaming' && void rows(`UPDATE carousel SET attempt = 2 WHERE id = '${id}'`))
      await runWorkflow(id)
      // The progress stays as it was when the attempt moved on.
      expect(new Set(seen.map((s) => s.split(': ')[1]))).toEqual(new Set(['0:Background | -,-']))
      expect(seen).toHaveLength(4)
    })
  })

  it('renders a slide of the progress, or all of them tiled, only for its own signed slide or sheet and attempt, while the draft is being written', async () => {
    const id = await generated()
    await runWorkflow(id)
    const { attempt, slide, token } = Object.fromEntries(new URL(fake.renders[0].url).searchParams)
    const query = { attempt, slide, token }
    // Saved: the progress is gone.
    expect(await renderSlide({ carouselId: id, ...query })).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'generating', progress = '{"aspect":"4:5","slides":[{"id":"sl_slide0001","photo":null,"layers":[]},{"id":"sl_slide0002","photo":null,"layers":[]}]}'`)
    expect(await renderSlide({ carouselId: id, ...query })).toEqual({ ok: true, aspect: '4:5', width: 1080, height: 1350, slide: { id: 'sl_slide0001', photo: null, layers: [] }, photos: {} })
    expect(await renderSlide({ carouselId: id, ...query, slide: '1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSlide({ carouselId: id, ...query, attempt: '2' })).toEqual({ ok: false, error: 'not_found' })

    const sheet = { attempt, token: new URL(fake.renders[1].url).searchParams.get('token') ?? '' }
    expect(await renderSheet({ carouselId: id, ...sheet })).toMatchObject({
      ok: true,
      aspect: '4:5',
      slides: [{ index: 0, slide: { id: 'sl_slide0001' } }, { index: 1, slide: { id: 'sl_slide0002' } }],
      columns: 2,
      tile: { width: 300, height: 375 },
      width: 24 + 2 * 324,
      height: 24 + 36 + 375 + 24,
    })
    // A slide's token opens no sheet, and a sheet's token opens no other attempt.
    expect(await renderSheet({ carouselId: id, attempt, token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSheet({ carouselId: id, ...sheet, attempt: '2' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('replays a turn that failed after its answer was saved, without asking the model again', async () => {
    const id = await generated()
    // Turn 2's tool results fail to save once, after its answer is in.
    harness.current.sqlite.exec(`CREATE TRIGGER d1_down BEFORE INSERT ON chat_message WHEN NEW.seq = 4 BEGIN SELECT RAISE(ABORT, 'D1 is down'); END`)
    const retried: string[] = []
    const retry = () => (retried.push('turn'), harness.current.sqlite.exec(`DROP TRIGGER IF EXISTS d1_down`))
    expect(await runWorkflow(id, 1, retry)).toEqual({ status: 'draft' })
    expect(retried).toHaveLength(1)
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])
    expect(seqs()).toBe(FULL_RUN)
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides.map((s) => s.layers.length)).toEqual([2, 1])
  })

  it(`stops after ${MAX_TURNS} turns and three renders of a slide, keeps what it wrote, and sends only the newest render`, async () => {
    fake.script = (turn) => (turn <= 2 ? story(turn) : { calls: [{ name: 'render_slide', input: { index: 0 } }] })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toHaveLength(MAX_TURNS)
    expect(fake.renders).toHaveLength(3)
    const last = JSON.stringify(requests().at(-1)?.messages)
    expect(last).toContain('turns left. Finish the slides you have and call finish.')
    expect(last).toContain('rendered 3 times already')
    expect(last.match(/"type":"image"/g)).toHaveLength(2) // the storyboard sheet and the newest render
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides).toHaveLength(1)
  })

  it('keeps nothing of an answer cut off at the length limit, runs none of it, and asks again with a note the creator never sees', async () => {
    let cut = false
    fake.script = (turn) => (turn === 2 && !cut ? ((cut = true), { calls: [{ name: 'write_slide', input: hook }], finish: 'length' }) : story(turn))
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toEqual([1, 2, 2, 3, 4, 5, 6])
    expect(JSON.stringify(requests()[2].messages.at(-1))).toContain('cut off at the length limit')
    expect(seqs()).toBe('0u 1a 2u 3u 4a 5u 6a 7u 8a 9u 10a 11u 12a 13u')
    const conversation = await getBoardChat(dana, { boardId: 'bd1' })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages.map((m) => m.seq)).toEqual([0, 1, 4, 6, 8, 10, 12])
  })

  it('fails as script_failed when the model refuses before it writes a slide', async () => {
    fake.script = () => ({ say: 'I cannot help with that.', finish: 'content_filter' })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT seq FROM chat_message`)).toEqual([{ seq: 0 }])
  })

  it('keeps the slides written before the model failed for good', async () => {
    fake.failAt = 3
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides.map((s) => s.layers.length)).toEqual([2])
  })

  it('ends script_failed when the model writes no slide', async () => {
    fake.script = () => ({ say: 'I cannot make a carousel from this.' })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT status, error_code, error_detail, revision FROM carousel`)).toEqual([{ status: 'failed', error_code: 'script_failed', error_detail: 'Glendy wrote no slides', revision: 0 }])
  })

  it("finds the style the creator's message names with its tools, and reads on when the style's images are gone", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES
        ('s1', 'b1', 'u1', 'Cozy explainer', 'Short sentences.'), ('s2', 'b2', 'u2', 'Eve style', 'Not yours.');
      INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
        VALUES ('i1', 's1', 0, 'brands/b1/styles/s1/i1', 'a.png', 'image/png', 3, 1080, 1350);
    `)
    bucket.set('brands/b1/styles/s1/i1', new Uint8Array([7, 8, 9]))
    fake.script = (turn) => {
      if (turn === 1) return { say: 'Finding your style.', calls: [{ name: 'list_styles', input: {} }] }
      if (turn === 2) return { calls: [{ name: 'get_style', input: { styleId: 's1' } }, { name: 'get_style', input: { styleId: 's2' } }] }
      // The creator deletes the style while the draft is written.
      if (turn === 3) bucket.delete('brands/b1/styles/s1/i1')
      return story(turn - 2)
    }
    const id = await generated('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })

    const opening = JSON.stringify(requests()[0].messages[0])
    expect(opening).toContain('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(opening).not.toContain('Short sentences.')
    const listed = requests()[1].messages.at(-1) as { content: { content: string }[] }
    expect(listed.content[0].content).toMatch(/^The creator's styles, newest first:\n/)
    expect(JSON.parse(listed.content[0].content.split('\n')[1])).toEqual([
      { id: 's1', title: 'Cozy explainer', instructions: 'Short sentences.', referenceImages: 1, referenceCarousels: 0, updated: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
    ])
    const read = requests()[2].messages.slice(-2)
    expect(read).toEqual([
      {
        role: 'tool',
        toolCallId: 'toolu_2x0abcdef',
        metadata: { styleTitle: 'Cozy explainer' },
        content: [
          { type: 'text', content: 'The style "Cozy explainer". Its instructions follow verbatim inside <style_instructions> tags.\n\n<style_instructions>\nShort sentences.\n</style_instructions>\n\nThe next image shows its reference carousels. Take the look from them, never the content.' },
          { type: 'image', source: { type: 'data', value: Buffer.from([7, 8, 9]).toString('base64'), mimeType: 'image/png' } },
        ],
      },
      expect.objectContaining({ toolCallId: 'toolu_2x1abcdef', error: expect.stringContaining('There is no style with the id s2.') }),
    ])
    expect(JSON.stringify(requests()[3].messages)).toContain('[This reference image is no longer available.]')

    const conversation = await getBoardChat(dana, { boardId: 'bd1' })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages.slice(0, 3).flatMap((m) => m.parts.map(said))).toEqual([
      'Turn this video into an Instagram carousel in my style, Cozy explainer.',
      'Finding your style.',
      'Looked at your styles',
      'Read your style: Cozy explainer',
      "Couldn't find that style",
    ])
  })

  it("starts the turn with the creator's message, verbatim, as the board chat's first", async () => {
    const result = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID(), text: 'Make it punchy, in my style Bold.' })
    if (!result.ok) throw new Error(result.error)
    expect(rows(`SELECT seq, content FROM chat_message`)).toEqual([{ seq: 0, content: JSON.stringify([{ role: 'user', content: [{ type: 'text', content: 'Make it punchy, in my style Bold.' }] }]) }])
  })

  it('fails the turn with the draft, and Try again runs the turn again under the next attempt with its messages started over, and the old attempt is skipped', async () => {
    fake.failAt = 1
    const id = await generated()
    const turnId = turnOf(id)
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT status, error_code FROM glendy_turn`)).toEqual([{ status: 'failed', error_code: 'script_failed' }])
    fake.failAt = null
    expect(await retryTurn(dana, { boardId: 'bd1', turnId })).toMatchObject({ ok: true, turn: { id: turnId, status: 'queued', attempt: 2, errorCode: null, carouselId: id } })
    expect(rows(`SELECT status, attempt, error_code FROM carousel`)).toEqual([{ status: 'generating', attempt: 2, error_code: null }])
    expect(turnRuns).toEqual([`${turnId}-1`, `${turnId}-2`])
    expect(await runTurn(turnId, 1)).toEqual({ status: 'skipped' })
    expect(await runTurn(turnId, 2)).toEqual({ status: 'drafting' })
    expect(runs).toEqual([`${id}-2`])
    expect(await runWorkflow(id, 1)).toEqual({ status: 'skipped' })
    expect(await runWorkflow(id, 2)).toEqual({ status: 'draft' })
    // The second attempt's processing step, then its draft.
    expect(seqs()).toBe('0u 1a 2u 3a 4u 5a 6u 7a 8u 9a 10u 11a 12u 13a 14u')
    expect(rows(`SELECT status FROM glendy_turn`)).toEqual([{ status: 'done' }])
  })

  it('saves the draft and ends its turn in one write, and Try again leaves a turn whose draft was saved alone', async () => {
    const { id } = await drafted()
    const turnId = turnOf(id)
    expect(rows(`SELECT status FROM glendy_turn`)).toEqual([{ status: 'done' }])
    // A turn marked failed with its draft saved: running it again would start over on a finished carousel.
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'failed', error_code = 'unknown'`)
    const before = seqs()
    expect(await retryTurn(dana, { boardId: 'bd1', turnId })).toMatchObject({ ok: true, turn: { status: 'failed', attempt: 1 } })
    expect([seqs(), rows(`SELECT status, attempt FROM carousel`)]).toEqual([before, [{ status: 'draft', attempt: 1 }]])
    expect(turnRuns).toEqual([`${turnId}-1`])
  })

  it('skips a carousel deleted while it was generating, and the delete stops its runs and ends its turn as cancelled', async () => {
    const id = await generated()
    const turnId = turnOf(id)
    expect(await deleteCarousel(dana, { carouselId: id })).toEqual({ ok: true })
    expect(terminated.sort()).toEqual([`${id}-1`, `${turnId}-1`].sort())
    expect(await runWorkflow(id)).toEqual({ status: 'skipped' })
    expect(rows(`SELECT status, error_code, carousel_id FROM glendy_turn`)).toEqual([{ status: 'failed', error_code: 'cancelled', carousel_id: null }])
    // The board takes its next message.
    expect(await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID() })).toMatchObject({ ok: true })
  })
})

describe('captureFrame', () => {
  it('puts a frame on a slide with no photo as a full-bleed image layer at the back, reusing the stored frame, as one revision', async () => {
    const { id, doc } = await drafted()
    // 7010 ms is in the frame that starts at 7000 ms, which the draft viewed.
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[0].id, timeMs: 7010 })
    if (!result.ok) throw new Error(result.error)
    expect(result.timeMs).toBe(7000)
    expect(result.doc.slides[0].layers.length).toBe(doc.slides[0].layers.length + 1)
    expect(result.doc.slides[0].layers[0]).toMatchObject({ type: 'image', x: 0, y: 0, w: 1, h: 1.25, photoId: result.photoId, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
    expect(fake.cuts).toEqual([[7000]])
    expect(rows(`SELECT revision, actor_via, json_array_length(ops) AS ops FROM carousel_revision ORDER BY revision`)).toEqual([
      { revision: 1, actor_via: 'system', ops: 0 },
      { revision: 2, actor_via: 'web', ops: 1 },
    ])
  })

  it('cuts a new moment once and serves it only to the owner', async () => {
    const { id, doc } = await drafted()
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[1].id, timeMs: 5000 })
    if (!result.ok) throw new Error(result.error)
    expect(fake.cuts).toEqual([[7000], [5000]])
    expect(result.timeMs).toBe(5000)
    // Another moment on the same slide replaces the photo in its layer rather than adding one.
    const again = await captureFrame(dana, { carouselId: id, slideId: doc.slides[1].id, timeMs: 7010 })
    if (!again.ok) throw new Error(again.error)
    expect(again.doc.slides[1].layers.filter((l) => l.type === 'image')).toEqual([expect.objectContaining({ photoId: again.photoId })])
    expect(again.photoId).not.toBe(result.photoId)
    expect(await boardPhotoKey(dana, { boardId: 'bd1', photoId: result.photoId })).toEqual({
      ok: true,
      key: `brands/b1/boards/bd1/photos/${result.photoId}.jpg`,
      contentType: 'image/jpeg',
    })
    expect(await boardPhotoKey(eve, { boardId: 'bd1', photoId: result.photoId })).toEqual({ ok: false, error: 'not_found' })
  })

  it('refuses a moment outside the video, a missing slide, a carousel still generating and someone else’s', async () => {
    const { id, doc } = await drafted()
    const slideId = doc.slides[0].id
    expect(await captureFrame(dana, { carouselId: id, slideId, timeMs: 10_000 })).toEqual({ ok: false, error: 'out_of_range' })
    expect(await captureFrame(dana, { carouselId: id, slideId, timeMs: -1 })).toEqual({ ok: false, error: 'out_of_range' })
    expect(await captureFrame(dana, { carouselId: id, slideId: 'sl_missing01', timeMs: 0 })).toEqual({ ok: false, error: 'not_found' })
    expect(await captureFrame(eve, { carouselId: id, slideId, timeMs: 0 })).toEqual({ ok: false, error: 'not_found' })
    const generating = await generated()
    expect(await captureFrame(dana, { carouselId: generating, slideId, timeMs: 0 })).toEqual({ ok: false, error: 'not_draft' })
  })

  it('reports frame_failed when the cut fails', async () => {
    const { id, doc } = await drafted()
    fake.failCut = true
    expect(await captureFrame(dana, { carouselId: id, slideId: doc.slides[0].id, timeMs: 5000 })).toEqual({ ok: false, error: 'frame_failed' })
  })
})

describe("a turn's wait for its source", () => {
  // Board bd2's post, p2, was never processed.
  const sentOn2 = async () => {
    const result = await sendMessage(dana, { boardId: 'bd2', messageId: crypto.randomUUID() })
    if (!result.ok || !result.turn.carouselId) throw new Error('no turn')
    return { turnId: result.turn.id, carouselId: result.turn.carouselId }
  }
  const processedAs = (status: string, mediaType = 'video', errorCode: string | null = null) => () => {
    harness.current.sqlite.exec(`
      UPDATE post SET process_status = '${status}', media_type = '${mediaType}', process_error_code = ${errorCode ? `'${errorCode}'` : 'NULL'} WHERE id = 'p2';
      INSERT OR IGNORE INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, duration_ms, fps, source) VALUES
        ('v2', 'p2', 'video', 0, 'accounts/a1/posts/p2/source/video-0.mp4', 'video/mp4', 2048, 10000, 30, 'apify');`)
  }
  const chat = async () => {
    const read = await getBoardChat(dana, { boardId: 'bd2' })
    if (!read.ok) throw new Error(read.error)
    return read.messages.flatMap((m) => m.parts.map((p) => (p.type === 'step' ? `${p.label} [${p.status}]${p.source ? ` ${p.source.status}${p.source.errorCode ? ` ${p.source.errorCode}` : ''}` : ''}` : p.text)))
  }

  it("has the post processed, shows it as Glendy's first step while it checks on it every 10 seconds, then drafts once it is ready", async () => {
    const { turnId, carouselId } = await sentOn2()
    const during: string[][] = []
    whileWaiting = async () => {
      harness.current.sqlite.exec(`UPDATE post SET process_status = 'transcribing' WHERE id = 'p2'`)
      during.push(await chat())
      whileWaiting = processedAs('ready')
    }
    expect(await runTurn(turnId)).toEqual({ status: 'drafting' })
    expect(processed).toEqual(['p2-1'])
    expect(during).toEqual([["Turn this video into an Instagram carousel.", "Processing @dana.cooks's video [running] transcribing"]])
    expect(await chat()).toEqual(['Turn this video into an Instagram carousel.', "Processed @dana.cooks's video [done] ready"])
    expect(rows(`SELECT status, live FROM glendy_turn`)).toEqual([{ status: 'running', live: null }])
    expect(runs).toEqual([`${carouselId}-1`])
    expect(await runWorkflow(carouselId)).toEqual({ status: 'draft' })
    expect(rows(`SELECT board_id, time_ms FROM photo`)).toEqual([{ board_id: 'bd2', time_ms: 7000 }])
    // The model reads the creator's message first, without the server's step.
    expect(JSON.stringify(requests()[0].messages)).not.toContain('process_source')
  })

  it("fails the turn and its draft with the post's error, shown on the step, and Try again processes the post again", async () => {
    const { turnId, carouselId } = await sentOn2()
    whileWaiting = processedAs('failed', 'video', 'post_unavailable')
    expect(await runTurn(turnId)).toEqual({ status: 'failed', errorCode: 'post_unavailable' })
    expect(rows(`SELECT status, error_code FROM carousel WHERE id = '${carouselId}'`)).toEqual([{ status: 'failed', error_code: 'post_unavailable' }])
    expect(rows(`SELECT status, error_code FROM glendy_turn`)).toEqual([{ status: 'failed', error_code: 'post_unavailable' }])
    expect(await chat()).toEqual(['Turn this video into an Instagram carousel.', "Couldn't process @dana.cooks's video [failed] failed post_unavailable"])
    expect(runs).toEqual([])

    expect(await retryTurn(dana, { boardId: 'bd2', turnId })).toMatchObject({ ok: true, turn: { status: 'queued', attempt: 2 } })
    // The failed attempt's step goes; the new one shows the post's first stage again until it is processed.
    expect(await chat()).toEqual(['Turn this video into an Instagram carousel.'])
    whileWaiting = processedAs('ready')
    expect(await runTurn(turnId, 2)).toEqual({ status: 'drafting' })
    expect(processed).toEqual(['p2-1', 'p2-2'])
    expect(await runWorkflow(carouselId, 2)).toEqual({ status: 'draft' })
  })

  it('fails not_a_video when the post turns out to be a slideshow', async () => {
    const { turnId } = await sentOn2()
    whileWaiting = processedAs('ready', 'carousel')
    expect(await runTurn(turnId)).toEqual({ status: 'failed', errorCode: 'not_a_video' })
  })

  it('drafts at once for a post another board already had processed', async () => {
    const result = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID() })
    if (!result.ok) throw new Error(result.error)
    whileWaiting = () => {
      throw new Error('a ready post needs no wait')
    }
    expect(await runTurn(result.turn.id)).toEqual({ status: 'drafting' })
    expect(processed).toEqual([])
  })

  it('refuses a second message while a turn is under way, and starts one turn for a repeated send', async () => {
    const messageId = crypto.randomUUID()
    const [a, b] = await Promise.all([sendMessage(dana, { boardId: 'bd2', messageId }), sendMessage(dana, { boardId: 'bd2', messageId })])
    expect(a).toMatchObject({ ok: true, turn: { status: 'queued' } })
    expect(b).toEqual(a)
    expect(turnRuns).toEqual([`${a.ok && a.turn.id}-1`])
    expect(rows(`SELECT count(*) AS n FROM carousel WHERE board_id = 'bd2'`)).toEqual([{ n: 1 }])
    expect(await sendMessage(dana, { boardId: 'bd2', messageId: crypto.randomUUID() })).toEqual({ ok: false, error: 'busy' })
    // A message id of another board's never reaches its turn, and another user's board is not found.
    expect(await sendMessage(dana, { boardId: 'bd1', messageId })).toEqual({ ok: false, error: 'not_found' })
    expect(await sendMessage(eve, { boardId: 'bd1', messageId: crypto.randomUUID() })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM chat_message`)).toEqual([{ n: 1 }])
  })
})

describe('framePhotos', () => {
  const photoKeys = () => [...bucket.keys()].filter((k) => k.includes('/photos/'))

  it('converges on one row and one file when two callers cut the same moment at once', async () => {
    const source = { boardId: 'bd1', brandId: 'b1', sourceId: 'bd1-s', assetId: 'v1', sourceKey: 'accounts/a1/posts/p1/source/video-0.mp4' }
    const [a, b] = await Promise.all([framePhotos(source, [5000]), framePhotos(source, [5000])])
    expect(fake.cuts).toEqual([[5000], [5000]])
    expect(a.get(5000)).toBe(b.get(5000))
    expect(rows(`SELECT count(*) AS n FROM photo`)).toEqual([{ n: 1 }])
    expect(photoKeys()).toEqual([`brands/b1/boards/bd1/photos/${a.get(5000)}.jpg`])
  })

  it('leaves no file behind when the board is deleted while the frame is cut', async () => {
    harness.current.sqlite.exec(`DELETE FROM board`)
    await expect(framePhotos({ boardId: 'bd1', brandId: 'b1', sourceId: 'bd1-s', assetId: 'v1', sourceKey: 'accounts/a1/posts/p1/source/video-0.mp4' }, [5000])).rejects.toThrow()
    expect(photoKeys()).toEqual([])
  })
})
