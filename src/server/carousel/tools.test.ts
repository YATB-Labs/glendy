import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GLENDY_ACTOR } from '#/lib/agent-actor'
import { BOARD_ID, DEFAULT_CROP, defaultTextLayer, type CarouselDoc } from '#/lib/carousel-doc'
import type { CarouselLiveEvent } from '#/lib/carousel-live'
import { addLayoutOps } from '#/lib/slide-layouts'
import { migratedDrizzle, saveDraft } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { runTool, TOOLS } = await import('./tools')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const liveEvents: CarouselLiveEvent[] = []
Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  MEDIA: { put: async () => undefined, get: async () => null },
  CAROUSEL_LIVE: { getByName: () => ({ publish: async (event: CarouselLiveEvent) => void liveEvents.push(event), closeAll: async () => undefined }) },
})

const draft: CarouselDoc = {
  v: 1,
  title: 'Salt',
  aspect: '4:5',
  slides: [{ id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Not enough salt' })] }],
}

beforeEach(async () => {
  liveEvents.length = 0
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000);
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, duration_ms, fps, source) VALUES
      ('v1', 'p1', 'video', 0, 'accounts/a1/posts/p1/source/video-0.mp4', 'video/mp4', 2048, 10000, 30, 'apify');
    INSERT INTO video_transcript (asset_id, model, has_speech, text, segments) VALUES
      ('v1', 'whisper', 1, 'Salt it.', '[{"startMs":0,"endMs":1200,"text":"Salt it.","words":[]}]');
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'vc1', 'b1', 'frame', 1000, 'k1', 1080, 1920);
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating');
  `)
  saveDraft(harness.current.sqlite, 'c1', draft)
})

const revision = () => (harness.current.sqlite.prepare("SELECT revision FROM carousel WHERE id = 'c1'").get() as { revision: number }).revision

describe('the tool registry', () => {
  it('names every board tool once, each with an object input an MCP client can list', () => {
    const names = TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toEqual([
      'get_carousel',
      'list_carousels',
      'get_style',
      'get_transcript',
      'list_uploads',
      'get_photo',
      'update_upload',
      'delete_uploads',
      'get_frame',
      'create_frame',
      'update_frame',
      'update_carousel',
      'import_frames',
      'duplicate_carousel',
      'undo_carousel',
      'redo_carousel',
      'list_carousel_photos',
      'cut_frame',
      'list_carousel_revisions',
      'upload_media',
      'list_post_targets',
      'schedule_post',
      'list_posts',
      'reschedule_post',
      'cancel_scheduled_post',
    ])
  })

  it("adds, reorders and deletes slides and retitles the carousel directly, undoes it, and refuses a change to an existing slide's content", async () => {
    const slide = { id: 'sl_slide0002', layers: [] }
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.add', after: 'sl_slide0001', slide }, { op: 'doc.setTitle', title: 'More salt' }] })).toMatchObject({ ok: true, revision: 2 })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.move', slideId: 'sl_slide0002', toIndex: 0 }] })).toMatchObject({ ok: true, revision: 3 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ title: 'More salt', slides: [{ id: 'sl_slide0002' }, { id: 'sl_slide0001' }] })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.remove', slideId: 'sl_slide0002' }] })).toMatchObject({ ok: true, revision: 4 })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_text0001' }] })).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.replace', slideId: 'sl_slide0001', slide: { id: 'sl_slide0001', layers: [] } }] })).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(await runTool(dana, 'undo_carousel', { carouselId: 'c1' })).toMatchObject({ ok: true })
    expect(await runTool(dana, 'redo_carousel', { carouselId: 'c1' })).toMatchObject({ ok: true })
    expect(revision()).toBe(6)
  })

  it("reads the carousel's status and source videoId, and that video's transcript by its id", async () => {
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ ok: true, status: 'draft', videoId: 'v1', slides: [{ id: 'sl_slide0001' }] })
    expect(await runTool(dana, 'get_transcript', { videoId: 'v1' })).toEqual({ ok: true, videoId: 'v1', language: null, hasSpeech: true, lines: [{ startMs: 0, endMs: 1200, text: 'Salt it.' }] })
    expect(await runTool(eve, 'get_transcript', { videoId: 'v1' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    harness.current.sqlite.exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating', 'Soon')`)
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c2' })).toMatchObject({ ok: true, status: 'draft', videoId: 'v1', title: 'Soon', slides: [{ layers: [] }] })
  })

  it("tells the agent whether the video is ready, and gives the editor's url", async () => {
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ videoStatus: 'ready', videoErrorCode: null, url: 'https://glendy.test/carousels/vc1/c1' })
    harness.current.sqlite.exec(`UPDATE video_conversion SET status = 'failed', error_code = 'too_long'`)
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ videoStatus: 'failed', videoErrorCode: 'too_long' })
  })

  it('makes a retried call once, and refuses bad input, an unknown or retired tool, and another creator', async () => {
    const batchId = crypto.randomUUID()
    const call = {
      carouselId: 'c1',
      batchId,
      frameId: 'sl_slide0001',
      ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { opacity: 0.5 } }],
    }
    const first = await runTool(dana, 'update_frame', call)
    expect(first).toMatchObject({ ok: true, frameId: 'sl_slide0001', revision: 2 })
    expect(await runTool(dana, 'update_frame', call)).toEqual(first)
    expect(revision()).toBe(2)

    expect(await runTool(dana, 'update_frame', { carouselId: 'c1', frameId: 'sl_slide0001' })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ expected: 'layers, ops or background' }] })
    expect(await runTool(dana, 'create_frame', { carouselId: '' })).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(await runTool(dana, 'paint', {})).toEqual({ ok: false, error: 'unknown_tool' })
    for (const retired of ['add_photo', 'replace_photo', 'update_layer', 'remove_layer', 'move_layer', 'edit_slide', 'list_versions', 'use_version']) {
      expect(await runTool(dana, retired, { carouselId: 'c1' })).toEqual({ ok: false, error: 'unknown_tool' })
    }
    expect(await runTool(eve, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(await runTool(eve, 'update_frame', { carouselId: 'c1', frameId: 'sl_slide0001', background: '#000000' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(revision()).toBe(2)
  })

  it('takes hex colors in any case or as #rgb, stores them lowercase, and names the field it refuses', async () => {
    const headline = { ...defaultTextLayer({ id: 'ly_hex00001', text: 'Hex' }), color: '#FAFAFA', background: '#0F0' }
    const created = (await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ background: '#FFFFFF', layers: [headline] }] })) as { ok: true; frameIds: string[] }
    expect(created).toMatchObject({ ok: true })
    expect(await runTool(dana, 'update_frame', { carouselId: 'c1', frameId: created.frameIds[0], background: ' #ABC ' })).toMatchObject({ ok: true })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameIds[0], background: '#aabbcc', layers: [{ id: 'ly_hex00001', color: '#fafafa', background: '#00ff00' }] }],
    })
    expect(await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ background: 'white' }] })).toEqual({
      ok: false,
      error: 'invalid_input',
      issues: [{ path: 'frames.0.background', message: 'Expected a hex color as #rrggbb or #rgb, such as #ffffff', received: '"white"', expected: expect.any(String) }],
    })
  })

  it('creates frames on the board, updates them directly, and assigns them to Final Carousel slides', async () => {
    const headline = defaultTextLayer({ id: 'ly_draft001', text: 'Board variant' })
    const created = (await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ background: '#f5efe6', layers: [headline], x: 1.5, y: 1.4 }] })) as { ok: true; frameIds: string[]; revision: number }
    expect(created).toMatchObject({ ok: true, revision: 2, hint: expect.stringContaining('one create_frame call') })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameIds[0], background: '#f5efe6', pos: { x: 1.5, y: 1.4 }, layers: [{ id: 'ly_draft001', text: 'Board variant' }] }],
    })

    const updated = await runTool(dana, 'update_frame', {
      carouselId: 'c1',
      frameId: created.frameIds[0],
      layers: [{ ...headline, text: 'Updated on board' }],
    })
    expect(updated).toMatchObject({ ok: true, frameId: created.frameIds[0], revision: 3 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameIds[0], background: '#f5efe6' }],
    })

    const recolored = await runTool(dana, 'update_frame', {
      carouselId: 'c1',
      frameId: created.frameIds[0],
      background: '#1e3a8a',
    })
    expect(recolored).toMatchObject({ ok: true, frameId: created.frameIds[0], revision: 4 })

    const promoted = await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.link', slideId: created.frameIds[0], toIndex: 0, swap: true }] })
    expect(promoted).toMatchObject({ ok: true, revision: 5 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      slides: [{ id: created.frameIds[0], number: 1, background: '#1e3a8a', layers: [{ text: 'Updated on board' }] }],
      frames: [{ id: 'sl_slide0001' }],
    })

    const addedSlot = await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slot.add' }] })
    expect(addedSlot).toMatchObject({ ok: true, revision: 6 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      slots: [created.frameIds[0], null],
    })
  })

  it('auto-resolves uploadIds in create_frame and update_frame, supports crop/zoom/resize, and moves layers across frames', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, origin, kind, status, file_name, name, r2_key, content_type, size_bytes, width, height)
      VALUES ('as_upload001', 'b1', 'u1', 'upload', 'photo', 'ready', 'coffee.jpg', 'Coffee', 'uploads/coffee.jpg', 'image/jpeg', 123, 1080, 1350);
    `)
    const prevGet = env.MEDIA.get
    Object.assign(env.MEDIA, { get: async () => ({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) })
    try {
      const created = (await runTool(dana, 'create_frame', {
        carouselId: 'c1',
        frames: [{ layers: [{ type: 'photo', id: 'ly_photo001', photoId: 'as_upload001', x: 0.1, y: 0.1, w: 0.8, h: 0.8, rotation: 0, opacity: 1, crop: DEFAULT_CROP }] }],
      })) as { ok: true; frameIds: string[]; revision: number }
      expect(created).toMatchObject({ ok: true, revision: 2 })

      const view1 = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { id: string; photoId: string; crop: { zoom: number } }[] }[] }
      const photoId = view1.frames[0].layers[0].photoId
      expect(photoId).toMatch(/^ph_/)

      // Crop, zoom, and resize the photo layer
      const cropped = await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId: created.frameIds[0],
        ops: [{ op: 'layer.update', slideId: created.frameIds[0], layerId: 'ly_photo001', patch: { w: 0.6, h: 0.6, crop: { zoom: 1.8, cx: 0.4, cy: 0.6, rotation: 5 } } }],
      })
      expect(cropped).toMatchObject({ ok: true, revision: 3 })

      // Move the photo layer from the frame onto the open board (bd_board000) in one batch
      const moved = await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId: created.frameIds[0],
        ops: [
          { op: 'layer.remove', slideId: created.frameIds[0], layerId: 'ly_photo001' },
          { op: 'layer.add', slideId: BOARD_ID, layer: { type: 'photo', id: 'ly_photo001', photoId, x: 0.2, y: 0.2, w: 0.6, h: 0.6, rotation: 0, opacity: 1, crop: { zoom: 1.8, cx: 0.4, cy: 0.6, rotation: 5 } } },
        ],
      })
      expect(moved).toMatchObject({ ok: true, revision: 4 })
      expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
        frames: [{ id: created.frameIds[0], layers: [] }],
        looseLayers: [{ id: 'ly_photo001', photoId, crop: { zoom: 1.8, cx: 0.4, cy: 0.6, rotation: 5 } }],
      })
    } finally {
      Object.assign(env.MEDIA, { get: prevGet })
    }
  })

  it('imports an upload named in html photo: refs, and still refuses an unknown upload id', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, origin, kind, status, file_name, name, r2_key, content_type, size_bytes, width, height)
      VALUES ('as_upload001', 'b1', 'u1', 'upload', 'photo', 'ready', 'coffee.jpg', 'Coffee', 'uploads/coffee.jpg', 'image/jpeg', 123, 1080, 1350);
    `)
    const prevGet = env.MEDIA.get
    Object.assign(env.MEDIA, { get: async () => ({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) })
    const html = (photoId: string) => `<div><img src="photo:${photoId}" /></div>`
    const card = (photoId: string) => ({ type: 'html' as const, id: 'ly_html0001', name: 'Card', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, html: html(photoId) })
    try {
      const created = (await runTool(dana, 'create_frame', {
        carouselId: 'c1',
        frames: [{ layers: [card('as_upload001')] }],
      })) as { ok: true; frameIds: string[] }
      expect(created).toMatchObject({ ok: true })

      const quoted = (await runTool(dana, 'create_frame', {
        carouselId: 'c1',
        frames: [{ layers: [{ ...card('as_upload001'), id: 'ly_html0006', html: "<div><img src='photo:as_upload001'></div>" }] }],
      })) as { ok: true; frameIds: string[] }
      expect(quoted).toMatchObject({ ok: true })
      const quotedView = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { html: string }[] }[] }
      expect(quotedView.frames.find((f) => f.id === quoted.frameIds[0])?.layers[0]?.html).toMatch(/src="photo:ph_[A-Za-z0-9]+"/)

      const view = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { html: string }[] }[] }
      const stored = view.frames.find((f) => f.id === created.frameIds[0])?.layers[0]?.html ?? ''
      expect(stored).toMatch(/src="photo:ph_[A-Za-z0-9]+"/)
      expect(stored).not.toContain('as_upload001')

      const blank = (await runTool(dana, 'create_frame', {
        carouselId: 'c1',
        frames: [{ layers: [{ ...card('ph_frame0001'), id: 'ly_html0002', html: '<div>card</div>' }] }],
      })) as { ok: true; frameIds: string[] }
      const patched = await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId: blank.frameIds[0],
        ops: [{ op: 'layer.update', slideId: blank.frameIds[0], layerId: 'ly_html0002', patch: { html: html('as_upload001') } }],
      })
      expect(patched).toMatchObject({ ok: true })
      const after = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { html: string }[] }[] }
      expect(after.frames.find((f) => f.id === blank.frameIds[0])?.layers[0]?.html).toMatch(/src="photo:ph_[A-Za-z0-9]+"/)

      const replaced = await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId: blank.frameIds[0],
        layers: [{ ...card('as_upload001'), id: 'ly_html0002' }],
      })
      expect(replaced).toMatchObject({ ok: true })

      const added = await runTool(dana, 'update_carousel', {
        carouselId: 'c1',
        ops: [{ op: 'slide.add', after: null, slide: { id: 'sl_htmladd01', layers: [{ ...card('as_upload001'), id: 'ly_html0003' }] } }],
      })
      expect(added).toMatchObject({ ok: true })
      const slides = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { slides: { id: string; layers: { html: string }[] }[] }
      expect(slides.slides.find((s) => s.id === 'sl_htmladd01')?.layers[0]?.html).toMatch(/src="photo:ph_[A-Za-z0-9]+"/)

      expect(await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layers: [{ ...card('as_doesnotexist1'), id: 'ly_html0004' }] }] })).toMatchObject({
        ok: false,
        error: 'not_found',
        photoId: 'as_doesnotexist1',
      })
      expect(await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layers: [{ ...card('ph_missing001'), id: 'ly_html0005' }] }] })).toMatchObject({
        ok: false,
        error: 'invalid_op',
        reason: 'photo_not_found',
      })
    } finally {
      Object.assign(env.MEDIA, { get: prevGet })
    }
  })

  it('updates text font, lineHeight, and letterSpacing through update_frame and returns them in get_carousel', async () => {
    const created = (await runTool(dana, 'create_frame', {
      carouselId: 'c1',
      frames: [{ layers: [defaultTextLayer({ id: 'ly_type0001', text: 'Serif headline', font: 'Playfair Display', lineHeight: 1.15, letterSpacing: 0.04 })] }],
    })) as { ok: true; frameIds: string[]; revision: number }
    expect(created).toMatchObject({ ok: true, revision: 2 })

    const updated = await runTool(dana, 'update_frame', {
      carouselId: 'c1',
      frameId: created.frameIds[0],
      ops: [{ op: 'layer.update', slideId: created.frameIds[0], layerId: 'ly_type0001', patch: { font: 'Bebas Neue', lineHeight: 1.6, letterSpacing: 0.1 } }],
    })
    expect(updated).toMatchObject({ ok: true, revision: 3 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameIds[0], layers: [{ id: 'ly_type0001', font: 'Bebas Neue', lineHeight: 1.6, letterSpacing: 0.1 }] }],
    })
  })

  it('duplicates a carousel at another aspect ratio via duplicate_carousel with batchId idempotency', async () => {
    const batchId = '22222222-2222-4222-8222-222222222222'
    const first = (await runTool(dana, 'duplicate_carousel', { carouselId: 'c1', aspect: '9:16', title: 'Tall copy', batchId })) as {
      ok: true
      carousel: { id: string; conversionId: string; title: string }
    }
    expect(first).toMatchObject({ ok: true, carousel: { id: batchId, conversionId: 'vc1', title: 'Tall copy' } })
    expect(await runTool(dana, 'get_carousel', { carouselId: first.carousel.id })).toMatchObject({
      ok: true,
      canvas: { width: 1080, height: 1920 },
    })
    const retry = await runTool(dana, 'duplicate_carousel', { carouselId: 'c1', aspect: '1:1', batchId })
    expect(retry).toMatchObject({ ok: true, carousel: { id: batchId, title: 'Tall copy' } })
  })

  it('reads a 16:9 canvas as 1080 x 607.5 after duplicate_carousel and after doc.setAspect', async () => {
    const canvasOf = async (id: string) => ((await runTool(dana, 'get_carousel', { carouselId: id })) as { canvas: unknown }).canvas
    const copy = (await runTool(dana, 'duplicate_carousel', { carouselId: 'c1', aspect: '16:9' })) as { carousel: { id: string } }
    expect(await canvasOf(copy.carousel.id)).toEqual({ width: 1080, height: 607.5 })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'doc.setAspect', aspect: '16:9' }] })).toMatchObject({ ok: true })
    expect(await canvasOf('c1')).toEqual({ width: 1080, height: 607.5 })
  })

  it('creates and reads styled shapes, lines, and arrows through board tools and agentView', async () => {
    const created = (await runTool(dana, 'create_frame', {
      carouselId: 'c1',
      frames: [
        {
          layers: [
            { type: 'shape', id: 'ly_card0001', shape: 'rect', x: 0.1, y: 0.2, w: 0.8, h: 0.3, rotation: 0, opacity: 1, fill: null, stroke: '#ffffff', strokeWidth: 0.01, radius: 0.04 },
            { type: 'shape', id: 'ly_arrow001', shape: 'arrow', x: 0.3, y: 0.7, w: 0.4, h: 0.06, rotation: 0, opacity: 1, fill: null, stroke: '#facc15', strokeWidth: 0.008 },
          ],
        },
      ],
    })) as { ok: true; frameIds: string[]; revision: number }
    expect(created).toMatchObject({ ok: true, revision: 2 })

    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [
        {
          id: created.frameIds[0],
          layers: [
            { id: 'ly_card0001', shape: 'rect', fill: null, stroke: '#ffffff', strokeWidth: 0.01, radius: 0.04 },
            { id: 'ly_arrow001', shape: 'arrow', fill: null, stroke: '#facc15', strokeWidth: 0.008 },
          ],
        },
      ],
    })
  })

  describe('layer ops an agent does like the editor', () => {
    const box = (id: string, x: number, y: number) => ({ id, type: 'shape' as const, shape: 'rect' as const, x, y, w: 0.2, h: 0.1, rotation: 0, opacity: 1, fill: '#ff0000' })
    const html = '<div style="background:#112233"><p>Hello</p><p>World</p></div>'
    type Frame = { id: string; layers: { id: string; left: number; top: number; texts?: string[]; colors?: string[] }[] }
    const slide = async (id = 'sl_slide0001') => ((await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { slides: Frame[] }).slides.find((s) => s.id === id)!
    const edit = (ops: unknown[], extra: object = {}) => runTool(dana, 'update_frame', { carouselId: 'c1', frameId: 'sl_slide0001', ops, ...extra })

    beforeEach(async () => {
      await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.add', after: 'sl_slide0001', slide: { id: 'sl_slide0002', layers: [] } }] })
      await edit([
        { op: 'layer.add', slideId: 'sl_slide0001', layer: box('ly_boxa0001', 0.1, 0.1) },
        { op: 'layer.add', slideId: 'sl_slide0001', layer: box('ly_boxb0001', 0.2, 0.3) },
        { op: 'layer.add', slideId: 'sl_slide0001', layer: box('ly_boxc0001', 0.7, 0.5) },
        { op: 'layer.add', slideId: 'sl_slide0001', layer: { id: 'ly_html0001', type: 'html', name: 'Card', x: 0.1, y: 0.7, w: 0.5, h: 0.2, rotation: 0, opacity: 1, html } },
      ])
    })

    it('copies in place, pastes onto another slide, and cuts, returning the new layer ids', async () => {
      const dup = (await edit([{ op: 'layer.copy', slideId: 'sl_slide0001', layerId: 'ly_boxa0001' }])) as { ok: true; layerIds: string[] }
      expect(dup.layerIds).toHaveLength(1)
      expect((await slide()).layers.find((l) => l.id === dup.layerIds[0])).toMatchObject({ left: 140 })
      const pasted = (await edit([{ op: 'layer.copy', slideId: 'sl_slide0001', layerId: 'ly_boxa0001', toSlideId: 'sl_slide0002' }])) as { layerIds: string[] }
      expect((await slide('sl_slide0002')).layers).toMatchObject([{ id: pasted.layerIds[0], left: 108, top: 135 }])
      const cut = (await edit([{ op: 'layer.copy', slideId: 'sl_slide0001', layerId: 'ly_boxb0001', toSlideId: 'sl_slide0002', cut: true }])) as { layerIds: string[] }
      expect((await slide()).layers.some((l) => l.id === 'ly_boxb0001')).toBe(false)
      expect((await slide('sl_slide0002')).layers.map((l) => l.id)).toContain(cut.layerIds[0])
    })

    it('repeats a layer onto the other slides', async () => {
      const done = (await edit([{ op: 'layer.repeat', slideId: 'sl_slide0001', layerId: 'ly_boxa0001' }])) as { layerIds: string[] }
      expect(done.layerIds).toHaveLength(1)
      expect((await slide('sl_slide0002')).layers).toMatchObject([{ id: done.layerIds[0], left: 108, top: 135 }])
    })

    it('aligns and distributes in one batch against the doc the earlier ops left, as one revision', async () => {
      const before = revision()
      const done = await edit([
        { op: 'layers.align', slideId: 'sl_slide0001', layerIds: ['ly_boxa0001', 'ly_boxb0001', 'ly_boxc0001'], align: 'left' },
        { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_boxc0001', patch: { x: 0.7 } },
        { op: 'layers.distribute', slideId: 'sl_slide0001', layerIds: ['ly_boxa0001', 'ly_boxb0001', 'ly_boxc0001'], axis: 'x' },
      ])
      expect(done).toMatchObject({ ok: true, revision: before + 1 })
      expect((await slide()).layers.map((l) => [l.id, l.left])).toEqual(expect.arrayContaining([['ly_boxa0001', 108], ['ly_boxb0001', 432], ['ly_boxc0001', 756]]))
      expect(await edit([{ op: 'layers.distribute', slideId: 'sl_slide0001', layerIds: ['ly_boxa0001', 'ly_boxb0001'], axis: 'x' }])).toMatchObject({ ok: false, error: 'invalid_input' })
    })

    it('reads an html layer whole, so an agent can rebuild it on another frame', async () => {
      const read = (await slide()).layers.find((l) => l.id === 'ly_html0001') as unknown as { html: string }
      expect(read.html).toContain('World')
      expect(await edit([{ op: 'layer.add', slideId: 'sl_slide0002', layer: { id: 'ly_html0002', type: 'html', name: 'Card', x: 0.1, y: 0.7, w: 0.5, h: 0.2, rotation: 0, opacity: 1, html: read.html } }])).toMatchObject({ ok: true })
      expect((await slide('sl_slide0002')).layers.find((l) => l.id === 'ly_html0002')).toMatchObject({ html: read.html })
    })

    it('reads html words and colors and edits them through sanitized layer updates', async () => {
      expect((await slide()).layers.find((l) => l.id === 'ly_html0001')).toMatchObject({ texts: ['Hello', 'World'], colors: ['#112233'] })
      expect(await edit([
        { op: 'html.setText', slideId: 'sl_slide0001', layerId: 'ly_html0001', index: 1, text: 'Salt <b>x</b>' },
        { op: 'html.setColor', slideId: 'sl_slide0001', layerId: 'ly_html0001', from: '#112233', to: '#abcdef' },
      ])).toMatchObject({ ok: true })
      expect((await slide()).layers.find((l) => l.id === 'ly_html0001')).toMatchObject({ texts: ['Hello', 'Salt <b>x</b>'], colors: ['#abcdef'] })
      expect(await edit([{ op: 'html.setText', slideId: 'sl_slide0001', layerId: 'ly_html0001', index: 9, text: 'x' }])).toEqual({ ok: false, error: 'bad_html_slot', index: 0 })
      expect(await edit([{ op: 'html.setColor', slideId: 'sl_slide0001', layerId: 'ly_html0001', from: '#010101', to: '#abcdef' }])).toEqual({ ok: false, error: 'bad_html_color', index: 0 })
      expect(await edit([{ op: 'html.setText', slideId: 'sl_slide0001', layerId: 'ly_boxa0001', index: 0, text: 'x' }])).toEqual({ ok: false, error: 'not_html_layer', index: 0 })
      expect(await edit([{ op: 'layer.repeat', slideId: 'sl_slide0001', layerId: 'ly_nope0001' }])).toEqual({ ok: false, error: 'layer_not_found', index: 0 })
    })

    it('answers a retried batch from its landed revision, and lists the ops', async () => {
      const call = [{ op: 'layer.copy', slideId: 'sl_slide0001', layerId: 'ly_boxa0001', cut: true }]
      const batchId = crypto.randomUUID()
      const first = await edit(call, { batchId })
      expect(first).toMatchObject({ ok: true, layerIds: [expect.any(String)] })
      expect(await edit(call, { batchId })).toEqual(first)
      const { listMcpTools } = await import('#/server/mcp/tools')
      const names = ['layer.copy', 'layer.repeat', 'layers.align', 'layers.distribute', 'html.setText', 'html.setColor']
      const schema = JSON.stringify(listMcpTools().find((t) => t.name === 'update_frame')!.inputSchema)
      for (const name of names) expect(schema).toContain(name)
    })
  })

  it('duplicates a Final Carousel slide right after it and a board frame below it, with new ids', async () => {
    const [dupId] = ((await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'frame.duplicate', frameId: 'sl_slide0001' }] })) as { frameIds: string[] }).frameIds
    const dup = { frameId: dupId }
    expect(revision()).toBe(2)
    const view = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { slots: string[]; slides: { id: string; pos: { x: number; y: number }; layers: { id: string; text: string }[] }[] }
    expect(view.slots).toEqual(['sl_slide0001', dup.frameId])
    const copy = view.slides.find((s) => s.id === dup.frameId)
    expect(copy?.layers[0]).toMatchObject({ text: 'Not enough salt' })
    expect(copy?.layers[0]?.id).not.toBe('ly_text0001')

    const board = (await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layers: [defaultTextLayer({ id: 'ly_board001', text: 'Idea' })], x: 0, y: 1.28 }] })) as { frameIds: string[] }
    const boardCopy = { frameId: ((await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'frame.duplicate', frameId: board.frameIds[0] }] })) as { frameIds: string[] }).frameIds[0] }
    const after = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; pos: { x: number; y: number } }[] }
    expect(after.frames.find((f) => f.id === boardCopy.frameId)?.pos).toEqual({ x: 0, y: 2.56 })

    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'frame.duplicate', frameId: 'sl_nope0000' }] })).toEqual({ ok: false, error: 'slide_not_found', index: 0 })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'frame.duplicate' }] })).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(await runTool(eve, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'frame.duplicate', frameId: 'sl_slide0001' }] })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
  })

  it('builds frames and slides from a layout like the editor does, and a retried batch lands once', async () => {
    const expected = addLayoutOps(draft, 'board', 'hook').slide
    const batchId = crypto.randomUUID()
    const made = (await runTool(dana, 'create_frame', { carouselId: 'c1', batchId, frames: [{ layout: 'hook' }] })) as { ok: true; frameIds: string[]; revision: number }
    expect(await runTool(dana, 'create_frame', { carouselId: 'c1', batchId, frames: [{ layout: 'hook' }] })).toEqual(made)
    expect(made).toHaveProperty('hint')
    expect(revision()).toBe(2)
    const view = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { text: string; y: number }[] }[] }
    expect(view.frames[0]?.layers.map((l) => l.text)).toEqual(expected.layers.map((l) => (l as { text: string }).text))

    const onTop = (await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layout: 'quote', background: '#112233', layers: [defaultTextLayer({ id: 'ly_extra001', text: 'Extra' })], x: 4, y: 4 }] })) as { frameIds: string[] }
    const frame = ((await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; background: string; pos: unknown; layers: { id: string }[] }[] }).frames.find((f) => f.id === onTop.frameIds[0])
    expect(frame).toMatchObject({ background: '#112233', pos: { x: 4, y: 4 } })
    expect(frame?.layers.at(-1)?.id).toBe('ly_extra001')
    expect(frame?.layers.length).toBeGreaterThan(1)

    const slideBatch = crypto.randomUUID()
    const addCta = () => runTool(dana, 'update_carousel', { carouselId: 'c1', batchId: slideBatch, ops: [{ op: 'slide.addLayout', layout: 'cta' }] })
    const added = (await addCta()) as { ok: true; frameIds: string[]; revision: number }
    expect(await addCta()).toEqual(added)
    const slide = { frameId: added.frameIds[0] }
    const final = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { slots: string[]; slides: { id: string; layers: unknown[] }[] }
    expect(final.slots).toEqual(['sl_slide0001', slide.frameId])
    expect(final.slides.find((s) => s.id === slide.frameId)?.layers.length).toBe(addLayoutOps(draft, 'final', 'cta').slide.layers.length)
    expect(await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layout: 'nope' }] })).toMatchObject({ ok: false, error: 'invalid_input' })
  })

  it('creates several frames in one revision, each in its own free board spot, and a retried batch lands once', async () => {
    const batchId = crypto.randomUUID()
    const frames = [{ layout: 'hook' }, { layers: [defaultTextLayer({ id: 'ly_batch001', text: 'Second' })] }, { background: '#112233', x: 5, y: 5 }]
    const made = (await runTool(dana, 'create_frame', { carouselId: 'c1', batchId, frames })) as { ok: true; frameIds: string[]; revision: number }
    expect(made).toMatchObject({ ok: true, revision: 2 })
    expect(made.frameIds).toHaveLength(3)
    expect(made).not.toHaveProperty('hint')
    expect(await runTool(dana, 'create_frame', { carouselId: 'c1', batchId, frames })).toEqual(made)
    expect(revision()).toBe(2)

    const view = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; background: string; pos: { x: number; y: number }; layers: { id: string }[] }[] }
    const [hook, second, third] = made.frameIds.map((id) => view.frames.find((f) => f.id === id))
    expect(hook?.layers.length).toBeGreaterThan(0)
    expect(second?.layers.map((l) => l.id)).toEqual(['ly_batch001'])
    expect(third).toMatchObject({ background: '#112233', pos: { x: 5, y: 5 } })
    expect(hook?.pos).not.toEqual(second?.pos)

    // One bad frame writes none of them.
    expect(await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{}, { layers: [{ type: 'photo', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, photoId: 'as_missing01', crop: DEFAULT_CROP }] }] })).toMatchObject({ ok: false })
    expect(revision()).toBe(2)
    expect(await runTool(eve, 'create_frame', { carouselId: 'c1', frames: [{}] })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
  })

  it('recomputes auto-placement on conflict retry so parallel create_frame calls do not overlap', async () => {
    const { db } = harness.current
    const origBatch = db.batch.bind(db)
    db.batch = async (queries) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return origBatch(queries)
    }
    const [r1, r2] = (await Promise.all([
      runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layout: 'hook' }] }),
      runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layout: 'quote' }] }),
    ])) as [{ ok: true; frameIds: string[]; revision: number }, { ok: true; frameIds: string[]; revision: number }]
    expect(r1.ok && r2.ok).toBe(true)
    expect(new Set([r1.revision, r2.revision])).toEqual(new Set([2, 3]))
    const view = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; pos: { x: number; y: number } }[] }
    const p1 = view.frames.find((f) => f.id === r1.frameIds[0])?.pos
    const p2 = view.frames.find((f) => f.id === r2.frameIds[0])?.pos
    expect(p1).toBeDefined()
    expect(p2).toBeDefined()
    expect(p1).not.toEqual(p2)
  })

  it('attaches MCP clientInfo and built-in Glendy actor identity plus touched frameIds to live doc events', async () => {
    liveEvents.length = 0
    const claudeActor = {
      userId: 'u1',
      via: 'mcp' as const,
      runId: 'grant_1',
      client: { name: 'claude-ai', version: '1.0.0', model: 'claude-sonnet-4' },
    }
    const mcpMade = (await runTool(claudeActor, 'create_frame', { carouselId: 'c1', frames: [{ layout: 'hook' }] })) as { ok: true; frameIds: string[]; revision: number }
    expect(liveEvents.at(-1)).toMatchObject({
      type: 'doc',
      revision: mcpMade.revision,
      actor: { kind: 'mcp', clientName: 'claude-ai', clientVersion: '1.0.0', model: 'claude-sonnet-4' },
      frameIds: mcpMade.frameIds,
    })

    const glendyMade = (await runTool({ userId: 'u1', liveActor: GLENDY_ACTOR }, 'create_frame', { carouselId: 'c1', frames: [{ layout: 'cta' }] })) as { ok: true; frameIds: string[]; revision: number }
    expect(liveEvents.at(-1)).toMatchObject({
      type: 'doc',
      revision: glendyMade.revision,
      actor: GLENDY_ACTOR,
      frameIds: glendyMade.frameIds,
    })
  })

  it('takes an op named in type, defaults a missing layer opacity to 1, and still refuses an unknown or conflicting op', async () => {
    const html = { type: 'html' as const, name: 'Card', html: '<div>Hi</div>', x: 0, y: 0, w: 1, h: 0.2 }
    const created = (await runTool(dana, 'create_frame', { carouselId: 'c1', frames: [{ layers: [html] }] })) as { ok: true; frameIds: string[] }
    expect(created).toMatchObject({ ok: true })
    const frameId = created.frameIds[0]
    const view = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { opacity: number }[] }[] }
    expect(view.frames.find((f) => f.id === frameId)?.layers[0]?.opacity).toBe(1)

    expect(
      await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId,
        ops: [{ type: 'layer.add', slideId: frameId, layer: { ...html, name: 'More', y: 0.3 } }],
      }),
    ).toMatchObject({ ok: true })
    expect(
      await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId,
        layers: [{ ...html, name: 'Replaced' }, { type: 'shape', shape: 'rect', fill: '#ffffff', w: 1, h: 0.01, x: 0, y: 0.5 }],
      }),
    ).toMatchObject({ ok: true })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ type: 'slide.link', slideId: frameId, toIndex: 0, swap: false }] })).toMatchObject({ ok: true })

    const after = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { slides: { id: string; layers: { opacity: number; name?: string }[] }[] }
    expect(after.slides[0]?.id).toBe(frameId)
    expect(after.slides[0]?.layers.map((l) => l.opacity)).toEqual([1, 1])

    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ type: 'not.an.op', slideId: frameId }] })).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'slide.link', type: 'slide.move', slideId: frameId, toIndex: 0, swap: true }] })).toMatchObject({
      ok: false,
      error: 'invalid_input',
    })
  })
})
