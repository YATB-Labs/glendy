import { env } from 'cloudflare:workers'
import type { StreamChunk } from '@tanstack/ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarouselProgress, ConversationPart } from '#/lib/carousel'
import { photoLayer } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'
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
  // What the creator does while the Workflow waits for answers. Null lets the wait time out.
  onWait: null as (() => Promise<void>) | null,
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
      return {
        messages: [{ role: 'assistant', content: say ?? null, ...(toolCalls.length && { toolCalls }) }],
        finishReason: finish,
      }
    },
  }
})
vi.mock('./browser', () => ({
  screenshotPages: async (urls: string[]) => {
    const row = harness.current.sqlite.prepare(`SELECT progress, live FROM carousel JOIN carousel_conversation ON carousel_id = carousel.id WHERE status = 'generating'`).get() as { progress: string; live: string }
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

const { applyCarouselOps, cutFrame, cutFrames, deleteCarousel, generateCarousel, getCarousel } = await import('./carousels')
const { CarouselWorkflow } = await import('./carousel-workflow')
const { getUploadAnswer, listUploadsAnswer } = await import('./analysis')
const { getCarouselConversation } = await import('./conversations')
const { getDraftLive } = await import('./editor')
const { answerQuestions } = await import('./questions')
const { MAX_TURNS } = await import('./draft-agent')
const { renderPhotoKey, renderSheet, renderSlide } = await import('./render')
const { conversionPhotoKey, framePhotos } = await import('./photos')
const { runTool } = await import('./tools')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const round = (n: number) => Math.round(n * 1e4) / 1e4

const runs: string[] = []
const terminated: string[] = []
const events: string[] = []
const bucket = new Map<string, Uint8Array>()
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
  CAROUSEL: {
    create: async ({ id }: { id: string }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id), sendEvent: async ({ type }: { type: string }) => void events.push(`${id} ${type}`) }),
  },
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length, arrayBuffer: async () => bucket.get(key)?.buffer } : null),
    head: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/** Runs the Workflow inline. A step that throws runs once more, after `beforeRetry`, as Workflows would retry it. */
function runWorkflow(carouselId: string, attempt = 1, beforeRetry = () => {}) {
  const step = {
    do: async (_name: string, ...args: unknown[]) => {
      const fn = args.at(-1) as () => Promise<unknown>
      try {
        return await fn()
      } catch {
        beforeRetry()
        return fn()
      }
    },
    waitForEvent: async () => {
      if (!fake.onWait) throw new Error('timed out')
      await fake.onWait()
    },
  }
  return new CarouselWorkflow({} as never, {} as never).run({ payload: { carouselId, attempt } } as never, step as never)
}

