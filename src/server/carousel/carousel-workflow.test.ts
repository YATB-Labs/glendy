import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationPart } from '#/lib/carousel'
import { migratedDrizzle } from '#/server/db/test-db'
import type { DraftAnswer, DraftRequest } from './ai'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

type Script = (turn: number, request: DraftRequest) => { say?: string; calls?: { name: string; input: object }[]; finish?: string }
// The model, the browser and the ffmpeg container are faked at the ai, browser and media modules' boundaries.
const fake = vi.hoisted(() => ({
  script: (() => ({})) as unknown as Script,
  requests: [] as unknown[],
  // The URL of each render, and what the progress held when it started.
  renders: [] as { url: string; progress: unknown }[],
  cuts: [] as number[][],
  failCut: false,
  failAt: null as number | null,
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is faked in media.ts')) }))
vi.mock('./ai', async (original) => {
  const ai = await original<typeof import('./ai')>()
  return {
    ...ai,
    askDraftModel: async (request: DraftRequest): Promise<DraftAnswer> => {
      fake.requests.push(request)
      const turn = request.messages.filter((m) => m.role === 'assistant').length + 1
      if (turn === fake.failAt) throw new ai.AiFailure('script_failed', 'the model answered with a 400')
      const { say, calls = [], finish = calls.length ? 'tool_calls' : 'stop' } = fake.script(turn, request)
      if (finish === 'length') return { messages: [], finishReason: 'length' }
      const toolCalls = calls.map((c, i) => ({ id: `toolu_${turn}x${i}abcdef`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input) } }))
      return { messages: [{ role: 'assistant', content: say ?? null, ...(toolCalls.length && { toolCalls }) }], finishReason: finish }
    },
  }
})
vi.mock('./browser', () => ({
  screenshotPages: async (urls: string[]) => {
    const row = harness.current.sqlite.prepare(`SELECT progress FROM carousel WHERE status = 'generating'`).get() as { progress: string }
    fake.renders.push({ url: urls[0], progress: JSON.parse(row.progress) })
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

const { captureFrame, deleteCarousel, generateCarousel, getCarousel } = await import('./carousels')
const { CarouselWorkflow, SlideWorkflow } = await import('./carousel-workflow')
const { getCarouselConversation, listCarouselConversations } = await import('./conversations')
const { MAX_TURNS, PERSON_SVG, SLIDE_SYSTEM_PROMPT } = await import('./draft-agent')
const { renderSheet, renderSlide } = await import('./render')
const { conversionPhotoKey, framePhotos } = await import('./photos')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const round = (n: number) => Math.round(n * 1e4) / 1e4

const runs: string[] = []
const terminated: string[] = []
// The SLIDE instances the lead started, and the events slide designers sent their lead.
const slides = new Map<string, unknown>()
const events: { instance: string; type: string; payload: unknown }[] = []
const bucket = new Map<string, Uint8Array>()
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
  CAROUSEL: {
    create: async ({ id }: { id: string }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
    },
    get: async (id: string) => ({
      terminate: async () => void terminated.push(id),
      sendEvent: async ({ type, payload }: { type: string; payload: unknown }) => void events.push({ instance: id, type, payload }),
    }),
  },
  SLIDE: {
    create: async ({ id, params }: { id: string; params: unknown }) => {
      if (slides.has(id)) throw new Error('instance.already_exists')
      slides.set(id, params)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length, arrayBuffer: async () => bucket.get(key)?.buffer } : null),
    head: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/**
 * Runs the Workflow inline. A step that throws runs once more, after `beforeRetry`, as Workflows would retry it. A
 * wait for a slide designer's event runs that SLIDE instance inline first, unless its slide is in `timeOut`.
 */
function runWorkflow(carouselId: string, attempt = 1, beforeRetry = () => {}, timeOut = new Set<number>()) {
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
    sleep: async () => {},
    waitForEvent: async (_name: string, { type }: { type: string }) => {
      const [, index, round] = type.match(/^slide-done-(\d+)-r(\d+)$/) ?? []
      if (timeOut.has(Number(index))) throw new Error('timed out')
      const params = slides.get(`${carouselId}-${attempt}-s${index}-r${round}`)
      await new SlideWorkflow({} as never, {} as never).run({ payload: params } as never, step as never)
      const event = events.find((e) => e.type === type)
      if (!event) throw new Error('timed out')
      return { payload: event.payload }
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
const story = (turn: number): ReturnType<Script> =>
  [
    { say: 'Bold type on black.', calls: [{ name: 'set_outline', input: outline }] },
    { calls: [{ name: 'write_slide', input: hook }] },
    { calls: [{ name: 'render_slide', input: { index: 0 } }, { name: 'view_frame', input: { ms: 7010 } }] },
    { calls: [{ name: 'write_slide', input: end }] },
    { calls: [{ name: 'render_carousel', input: {} }] },
    { calls: [{ name: 'finish', input: { summary: 'Two slides, hook first.' } }] },
  ][turn - 1] ?? {}

beforeEach(() => {
  Object.assign(fake, { script: story, requests: [], renders: [], cuts: [], failCut: false, failAt: null })
  runs.length = 0
  terminated.length = 0
  slides.clear()
  events.length = 0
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
const askedTurns = () => requests().map((r) => r.messages.filter((m) => m.role === 'assistant').length + 1)
const seqs = () => rows(`SELECT seq, role FROM carousel_message ORDER BY seq`).map((r) => `${r.seq}${String(r.role)[0]}`).join(' ')
const FULL_RUN = '0u 1a 2u 3a 4u 5a 6u 7a 8u 9a 10u 11a 12u'

/** A part as one line: a slide's row as its number, idea and trail. */
const said = (p: ConversationPart) =>
  p.type === 'text' ? p.text : p.type === 'activity' ? p.label : `${p.slideIndex === null ? 'Removed slide' : `Slide ${p.slideIndex + 1}`} · ${p.idea}: ${p.trail.join(' · ')}`

describe('the CAROUSEL Workflow', () => {
  it('writes the draft as a tool loop: outline, slides drawn in layers with no photo, a render and a frame it looked at, the whole carousel, then finish', async () => {
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])

    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.carousel).toMatchObject({ status: 'draft', revision: 1, title: 'Three things I learned', model: 'claude-haiku-5-5', progress: null })
    const { doc } = result
    expect(doc.slides.map((s) => s.photo)).toEqual([null, null])
    expect(doc.slides[0].layers).toEqual([
      expect.objectContaining({ type: 'html', name: 'Background', html: '<div style="width:100%;height:100%;background:#000"></div>' }),
      expect.objectContaining({ type: 'html', name: 'Person', role: 'person', x: 0.5, y: round(700 / 1350), w: 0.5, h: round(650 / 1080) }),
    ])
    expect(rows(`SELECT revision, actor_via FROM carousel_revision`)).toEqual([{ revision: 1, actor_via: 'system' }])

    // The render loaded slide 0 from the progress through a signed URL, and its picture went to R2 under the carousel.
    const [render, sheet] = fake.renders
    expect(render.progress).toMatchObject({ phase: 'designing', aspect: '4:5', latest: 0, plan: { title: 'Three things I learned' }, slides: [{ id: doc.slides[0].id }, null], slideStatus: ['checking', 'queued'] })
    expect([...new URL(render.url).searchParams.keys()].sort()).toEqual(['attempt', 'slide', 'token'])
    // render_carousel loaded every written slide through a sheet URL, once each was done.
    expect(sheet.progress).toMatchObject({ latest: 1, slides: [{ id: doc.slides[0].id }, { id: doc.slides[1].id }], slideStatus: ['done', 'done'] })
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
    expect(conversation.messages.flatMap((m) => m.parts.map((p) => (said(p))))).toEqual([
      'Turn this video into an Instagram carousel.',
      'Bold type on black.',
      'Wrote the outline: 2 slides',
      'Slide 1 · Hook: designed · checked',
      'Looked closer at 0:07 in your video',
      'Slide 2 · The end: designed',
      'Looked at the whole carousel',
      'Two slides, hook first.',
    ])
    // Deleting the carousel takes its renders with it.
    await deleteCarousel(dana, { carouselId: id })
    expect([...bucket.keys()].filter((k) => k.includes('/drafts/'))).toEqual([])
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
    expect(conversation.messages.slice(0, 3).flatMap((m) => m.parts.map((p) => (said(p))))).toEqual([
      'Turn this video into an Instagram carousel in my style, Cozy explainer.',
      'Finding your style.',
      'Looked at your styles',
      'Read your style: Cozy explainer',
    ])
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

describe('a parallel draft', () => {
  const lines = (n: number) => ({ name: 'Headline', role: null, left: 72, top: 900, width: 936, height: 200, html: `<p>Slide ${n}</p>` })
  const three = { ...outline, slides: [...outline.slides, { idea: 'Why', layout: 'list', content: ['Why'], needsPerson: false }] }
  /** The lead's turn `turn`, or a slide designer's on the slide its thread names. */
  const team: Script = (turn, request) => {
    const thread = request.threadId.match(/-s(\d+)-r(\d+)$/)
    if (!thread) {
      return (
        [
          { calls: [{ name: 'set_outline', input: three }] },
          { say: 'Handing out the slides.', calls: [{ name: 'design_slides', input: { indices: [2, 0, 1, 1] } }] },
          {
            calls: [
              { name: 'write_slide', input: { index: 1, note: 'tighter', layers: [lines(1), { ...lines(1), name: 'Underline' }] } },
              { name: 'design_slides', input: { indices: [2] } },
              { name: 'render_carousel', input: {} },
            ],
          },
          { calls: [{ name: 'render_carousel', input: {} }] },
          { calls: [{ name: 'finish', input: { summary: 'Three slides.' } }] },
        ][turn - 1] ?? {}
      )
    }
    const [index, round] = [Number(thread[1]), Number(thread[2])]
    if (index === 2 && round === 1) return turn === 1 ? { calls: [{ name: 'done', input: { summary: 'Nothing to show.' } }] } : {}
    return (
      [
        { calls: [{ name: 'write_slide', input: { index: index === 1 ? 2 : 1, note: null, layers: [lines(index)] } }, { name: 'write_slide', input: index === 0 ? hook : { index, note: null, layers: [lines(index)] } }] },
        { calls: [{ name: 'render_slide', input: { index } }] },
        { calls: [{ name: 'done', input: { summary: `Slide ${index} as a ${['hook', 'quote', 'list'][index]}.` } }] },
      ][turn - 1] ?? {}
    )
  }

  beforeEach(() => {
    Object.assign(env, { DRAFT_MODE: 'parallel' })
    fake.script = team
  })
  afterEach(() => {
    Object.assign(env, { DRAFT_MODE: undefined })
  })

  it('has the lead hand every slide to slide designers once the outline is set, and save their slides under its later writes', async () => {
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })

    // Each handoff started one SLIDE instance per slide and round, named after the lead's instance.
    expect([...slides.keys()]).toEqual([`${id}-1-s0-r1`, `${id}-1-s1-r1`, `${id}-1-s2-r1`, `${id}-1-s2-r2`])
    expect(slides.get(`${id}-1-s2-r2`)).toEqual({ carouselId: id, attempt: 1, aspect: '4:5', slideIndex: 2, round: 2, parentInstanceId: `${id}-1` })
    expect([...events].sort((a, b) => a.type.localeCompare(b.type))).toEqual([
      { instance: `${id}-1`, type: 'slide-done-0-r1', payload: { status: 'done', summary: 'Slide 0 as a hook.' } },
      { instance: `${id}-1`, type: 'slide-done-1-r1', payload: { status: 'done', summary: 'Slide 1 as a quote.' } },
      { instance: `${id}-1`, type: 'slide-done-2-r1', payload: { status: 'failed', summary: 'It stopped without calling done.' } },
      { instance: `${id}-1`, type: 'slide-done-2-r2', payload: { status: 'done', summary: 'Slide 2 as a list.' } },
    ])

    // A slide designer sends its own system prompt and tools, then the shared handoff (the style and the outline with
    // its look, nothing of another slide) with a breakpoint at its end, then its brief. A handoff's designers share the prefix.
    const workers = requests().filter((r) => r.threadId.startsWith('slide-') && r.messages.length === 2)
    expect(workers.map((r) => r.threadId)).toEqual([`slide-${id}-1-s0-r1`, `slide-${id}-1-s1-r1`, `slide-${id}-1-s2-r1`, `slide-${id}-1-s2-r2`])
    const [first] = workers
    expect(first.systemPrompts).toEqual([SLIDE_SYSTEM_PROMPT])
    expect(first.tools.map((t) => t.name)).toEqual(['write_slide', 'render_slide', 'view_frame', 'done'])
    const shared = JSON.stringify(first.messages[0])
    expect(shared).toContain('The creator named no style')
    expect(shared).toContain('Three things I learned')
    expect(shared).not.toMatch(/"left":|Slide 0/)
    expect(JSON.stringify(workers[1].messages[0])).toBe(shared)
    expect(JSON.stringify(workers[2].messages[0])).toBe(shared)
    expect(JSON.stringify(first.messages[1])).toContain('You are designing slide 0 (slides count from 0; it is number 1 of 3)')
    expect(JSON.stringify(first.messages).match(/cache_control/g)).toHaveLength(2)

    // A designer writes its own slide only.
    const thread = await getCarouselConversation(dana, { conversationId: `slide-${id}-1-s1-r1` })
    if (!thread.ok) throw new Error(thread.error)
    expect(JSON.stringify(rows(`SELECT content FROM carousel_message WHERE conversation_id = 'slide-${id}-1-s1-r1' AND seq = 2`))).toContain('You design slide 1 only.')
    expect(thread.messages.flatMap((m) => m.parts.map((p) => (said(p))))).toEqual(['Designed the slide', 'Checked the slide', 'Slide 1 as a quote.'])

    // The threads hang under the lead's conversation.
    const listed = await listCarouselConversations(dana, { carouselId: id })
    if (!listed.ok) throw new Error(listed.error)
    expect(listed.conversations.map((c) => [c.id, c.threads.map((t) => [t.title, t.slideIndex])])).toEqual([
      [`draft-${id}`, [['Slide 1', 0], ['Slide 2', 1], ['Slide 3', 2], ['Slide 3, round 2', 2]]],
    ])
    const lead = await getCarouselConversation(dana, { conversationId: `draft-${id}` })
    if (!lead.ok) throw new Error(lead.error)
    expect(lead.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [] : [said(p)])))).toEqual([
      'Wrote the outline: 3 slides',
      'Handed 3 slides to designers',
      'Slide 1 · Hook: designed · checked',
      'Slide 2 · The end: designed · checked · fixed: tighter',
      'Slide 3 · Why: gave up · sent back · designed · checked',
      'Handed 1 slide to designers',
      'Looked at the whole carousel',
    ])
    // A call after a handoff in the same answer waits for it; the handoff's answer says how each slide went.
    const third = JSON.stringify(rows(`SELECT content FROM carousel_message WHERE conversation_id = 'draft-${id}' AND seq = 6`))
    expect(third).toContain('Not run: wait for the answer to design_slides, then call render_carousel again.')
    expect(JSON.stringify(rows(`SELECT content FROM carousel_message WHERE conversation_id = 'draft-${id}' AND seq = 4`))).toContain('Slide 2: failed. It stopped without calling done.')

    // Slide 0 is its designer's, the fix of slide 1 the lead's, and slide 2 its second designer's.
    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.doc.slides.map((s) => s.layers.map((l) => (l.type === 'html' ? `${l.name}:${l.html}` : l.type)).join('+'))).toEqual([
      'Background:<div style="width:100%;height:100%;background:#000"></div>+Person:' + PERSON_SVG,
      'Headline:<p>Slide 1</p>+Underline:<p>Slide 1</p>',
      'Headline:<p>Slide 2</p>',
    ])
    // The whole carousel was rendered from the progress with every slide in, all done.
    expect(fake.renders.at(-1)?.progress).toMatchObject({ slideStatus: ['done', 'done', 'done'], slides: [{ id: result.doc.slides[0].id }, { id: result.doc.slides[1].id }, { id: result.doc.slides[2].id }] })
  })

  it('marks a slide failed and stops its designer when no event comes in time, and saves the rest', async () => {
    fake.script = (turn, request) =>
      request.threadId.startsWith('draft-')
        ? ([{ calls: [{ name: 'set_outline', input: outline }] }, { calls: [{ name: 'design_slides', input: { indices: [0, 1] } }] }, { calls: [{ name: 'finish', input: { summary: 'One slide.' } }] }][turn - 1] ?? {})
        : ([{ calls: [{ name: 'write_slide', input: hook }] }, { calls: [{ name: 'done', input: { summary: 'The hook.' } }] }][turn - 1] ?? {})
    const id = await generated()
    expect(await runWorkflow(id, 1, () => {}, new Set([1]))).toEqual({ status: 'draft' })
    expect(terminated).toEqual([`${id}-1-s1-r1`])
    expect(JSON.stringify(rows(`SELECT content FROM carousel_message WHERE conversation_id = 'draft-${id}' AND seq = 4`))).toContain('Slide 1: failed. Its designer ran out of time.')
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides).toHaveLength(1)
  })

  it('refuses a handoff before the outline, past the outline, or a revision of a slide not written', async () => {
    const answers: unknown[] = []
    fake.script = (turn, request) => {
      answers.push(request.messages.slice(-3))
      return (
        [
          { calls: [{ name: 'design_slides', input: { indices: [0] } }] },
          { calls: [{ name: 'set_outline', input: outline }] },
          { calls: [{ name: 'design_slides', input: { indices: [0, 2] } }, { name: 'design_slides', input: { indices: [] } }, { name: 'revise_slide', input: { index: 1, feedback: 'More.' } }] },
        ][turn - 1] ?? {}
      )
    }
    await runWorkflow(await generated())
    expect(JSON.stringify(answers[1])).toContain('Call set_outline first.')
    const refusals = JSON.stringify(answers[3])
    expect(refusals).toContain('Pick from slides 0 to 1.')
    expect(refusals).toContain('Slide 1 is not written yet.')
    expect(slides.size).toBe(0)
  })

  it('keeps the mode a run started with when DRAFT_MODE changes before a replay', async () => {
    // A step's value is saved: a replay returns it instead of running the step again.
    const saved = new Map<string, unknown>()
    const step = {
      do: async (name: string, ...args: unknown[]) => {
        if (!saved.has(name)) saved.set(name, await (args.at(-1) as () => Promise<unknown>)())
        return saved.get(name)
      },
      sleep: async () => {},
      waitForEvent: async () => {
        throw new Error('timed out')
      },
    }
    fake.script = (turn) => (turn === 1 ? { calls: [{ name: 'set_outline', input: outline }] } : {})
    fake.failAt = 2
    const id = await generated()
    const run = () => new CarouselWorkflow({} as never, {} as never).run({ payload: { carouselId: id, attempt: 1 } } as never, step as never)
    await run()
    // A deploy that changed DRAFT_MODE, then a replay that runs turn 2 again.
    Object.assign(env, { DRAFT_MODE: 'serial' })
    fake.failAt = null
    saved.delete('turn-2')
    saved.delete('save')
    await run()
    expect(requests().map((r) => r.tools.some((t) => t.name === 'design_slides'))).toEqual([true, true, true])
  })
})

describe('captureFrame', () => {
  it('puts a frame on a slide with no photo, reusing the stored frame, as one revision', async () => {
    const { id, doc } = await drafted()
    // 7010 ms is in the frame that starts at 7000 ms, which the draft viewed.
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[0].id, timeMs: 7010 })
    if (!result.ok) throw new Error(result.error)
    expect(result.doc.slides[0].photo).toEqual({ photoId: result.photoId, timeMs: 7000, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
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
    expect(result.doc.slides[1].photo?.timeMs).toBe(5000)
    expect(await conversionPhotoKey(dana, { conversionId: 'vc1', photoId: result.photoId })).toEqual({
      ok: true,
      key: `brands/b1/conversions/vc1/photos/${result.photoId}.jpg`,
      contentType: 'image/jpeg',
    })
    expect(await conversionPhotoKey(eve, { conversionId: 'vc1', photoId: result.photoId })).toEqual({ ok: false, error: 'not_found' })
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
