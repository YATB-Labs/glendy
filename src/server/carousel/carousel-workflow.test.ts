import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { DesignLayer, DraftInput, Plan, SlideTask } from './ai'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
// The model and the ffmpeg container are faked at the ai and media modules' boundaries.
const fake = vi.hoisted(() => ({
  plan: undefined as unknown as Plan,
  drafts: [] as DraftInput[],
  failDraft: false,
  // A slide's layers by index, or a schema failure where it is missing.
  layers: [] as (DesignLayer[] | undefined)[],
  tasks: [] as SlideTask[],
  // What the progress showed when each slide's design started.
  seen: [] as unknown[],
  cuts: [] as number[][],
  failCut: false,
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is faked in media.ts')) }))
vi.mock('./ai', async (original) => {
  const ai = await original<typeof import('./ai')>()
  return {
    ...ai,
    planDraft: async (input: DraftInput) => {
      fake.drafts.push(input)
      if (fake.failDraft) throw new ai.AiFailure('script_failed', 'the model answered 21 slides')
      return fake.plan
    },
    designSlide: async (_input: DraftInput, task: SlideTask) => {
      fake.tasks.push(task)
      fake.seen.push(JSON.parse(String((harness.current.sqlite.prepare(`SELECT progress FROM carousel WHERE status = 'generating'`).get() as { progress: string }).progress)))
      const layers = fake.layers[task.index]
      if (!layers) throw new ai.AiFailure('script_failed', 'layers[0].html: expected string')
      return layers
    },
  }
})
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
const { CarouselWorkflow } = await import('./carousel-workflow')
const { conversionPhotoKey, framePhotos } = await import('./photos')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const runs: string[] = []
const terminated: string[] = []
const bucket = new Map<string, Uint8Array>()
Object.assign(env, {
  CAROUSEL: {
    create: async ({ id }: { id: string }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { arrayBuffer: async () => bucket.get(key)?.buffer } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/** Runs the Workflow inline: each step once, retries not simulated. */
function runWorkflow(carouselId: string, attempt = 1) {
  const step = { do: async (_name: string, ...args: unknown[]) => (args.at(-1) as () => Promise<unknown>)() }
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

const round = (n: number) => Math.round(n * 1e4) / 1e4
const photoKeys = () => [...bucket.keys()].filter((k) => k.includes('/photos/'))

beforeEach(() => {
  // At 30 fps, 1250 ms and 1240 ms are both in the frame that starts at 1233.3 ms; 99 s is past the 10 s video.
  fake.plan = {
    title: 'Three things I learned',
    look: { displayFont: 'Anton', bodyFont: 'Inter', colors: ['#000000', '#ffffff'], notes: 'Bold.' },
    slides: [
      { beat: 'Hook', timeMs: 1250, needsPerson: true },
      { beat: 'Same moment', timeMs: 1240, needsPerson: false },
      { beat: 'The end', timeMs: 99_000, needsPerson: false },
    ],
  }
  // Slide 1 covers the photo and shows another moment as a card, from a box partly off the slide; slide 2's answer
  // breaks the schema; slide 3 is one headline.
  fake.layers = [
    [
      { name: 'Background', left: 0, top: 0, width: 1080, height: 1350, html: '<div style="width:100%;height:100%;background:#000" onclick="x()"></div>' },
      { name: 'Card', left: -100, top: 1300, width: 540, height: 400, html: '<img src="frame:7010" /><img src="https://evil.co/x.png" />' },
    ],
    undefined,
    [{ name: 'Headline', left: 72, top: 900, width: 936, height: 200, html: '<p>The end</p>' }],
  ]
  Object.assign(fake, { drafts: [], failDraft: false, tasks: [], seen: [], cuts: [], failCut: false })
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

describe('generateCarousel and the CAROUSEL Workflow', () => {
  it("drafts a new carousel in the conversion's style unless the request says null", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES ('s1', 'b1', 'u1', 'Cozy explainer', 'Short sentences.');
      INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
        VALUES ('i1', 's1', 0, 'brands/b1/styles/s1/i1', 'a.png', 'image/png', 3, 1080, 1350);
      UPDATE video_conversion SET style_id = 's1' WHERE id = 'vc1';
    `)
    bucket.set('brands/b1/styles/s1/i1', new Uint8Array([7, 8, 9]))
    expect(await runWorkflow(await generated())).toEqual({ status: 'draft' })
    const none = await generateCarousel(dana, { conversionId: 'vc1', styleId: null })
    if (!none.ok) throw new Error(none.error)
    expect(await runWorkflow(none.carousel.id)).toEqual({ status: 'draft' })
    expect(fake.drafts.map((d) => d.style)).toEqual([
      { title: 'Cozy explainer', instructions: 'Short sentences.', images: [{ bytes: new Uint8Array([7, 8, 9]), mimeType: 'image/png' }] },
      null,
    ])
  })

  it('plans, cuts the base photos, designs each slide in order with live progress, and writes revision 1', async () => {
    const id = await generated()
    expect(rows(`SELECT status, attempt, revision FROM carousel`)).toEqual([{ status: 'generating', attempt: 1, revision: 0 }])
    expect(runs).toEqual([`${id}-1`])

    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(fake.drafts).toEqual([
      {
        segments: [{ startMs: 0, endMs: 1200, text: 'Hi, I am Dana.', words: [] }],
        sheets: [{ jpeg: new Uint8Array([1, 2, 3]), startMs: 0, intervalMs: 1000, columns: 4, rows: 4 }],
        durationMs: 10_000,
        style: null,
      },
    ])
    // The base photos in one cut, then slide 1's card. 7010 ms is in the frame that starts at 7000 ms.
    expect(fake.cuts).toEqual([[1234, 9967], [7000]])
    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.carousel).toMatchObject({ status: 'draft', revision: 1, title: 'Three things I learned', model: 'claude-haiku-5-5', progress: null })
    const { doc } = result
    expect(doc).toMatchObject({ v: 1, title: 'Three things I learned', aspect: '4:5' })
    expect(doc.slides.map((s) => s.photo?.timeMs)).toEqual([1234, 1234, 9967])
    expect(doc.slides[0].photo!.photoId).toBe(doc.slides[1].photo!.photoId)
    expect(doc.slides[0].photo!.crop).toEqual({ zoom: 1, cx: 0.5, cy: 0.5 })
    const card = rows(`SELECT id FROM carousel_photo WHERE time_ms = 7000`)[0] as { id: string }
    expect(doc.slides[0].layers).toEqual([
      { id: expect.any(String), type: 'html', name: 'Background', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, html: '<div style="width:100%;height:100%;background:#000"></div>' },
      // Kept inside the slide at its size: 540 × 400 px at the bottom-left corner of a 1080 × 1350 slide.
      { id: expect.any(String), type: 'html', name: 'Card', x: 0, y: round(950 / 1350), w: 0.5, h: round(400 / 1080), rotation: 0, opacity: 1, html: `<img src="photo:${card.id}" />` },
    ])
    expect(doc.slides[1].layers).toEqual([expect.objectContaining({ type: 'text', text: 'Same moment' })])
    expect(doc.slides[2].layers).toEqual([expect.objectContaining({ type: 'html', name: 'Headline', x: round(72 / 1080), y: round(900 / 1350) })])

    expect(fake.tasks.map((t) => [t.index, t.aspect, t.previous?.map((l) => l.name)])).toEqual([
      [0, '4:5', undefined],
      [1, '4:5', ['Background', 'Card']],
      // Slide 2 fell back to plain, so slide 3 matches slide 1.
      [2, '4:5', ['Background', 'Card']],
    ])
    const beats = [
      { text: 'Hook', timeMs: 1234, needsPerson: true },
      { text: 'Same moment', timeMs: 1234, needsPerson: false },
      { text: 'The end', timeMs: 9967, needsPerson: false },
    ]
    const facts = { durationMs: 10_000, words: 4, styleTitle: null, references: 0 }
    expect(fake.seen).toEqual([
      { phase: 'building', facts, plan: { title: 'Three things I learned', beats }, slides: [] },
      { phase: 'building', facts, plan: { title: 'Three things I learned', beats }, slides: [doc.slides[0]] },
      { phase: 'building', facts, plan: { title: 'Three things I learned', beats }, slides: [doc.slides[0], doc.slides[1]] },
    ])
    expect(rows(`SELECT origin, time_ms, brand_id FROM carousel_photo ORDER BY time_ms`)).toEqual([
      { origin: 'frame', time_ms: 1234, brand_id: 'b1' },
      { origin: 'frame', time_ms: 7000, brand_id: 'b1' },
      { origin: 'frame', time_ms: 9967, brand_id: 'b1' },
    ])
    expect(rows(`SELECT revision, actor_via FROM carousel_revision`)).toEqual([{ revision: 1, actor_via: 'system' }])
  })

  it('reuses the stored frames for another version instead of cutting them again', async () => {
    const first = await drafted()
    const second = await drafted()
    // The first draft cut the base photos and a card; the second cuts nothing.
    expect(fake.cuts).toHaveLength(2)
    expect(second.doc.slides.map((s) => s.photo?.photoId)).toEqual(first.doc.slides.map((s) => s.photo?.photoId))
    expect(rows(`SELECT count(*) AS n FROM carousel_photo`)).toEqual([{ n: 3 }])
  })

  it('ends script_failed when the model answer fails, without cutting a frame', async () => {
    fake.failDraft = true
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(fake.cuts).toEqual([])
    expect(rows(`SELECT status, error_code, error_detail, revision FROM carousel`)).toEqual([
      { status: 'failed', error_code: 'script_failed', error_detail: 'the model answered 21 slides', revision: 0 },
    ])
  })

  it('ends frames_failed when the frames will not cut', async () => {
    fake.failCut = true
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'frames_failed' })
    expect(rows(`SELECT status, error_code FROM carousel`)).toEqual([{ status: 'failed', error_code: 'frames_failed' }])
    expect(photoKeys()).toEqual([])
  })

  it('retries a failed draft under the next attempt, and the old attempt is skipped', async () => {
    fake.failCut = true
    const id = await generated()
    await runWorkflow(id)
    fake.failCut = false
    expect(await generateCarousel(dana, { carouselId: id })).toMatchObject({ ok: true, carousel: { id, status: 'generating', attempt: 2, errorCode: null } })
    expect(await generateCarousel(dana, { carouselId: id })).toMatchObject({ ok: true, carousel: { attempt: 2 } })
    expect(runs).toEqual([`${id}-1`, `${id}-2`])
    expect(await runWorkflow(id, 1)).toEqual({ status: 'skipped' })
    expect(await runWorkflow(id, 2)).toEqual({ status: 'draft' })
    expect(rows(`SELECT status, attempt, error_code FROM carousel`)).toEqual([{ status: 'draft', attempt: 2, error_code: null }])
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

describe('captureFrame', () => {
  it('reuses the stored frame for a moment and applies it as one revision', async () => {
    const { id, doc } = await drafted()
    // 9980 ms is in the frame that starts at 9966.7 ms, which the draft already cut.
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[0].id, timeMs: 9980 })
    expect(result).toMatchObject({ ok: true, photoId: doc.slides[2].photo!.photoId, revision: 2 })
    if (!result.ok) throw new Error(result.error)
    expect(result.doc.slides[0].photo).toEqual({ photoId: doc.slides[2].photo!.photoId, timeMs: 9967, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
    expect(fake.cuts).toHaveLength(2)
    expect(rows(`SELECT revision, actor_via, json_array_length(ops) AS ops FROM carousel_revision ORDER BY revision`)).toEqual([
      { revision: 1, actor_via: 'system', ops: 0 },
      { revision: 2, actor_via: 'web', ops: 1 },
    ])
  })

  it('cuts a new moment once and serves it only to the owner', async () => {
    const { id, doc } = await drafted()
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[1].id, timeMs: 5000 })
    if (!result.ok) throw new Error(result.error)
    expect(fake.cuts).toEqual([[1234, 9967], [7000], [5000]])
    expect(result.doc.slides[1].photo!.timeMs).toBe(5000)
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