async function generated() {
  const result = await generateCarousel(dana, { conversionId: 'vc1' })
  if (!result.ok) throw new Error(result.error)
  return result.carousel.id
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
    { idea: 'Hook', layout: 'big statement', content: ['Three things I learned'] },
    { idea: 'The end', layout: 'quote', content: ['The end'] },
  ],
}
const hook = {
  index: 0,
  note: null,
  layers: [
    { name: 'Background', left: 0, top: 0, width: 1080, height: 1350, html: '<div style="width:100%;height:100%;background:#000"><img src="photo:ph_abc12345"></div>' },
    { name: 'Badge', left: 540, top: 700, width: 540, height: 650, html: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"></circle></svg>' },
  ],
}
const end = { index: 1, note: null, layers: [{ name: 'Headline', left: 72, top: 900, width: 936, height: 200, html: '<p>The end</p>' }] }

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
  Object.assign(fake, { script: story, requests: [], renders: [], cuts: [], failCut: false, failAt: null, onStream: null, onWait: null })
  events.length = 0
  vi.useRealTimers()
  runs.length = 0
  terminated.length = 0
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
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
      ('vc1', 'b1', 'p1', 'u1', 'ready'), ('vc2', 'b1', 'p2', 'u1', 'queued');
  `)
})

const requests = () => fake.requests as DraftRequest[]
/** The ids of the calls in the answer saved at `seq`, in order. */
const toolCallIds = (seq: number) => {
  const [answer] = JSON.parse(String(rows(`SELECT content FROM carousel_message WHERE seq = ${seq}`)[0].content)) as { toolCalls: { id: string }[] }[]
  const ids = answer.toolCalls.map((c) => c.id)
  return [ids.slice(0, 3), ids[3]] as const
}
const askedTurns = () => requests().map((r) => r.messages.filter((m) => m.role === 'assistant').length + 1)
const seqs = () => rows(`SELECT seq, role FROM carousel_message ORDER BY seq`).map((r) => `${r.seq}${String(r.role)[0]}`).join(' ')
const FULL_RUN = '0u 1a 2u 3a 4u 5a 6u 7a 8u 9a 10u 11a 12u'

/** A part as one line. */
const said = (p: ConversationPart) => (p.type === 'text' ? p.text : p.label)

describe('the CAROUSEL Workflow', () => {
  it('writes the draft as a tool loop: outline, slides drawn in layers, a render and a frame it looked at, the whole carousel, then finish', async () => {
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])

    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.carousel).toMatchObject({ status: 'draft', revision: 1, title: 'Three things I learned', model: 'claude-haiku-5-5', progress: null })
    const { doc } = result
    expect(doc.slides[0].layers).toEqual([
      expect.objectContaining({ type: 'html', name: 'Background', html: '<div style="width:100%;height:100%;background:#000"></div>' }),
      expect.objectContaining({ type: 'html', name: 'Badge', x: 0.5, y: round(700 / 1350), w: 0.5, h: round(650 / 1080) }),
    ])
    expect(rows(`SELECT revision, actor_via FROM carousel_revision`)).toEqual([{ revision: 1, actor_via: 'system' }])

    // The render loaded slide 0 from the progress through a signed URL, and its picture went to R2 under the carousel.
    const [render, sheet] = fake.renders
    expect(render.progress).toMatchObject({ aspect: '4:5', plan: { title: 'Three things I learned' }, slides: [{ id: doc.slides[0].id }, null], slideStatus: ['checking', 'queued'] })
    expect([...new URL(render.url).searchParams.keys()].sort()).toEqual(['attempt', 'slide', 'token'])
    // render_carousel loaded every written slide through a sheet URL, once each was done.
    expect(sheet.progress).toMatchObject({ slides: [{ id: doc.slides[0].id }, { id: doc.slides[1].id }], slideStatus: ['done', 'done'] })
    expect([...new URL(sheet.url).searchParams.keys()].sort()).toEqual(['attempt', 'sheet', 'token'])
    expect([...bucket.keys()].filter((k) => k.includes('/drafts/'))).toEqual([`brands/b1/carousels/${id}/drafts/1/toolu_3x0abcdef.jpg`, `brands/b1/carousels/${id}/drafts/1/toolu_5x0abcdef.jpg`])

    // The next turn saw the render and the frame as images, read back from R2.
    const shown = JSON.stringify(requests()[3].messages.slice(-2))
    expect(shown).toContain(Buffer.from([0xff, 0xd8, 1]).toString('base64'))
    expect(shown).toContain(Buffer.from([0xff, 0xd8, 7000 % 256]).toString('base64'))
    expect(fake.cuts).toEqual([[7000]])
    expect(rows(`SELECT origin, time_ms FROM carousel_photo`)).toEqual([{ origin: 'frame', time_ms: 7000 }])

    // The run is the carousel's first conversation.
    expect(seqs()).toBe(FULL_RUN)
    const conversation = await getCarouselConversation(dana, { conversationId: `draft-${id}` })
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
    // Once saved, nothing is live.
    expect(rows(`SELECT live FROM carousel_conversation`)).toEqual([{ live: null }])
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
    expect(JSON.stringify(rows(`SELECT content FROM carousel_message WHERE seq = 4`))).not.toContain('not written yet')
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
      if (turn === 3) live = rows(`SELECT live FROM carousel_conversation`)[0].live
      return turn === 1 ? { calls: [{ name: 'set_outline', input: outline }] } : { calls: [{ name: 'finish', input: { summary: 'One slide.' } }] }
    }
    const id = await generated()
    await runWorkflow(id)
    expect(fake.renders[0].live).toMatchObject({ status: { 'toolu_2x0abcdef': 'failed', 'toolu_2x1abcdef': 'done', 'toolu_2x2abcdef': 'running' } })
    // The next turn starts thinking.
    expect(JSON.parse(String(live))).toEqual({ seq: 5, thinking: true, parts: [], status: {} })
    const conversation = await getCarouselConversation(dana, { conversationId: `draft-${id}` })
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
        '0 written: 0:Background,Badge | -,-',
        '1 streaming: 0:Background,Badge 1: | -,-',
        '1 written: 0:Background,Badge 1:Headline | -,-',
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
      expect(seen.at(-1)).toBe('0 written: 0:Background,Badge | -,-')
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
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'generating', progress = '{"aspect":"4:5","slides":[{"id":"sl_slide0001","layers":[]},{"id":"sl_slide0002","layers":[]}]}'`)
    expect(await renderSlide({ carouselId: id, ...query })).toEqual({ ok: true, aspect: '4:5', width: 1080, height: 1350, slide: { id: 'sl_slide0001', layers: [] }, photos: {} })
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
    harness.current.sqlite.exec(`CREATE TRIGGER d1_down BEFORE INSERT ON carousel_message WHEN NEW.seq = 4 BEGIN SELECT RAISE(ABORT, 'D1 is down'); END`)
    const retried: string[] = []
    const retry = () => (retried.push('turn'), harness.current.sqlite.exec(`DROP TRIGGER IF EXISTS d1_down`))
    expect(await runWorkflow(id, 1, retry)).toEqual({ status: 'draft' })
    expect(retried).toHaveLength(1)
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])
    expect(seqs()).toBe(FULL_RUN)
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides.map((s) => s.layers.length)).toEqual([2, 1])
  })

  it('puts a frame of the video on a slide as a photo layer, cut once, and its render signs the photo', async () => {
    const frame = { name: 'Frame', left: 0, top: 0, width: 1080, height: 1350, html: '', photo: 'frame:7010', crop: { zoom: 2, cx: 0.5, cy: 0.3, rotation: 0 }, opacity: null }
    const missing = { ...frame, name: 'Missing', photo: 'upload:as_nothere' }
    fake.script = (turn) => (turn === 2 ? { calls: [{ name: 'write_slide', input: { index: 0, note: null, layers: [frame, missing, ...end.layers] } }] } : story(turn))
    const { id, doc } = await drafted()
    expect(fake.cuts).toEqual([[7000]])
    const [photo] = rows(`SELECT id, time_ms FROM carousel_photo`) as { id: string; time_ms: number }[]
    expect(photo.time_ms).toBe(7000)
    expect(doc.slides[0].layers).toEqual([
      expect.objectContaining({ type: 'photo', photoId: photo.id, x: 0, y: 0, w: 1, h: 1.25, crop: { zoom: 2, cx: 0.5, cy: 0.3, rotation: 0 } }),
      expect.objectContaining({ type: 'html', name: 'Headline' }),
    ])
    const said = JSON.stringify(requests()[2].messages)
    expect(said).toContain('photo layer \\"Missing\\"')
    const { attempt, slide, token } = Object.fromEntries(new URL(fake.renders[0].url).searchParams)
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'generating', progress = '${JSON.stringify({ aspect: '4:5', slides: [doc.slides[0]] })}'`)
    const shown = await renderSlide({ carouselId: id, attempt, slide, token })
    if (!shown.ok) throw new Error(shown.error)
    const url = new URL(shown.photos[photo.id], 'http://x')
    expect(url.pathname).toBe(`/api/render/${id}/photos/${photo.id}`)
    expect(await renderPhotoKey({ carouselId: id, photoId: photo.id, ...(Object.fromEntries(url.searchParams) as { token: string }) })).toMatchObject({ ok: true })
    expect(await renderPhotoKey({ carouselId: id, photoId: photo.id, attempt, slide: '1', token })).toEqual({ ok: false, error: 'not_found' })
  })

  describe('questions', () => {
    const tone = { intro: 'One thing first:', questions: [{ header: 'Tone', prompt: 'Which tone?', kind: 'single', options: ['Bold', 'Calm'] }] }
    const asking: Script = (turn) => (turn === 1 ? { say: 'Quick question.', calls: [{ name: 'ask_questions', input: tone }] } : story(turn - 1))
    const live = async (id: string) => {
      const result = await getDraftLive(dana, { conversionId: 'vc1', carouselId: id })
      if (!result.ok) throw new Error(result.error)
      return result
    }

    it('waits for the creator to answer, then writes on from the answer', async () => {
      fake.script = asking
      const id = await generated()
      fake.onWait = async () => {
        const { questions } = await live(id)
        expect(questions).toMatchObject([{ askId: null, seq: 1, intro: 'One thing first:', status: 'waiting' }])
        expect(await answerQuestions(eve, { carouselId: id, questionsId: questions[0].id, answer: { kind: 'skip' } })).toEqual({ ok: false, error: 'not_found' })
        const answer = { kind: 'answers' as const, answers: [{ picked: [1], text: '' }] }
        expect(await answerQuestions(dana, { carouselId: id, questionsId: questions[0].id, answer })).toEqual({ ok: true, status: 'answered' })
        expect(await answerQuestions(dana, { carouselId: id, questionsId: questions[0].id, answer: { kind: 'skip' } })).toEqual({ ok: true, status: 'answered' })
      }
      expect(await runWorkflow(id)).toEqual({ status: 'draft' })
      expect(events).toEqual([`${id}-1 questions-answered`, `${id}-1 questions-answered`])
      expect(JSON.stringify(requests()[1].messages)).toContain('The creator answered:\\n1. Which tone?\\n   Calm')
      expect(seqs()).toBe('0u 1a 2u 3a 4u 5a 6u 7a 8u 9a 10u 11a 12u 13a 14u')
    })

    it('goes on with its best judgment when no answer comes, and refuses questions asked with another tool', async () => {
      fake.script = (turn) =>
        turn === 1 ? { calls: [{ name: 'ask_questions', input: tone }, { name: 'list_styles', input: {} }] } : turn === 2 ? { calls: [{ name: 'ask_questions', input: tone }] } : story(turn - 2)
      const id = await generated()
      expect(await runWorkflow(id)).toEqual({ status: 'draft' })
      expect(JSON.stringify(requests()[1].messages)).toContain('call ask_questions alone')
      expect(JSON.stringify(requests()[2].messages)).toContain('No answer came. Go on with your best judgment.')
      expect((await live(id)).questions).toMatchObject([{ seq: 3, status: 'expired' }])
    })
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
    const conversation = await getCarouselConversation(dana, { conversationId: `draft-${id}` })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages.map((m) => m.seq)).toEqual([0, 1, 4, 6, 8, 10, 12])
  })

  it('fails as script_failed when the model refuses before it writes a slide', async () => {
    fake.script = () => ({ say: 'I cannot help with that.', finish: 'content_filter' })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT seq FROM carousel_message`)).toEqual([{ seq: 0 }])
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
      UPDATE video_conversion SET message = 'Turn this video into an Instagram carousel in my style, Cozy explainer.' WHERE id = 'vc1';
    `)
    bucket.set('brands/b1/styles/s1/i1', new Uint8Array([7, 8, 9]))
    fake.script = (turn) => {
      if (turn === 1) return { say: 'Finding your style.', calls: [{ name: 'list_styles', input: {} }] }
      if (turn === 2) return { calls: [{ name: 'get_style', input: { styleId: 's1' } }, { name: 'get_style', input: { styleId: 's2' } }] }
      // The creator deletes the style while the draft is written.
      if (turn === 3) bucket.delete('brands/b1/styles/s1/i1')
      return story(turn - 2)
    }
    const id = await generated()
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

    const conversation = await getCarouselConversation(dana, { conversationId: `draft-${id}` })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages.slice(0, 3).flatMap((m) => m.parts.map(said))).toEqual([
      'Turn this video into an Instagram carousel in my style, Cozy explainer.',
      'Finding your style.',
      'Looked at your styles',
      'Read your style: Cozy explainer',
      "Couldn't find that style",
    ])
  })

  it('browses the creator’s uploads with pagination, inspects images, places an upload on a slide, and blocks cross-user access', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key, thumbnail_r2_key, width, height, name, created_at) VALUES
        ('as_photo001', 'b1', 'u1', 'photo', 'upload', 'ready', 'IMG_1.png', 'image/png', 4, 'brands/b1/library/as_photo001', 'brands/b1/library/as_photo001.small.webp', 1200, 1500, 'Matcha latte', 3000),
        ('as_photo002', 'b1', 'u1', 'photo', 'upload', 'ready', 'desk.png', 'image/png', 3, 'brands/b1/library/as_photo002', null, 800, 600, null, 2000),
        ('as_photo003', 'b1', 'u1', 'photo', 'upload', 'ready', 'beans.jpg', 'image/jpeg', 3, 'brands/b1/library/as_photo003', null, 1000, 1000, 'Coffee beans', 1000),
        ('as_pending1', 'b1', 'u1', 'photo', 'upload', 'processing', 'wait.png', 'image/png', 3, 'brands/b1/library/as_pending1', null, 500, 500, null, 4000),
        ('as_evesown1', 'b2', 'u2', 'photo', 'upload', 'ready', 'secret.png', 'image/png', 3, 'brands/b2/library/as_evesown1', null, 1080, 1080, 'Eve secret', 5000);
      INSERT INTO brand_asset_analysis (asset_id, status, description, tags, colors, visible_text) VALUES
        ('as_photo001', 'ready', 'Iced matcha latte on oak table.', '["matcha","coffee"]', '["green","white"]', 'CAFÉ');
    `)
    bucket.set('brands/b1/library/as_photo001', new Uint8Array([1, 2, 3, 4]))
    bucket.set('brands/b1/library/as_photo001.small.webp', new Uint8Array([5, 6, 7]))
    bucket.set('brands/b1/library/as_photo002', new Uint8Array([8, 9, 10]))
    bucket.set('brands/b2/library/as_evesown1', new Uint8Array([99, 98, 97]))

    let page2Cursor: string | null = null
    fake.script = (turn) => {
      if (turn === 1) return { say: 'Checking your uploads.', calls: [{ name: 'list_uploads', input: { type: 'photo', cursor: '', limit: 2 } }] }
      if (turn === 2) {
        const prev = requests()[1].messages.at(-1) as { content: { content: string }[] }
        page2Cursor = (JSON.parse(prev.content[0].content.split('\n')[1]) as { nextCursor: string | null }).nextCursor
        return { calls: [{ name: 'list_uploads', input: { type: 'photo', cursor: page2Cursor ?? '', limit: 2 } }] }
      }
      if (turn === 3) {
        return {
          calls: [
            { name: 'get_upload', input: { uploadId: 'as_photo001' } },
            { name: 'get_upload', input: { uploadId: 'as_photo002' } },
            { name: 'get_upload', input: { uploadId: 'as_evesown1' } },
          ],
        }
      }
      if (turn === 4) return { calls: [{ name: 'set_outline', input: outline }] }
      if (turn === 5) {
        return {
          calls: [
            {
              name: 'write_slide',
              input: {
                index: 0,
                note: null,
                layers: [
                  { name: 'Matcha hero', left: 0, top: 0, width: 1080, height: 1350, html: '', photo: 'upload:as_photo001', crop: null, opacity: null },
                  { name: 'Eve photo attempt', left: 0, top: 0, width: 540, height: 540, html: '', photo: 'upload:as_evesown1', crop: null, opacity: null },
                ],
              },
            },
          ],
        }
      }
      return { calls: [{ name: 'finish', input: { summary: 'Used your matcha photo on slide 1.' } }] }
    }

    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })

    // Uploads are not dumped into the initial context.
    expect(JSON.stringify(requests()[0].messages[0])).not.toContain('as_photo001')

    // Page 1 lists only Dana's 2 newest ready uploads with metadata and a cursor.
    const page1 = requests()[1].messages.at(-1) as { content: { content: string }[] }
    expect(page1.content[0].content).toMatch(/^The creator's uploads, newest first:\n/)
    expect(JSON.parse(page1.content[0].content.split('\n')[1])).toEqual({
      uploads: [
        { id: 'as_photo001', name: 'Matcha latte', type: 'photo', width: 1200, height: 1500, created: '1970-01-01', description: 'Iced matcha latte on oak table.', tags: ['matcha', 'coffee'] },
        { id: 'as_photo002', name: 'desk', type: 'photo', width: 800, height: 600, created: '1970-01-01', description: null, tags: [] },
      ],
      nextCursor: '2000:as_photo002',
    })

    // Page 2 finishes the library without Eve's or processing uploads.
    const page2 = requests()[2].messages.at(-1) as { content: { content: string }[] }
    expect(JSON.parse(page2.content[0].content.split('\n')[1])).toEqual({
      uploads: [{ id: 'as_photo003', name: 'Coffee beans', type: 'photo', width: 1000, height: 1000, created: '1970-01-01', description: null, tags: [] }],
      nextCursor: null,
    })

    // get_upload returns the small WebP copy when available, falls back to original when not, and refuses Eve's upload.
    const inspected = requests()[3].messages.slice(-3)
    expect(inspected).toEqual([
      {
        role: 'tool',
        toolCallId: 'toolu_3x0abcdef',
        metadata: { uploadName: 'Matcha latte' },
        content: [
          { type: 'text', content: expect.stringContaining('"visibleText":"CAFÉ"') },
          { type: 'image', source: { type: 'data', value: Buffer.from([5, 6, 7]).toString('base64'), mimeType: 'image/webp' } },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'toolu_3x1abcdef',
        metadata: { uploadName: 'desk' },
        content: [
          { type: 'text', content: expect.stringContaining('Use "upload:as_photo002" in a photo layer') },
          { type: 'image', source: { type: 'data', value: Buffer.from([8, 9, 10]).toString('base64'), mimeType: 'image/png' } },
        ],
      },
      expect.objectContaining({ toolCallId: 'toolu_3x2abcdef', error: expect.stringContaining('There is no upload with the id as_evesown1.') }),
    ])

    // Slide 0 saved Dana's upload via the existing carousel_photo copy mechanism and dropped Eve's upload.
    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.doc.slides).toHaveLength(1)
    expect(result.doc.slides[0].layers).toEqual([
      expect.objectContaining({ type: 'photo', photoId: expect.stringMatching(/^ph_/) }),
    ])
    expect(rows(`SELECT origin, asset_id FROM carousel_photo`)).toEqual([{ origin: 'library', asset_id: 'as_photo001' }])

    // Direct answer helpers also enforce actor ownership (Eve cannot query Dana's brand).
    expect(await listUploadsAnswer(eve, 'b1', { type: null, cursor: null, limit: 20 })).toMatchObject({ ok: false })
    expect(await getUploadAnswer(eve, 'b1', 'as_photo001')).toMatchObject({ ok: false })

    // Conversation shows human-readable upload steps.
    const conversation = await getCarouselConversation(dana, { conversationId: `draft-${id}` })
    if (!conversation.ok) throw new Error(conversation.error)
    expect(conversation.messages.slice(0, 4).flatMap((m) => m.parts.map(said))).toEqual([
      'Turn this video into an Instagram carousel.',
      'Checking your uploads.',
      'Looked at your uploads',
      'Looked at your uploads',
      'Looked at your upload: Matcha latte',
      'Looked at your upload: desk',
      "Couldn't find that upload",
    ])
  })

  it('handles an empty uploads library cleanly without exposing another user’s uploads', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key, name) VALUES
        ('as_evesown1', 'b2', 'u2', 'photo', 'upload', 'ready', 'secret.png', 'image/png', 3, 'brands/b2/library/as_evesown1', 'Eve secret');
    `)
    fake.script = (turn) => {
      if (turn === 1) return { calls: [{ name: 'list_uploads', input: { type: '', cursor: '', limit: 0 } }] }
      return story(turn - 1)
    }
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    const listed = requests()[1].messages.at(-1) as { content: { content: string }[] }
    expect(listed.content[0].content).toBe('The creator has no uploads yet.')
  })

  it("starts the conversation with the creator's message, verbatim", async () => {
    const result = await generateCarousel(dana, { conversionId: 'vc1', message: 'Make it punchy, in my style Bold.' })
    if (!result.ok) throw new Error(result.error)
    expect(rows(`SELECT seq, content FROM carousel_message`)).toEqual([{ seq: 0, content: JSON.stringify([{ role: 'user', content: [{ type: 'text', content: 'Make it punchy, in my style Bold.' }] }]) }])
  })

  it('retries a failed draft under the next attempt with its conversation started over, and the old attempt is skipped', async () => {
    fake.failAt = 1
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    fake.failAt = null
    expect(await generateCarousel(dana, { carouselId: id })).toMatchObject({ ok: true, carousel: { id, status: 'generating', attempt: 2, errorCode: null } })
    expect(runs).toEqual([`${id}-1`, `${id}-2`])
    expect(await runWorkflow(id, 1)).toEqual({ status: 'skipped' })
    expect(await runWorkflow(id, 2)).toEqual({ status: 'draft' })
    expect(seqs()).toBe(FULL_RUN)
  })

  it('makes one carousel and starts one run for a retried request, and keeps a request id from reaching another conversion', async () => {
    const requestId = crypto.randomUUID()
    const [a, b] = await Promise.all([generateCarousel(dana, { conversionId: 'vc1', requestId }), generateCarousel(dana, { conversionId: 'vc1', requestId })])
    expect(a).toMatchObject({ ok: true, carousel: { id: requestId, status: 'generating' } })
    expect(b).toMatchObject({ ok: true, carousel: { id: requestId } })
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 1 }])
    expect(runs).toEqual([`${requestId}-1`])
    harness.current.sqlite.exec(`UPDATE video_conversion SET status = 'ready' WHERE id = 'vc2'`)
    expect(await generateCarousel(dana, { conversionId: 'vc2', requestId })).toEqual({ ok: false, error: 'not_found' })
  })

  it('refuses a conversion that is not prepped or not the actor’s', async () => {
    expect(await generateCarousel(dana, { conversionId: 'vc2' })).toEqual({ ok: false, error: 'not_ready' })
    expect(await generateCarousel(eve, { conversionId: 'vc1' })).toEqual({ ok: false, error: 'not_found' })
    expect(runs).toEqual([])
  })

  it('skips a carousel deleted while it was generating, and the delete stops its instance', async () => {
    const id = await generated()
    expect(await deleteCarousel(dana, { carouselId: id })).toEqual({ ok: true })
    expect(terminated).toEqual([`${id}-1`])
    expect(await runWorkflow(id)).toEqual({ status: 'skipped' })
  })
})

describe('cutFrame', () => {
  it('returns the snapped frame as a photo for a photo layer, reusing a stored frame, without touching the document', async () => {
    const { id, doc } = await drafted()
    // 7010 ms is in the frame that starts at 7000 ms, which the draft viewed.
    const frame = await cutFrame(dana, { carouselId: id, timeMs: 7010 })
    expect(frame).toEqual({ ok: true, photoId: expect.stringMatching(/^ph_/), timeMs: 7000 })
    expect(fake.cuts).toEqual([[7000]])
    expect(rows(`SELECT count(*) AS n FROM carousel_revision WHERE carousel_id = '${id}'`)).toEqual([{ n: 1 }])
    if (!frame.ok) return
    const layer = photoLayer({ ...frame, mediaAspect: 9 / 16 }, '4:5')
    expect(await applyCarouselOps(dana, { carouselId: id, batchId: crypto.randomUUID(), ops: [{ op: 'layer.add', slideId: doc.slides[0].id, layer }] })).toMatchObject({ ok: true })
  })

  it('cuts a new moment once and serves it only to the owner', async () => {
    const { id } = await drafted()
    const frame = await cutFrame(dana, { carouselId: id, timeMs: 5000 })
    if (!frame.ok) throw new Error(frame.error)
    expect(await cutFrame(dana, { carouselId: id, timeMs: 5000 })).toEqual(frame)
    expect(fake.cuts).toEqual([[7000], [5000]])
    expect(rows(`SELECT time_ms FROM carousel_photo WHERE id = '${frame.photoId}'`)).toEqual([{ time_ms: 5000 }])
    expect(await conversionPhotoKey(dana, { conversionId: 'vc1', photoId: frame.photoId })).toEqual({
      ok: true,
      key: `brands/b1/conversions/vc1/photos/${frame.photoId}.jpg`,
      contentType: 'image/jpeg',
    })
    expect(await conversionPhotoKey(eve, { conversionId: 'vc1', photoId: frame.photoId })).toEqual({ ok: false, error: 'not_found' })
  })

  it('refuses a moment outside the video, a carousel still generating and someone else’s', async () => {
    const { id } = await drafted()
    expect(await cutFrame(dana, { carouselId: id, timeMs: 10_000 })).toEqual({ ok: false, error: 'out_of_range' })
    expect(await cutFrame(dana, { carouselId: id, timeMs: -1 })).toEqual({ ok: false, error: 'out_of_range' })
    expect(await cutFrame(eve, { carouselId: id, timeMs: 0 })).toEqual({ ok: false, error: 'not_found' })
    const generating = await generated()
    expect(await cutFrame(dana, { carouselId: generating, timeMs: 0 })).toEqual({ ok: false, error: 'not_draft' })
  })

  it('reports frame_failed when the cut fails', async () => {
    const { id } = await drafted()
    fake.failCut = true
    expect(await cutFrame(dana, { carouselId: id, timeMs: 5000 })).toEqual({ ok: false, error: 'frame_failed' })
  })
})

describe('cutFrames', () => {
  it('cuts the new moments of a batch in one pass, with one result per moment in order', async () => {
    const { id } = await drafted()
    const result = await cutFrames(dana, { carouselId: id, timesMs: [5000, 7010, 10_000, 3000, 5000] })
    if (!result.ok) throw new Error(result.error)
    const [a, b, c, d, e] = result.frames
    expect([a, b, c, d]).toEqual([
      { ok: true, photoId: expect.stringMatching(/^ph_/), timeMs: 5000 },
      { ok: true, photoId: expect.stringMatching(/^ph_/), timeMs: 7000 },
      { ok: false, error: 'out_of_range' },
      { ok: true, photoId: expect.stringMatching(/^ph_/), timeMs: 3000 },
    ])
    expect(e).toEqual(a)
    // The draft already cut 7000 ms; 5000 and 3000 are cut together.
    expect(fake.cuts).toEqual([[7000], [5000, 3000]])
    expect(await cutFrames(dana, { carouselId: id, timesMs: [7010, 5000] })).toEqual({ ok: true, frames: [b, a] })
    expect(fake.cuts).toHaveLength(2)
  })

  it('fails as a whole only when no moment is cut, or the carousel is not the actor draft', async () => {
    const { id } = await drafted()
    expect(await cutFrames(dana, { carouselId: id, timesMs: [-1, 10_000] })).toEqual({
      ok: false,
      error: 'out_of_range',
      frames: [
        { ok: false, error: 'out_of_range' },
        { ok: false, error: 'out_of_range' },
      ],
    })
    expect(await cutFrames(eve, { carouselId: id, timesMs: [0] })).toEqual({ ok: false, error: 'not_found' })
    fake.failCut = true
    expect(await cutFrames(dana, { carouselId: id, timesMs: [5000] })).toMatchObject({ ok: false, error: 'frame_failed' })
  })

  it('is the cut_frame tool with timesMs, which keeps timeMs for one frame and refuses both or neither', async () => {
    const { id } = await drafted()
    expect(await runTool(dana, 'cut_frame', { carouselId: id, timesMs: [5000] })).toEqual({
      ok: true,
      frames: [{ ok: true, photoId: expect.stringMatching(/^ph_/), timeMs: 5000 }],
    })
    expect(await runTool(dana, 'cut_frame', { carouselId: id, timeMs: 5000 })).toEqual({ ok: true, photoId: expect.stringMatching(/^ph_/), timeMs: 5000 })
    for (const args of [{}, { timeMs: 5000, timesMs: [5000] }]) {
      expect(await runTool(dana, 'cut_frame', { carouselId: id, ...args })).toMatchObject({ ok: false, error: 'invalid_input' })
    }
  })
})

describe('framePhotos', () => {
  const photoKeys = () => [...bucket.keys()].filter((k) => k.includes('/photos/'))

  it('converges on one row and one file when two callers cut the same moment at once', async () => {
    const conversion = { conversionId: 'vc1', brandId: 'b1', sourceKey: 'accounts/a1/posts/p1/source/video-0.mp4' }
    const [a, b] = await Promise.all([framePhotos(conversion, [5000]), framePhotos(conversion, [5000])])
    expect(fake.cuts).toEqual([[5000], [5000]])
    expect(a.get(5000)).toBe(b.get(5000))
    expect(rows(`SELECT count(*) AS n FROM carousel_photo`)).toEqual([{ n: 1 }])
    expect(photoKeys()).toEqual([`brands/b1/conversions/vc1/photos/${a.get(5000)}.jpg`])
  })

  it('leaves no file behind when the conversion is deleted while the frame is cut', async () => {
    harness.current.sqlite.exec(`DELETE FROM video_conversion`)
    await expect(framePhotos({ conversionId: 'vc1', brandId: 'b1', sourceKey: 'accounts/a1/posts/p1/source/video-0.mp4' }, [5000])).rejects.toThrow()
    expect(photoKeys()).toEqual([])
  })
})
