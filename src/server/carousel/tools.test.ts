import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ID, DEFAULT_CROP, defaultTextLayer, type CarouselDoc } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { writeDraft } = await import('./carousels')
const { runTool, TOOLS } = await import('./tools')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
Object.assign(env, { MEDIA: { put: async () => undefined, get: async () => null } })

const draft: CarouselDoc = {
  v: 1,
  title: 'Salt',
  aspect: '4:5',
  slides: [{ id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Not enough salt' })] }],
}

beforeEach(async () => {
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
  await writeDraft('c1', 1, { doc: draft, model: 'claude-haiku-5-5' })
})

const fromPhoto = 'photo:ph_frame0001'

const revision = () => (harness.current.sqlite.prepare("SELECT revision FROM carousel WHERE id = 'c1'").get() as { revision: number }).revision
const takeId = (result: unknown) => (result as { takeId: string }).takeId

describe('the tool registry', () => {
  it('names every tool once, each with an object input an MCP client can list', () => {
    const names = TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toEqual(
      expect.arrayContaining(['get_carousel', 'add_photo', 'replace_photo', 'update_layer', 'remove_layer', 'move_layer', 'edit_slide', 'edit_carousel', 'remove_captions', 'list_versions', 'use_version', 'undo_carousel', 'redo_carousel']),
    )
  })

  it("adds, reorders and deletes slides and retitles the carousel directly, undoes it, and refuses a change to an existing slide's content", async () => {
    const slide = { id: 'sl_slide0002', layers: [] }
    expect(await runTool(dana, 'edit_carousel', { carouselId: 'c1', ops: [{ op: 'slide.add', after: 'sl_slide0001', slide }, { op: 'doc.setTitle', title: 'More salt' }] })).toMatchObject({ ok: true, revision: 2 })
    expect(await runTool(dana, 'edit_carousel', { carouselId: 'c1', ops: [{ op: 'slide.move', slideId: 'sl_slide0002', toIndex: 0 }] })).toMatchObject({ ok: true, revision: 3 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ title: 'More salt', slides: [{ id: 'sl_slide0002' }, { id: 'sl_slide0001' }] })
    expect(await runTool(dana, 'edit_carousel', { carouselId: 'c1', ops: [{ op: 'slide.remove', slideId: 'sl_slide0002' }] })).toMatchObject({ ok: true, revision: 4 })
    expect(await runTool(dana, 'edit_carousel', { carouselId: 'c1', ops: [{ op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_text0001' }] })).toEqual({ ok: false, error: 'slide_edit_needs_version' })
    expect(await runTool(dana, 'edit_carousel', { carouselId: 'c1', ops: [{ op: 'slide.replace', slideId: 'sl_slide0001', slide: { id: 'sl_slide0001', layers: [] } }] })).toEqual({ ok: false, error: 'slide_edit_needs_version' })
    expect(await runTool(dana, 'undo_carousel', { carouselId: 'c1' })).toMatchObject({ ok: true })
    expect(await runTool(dana, 'redo_carousel', { carouselId: 'c1' })).toMatchObject({ ok: true })
    expect(revision()).toBe(6)
  })

  it('saves each edit as a new version, stacks one on another, and changes the carousel only when a version is used', async () => {
    const added = await runTool(dana, 'add_photo', { carouselId: 'c1', slideId: 'sl_slide0001', source: fromPhoto, box: null, crop: null, opacity: null, index: 0 })
    expect(added).toMatchObject({ ok: true, takeId: expect.stringMatching(/^tk_/), layerId: expect.stringMatching(/^ly_/) })
    const { layerId } = added as { layerId: string }
    const faded = await runTool(dana, 'update_layer', {
      carouselId: 'c1',
      slideId: 'sl_slide0001',
      layerId,
      fromTakeId: takeId(added),
      name: 'Faded salt photo',
      box: null,
      rotation: null,
      opacity: 0.5,
      crop: { zoom: 3, cx: 0.5, cy: 0.2, rotation: 0 },
    })
    expect(faded).toMatchObject({ ok: true, parentTakeId: takeId(added) })
    expect(revision()).toBe(1)
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({ slides: [{ layers: [{ id: 'ly_text0001' }] }] })
    const versions = await runTool(dana, 'list_versions', { carouselId: 'c1', slideId: 'sl_slide0001' })
    expect(versions).toMatchObject({
      ok: true,
      versions: [
        { name: 'Original', origin: 'original', inUse: true },
        { takeId: takeId(added), name: 'Photo added', status: 'ready', inUse: false },
        { takeId: takeId(faded), name: 'Faded salt photo', parentTakeId: takeId(added), inUse: false },
      ],
    })

    expect(await runTool(dana, 'use_version', { carouselId: 'c1', takeIds: [takeId(faded)] })).toMatchObject({ ok: true, revision: 2 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      revision: 2,
      canvas: { width: 1080, height: 1350 },
      slides: [{ id: 'sl_slide0001', number: 1, layers: [{ id: layerId, type: 'photo', photoId: 'ph_frame0001', timeMs: 1000, said: 'Salt it.', opacity: 0.5, crop: { zoom: 3 } }, { id: 'ly_text0001', type: 'text' }] }],
    })
    expect(((await runTool(dana, 'list_versions', { carouselId: 'c1', slideId: 'sl_slide0001' })) as { versions: { inUse: boolean }[] }).versions.map((v) => v.inUse)).toEqual([false, false, true])
  })

  it('makes a retried call once, keeps edit_slide to one slide, and refuses bad input, an unknown tool and another creator', async () => {
    const batchId = crypto.randomUUID()
    const call = { carouselId: 'c1', batchId, slideId: 'sl_slide0001', layerId: 'ly_text0001', box: { left: 0, top: 0, width: 540, height: 100 }, rotation: null, opacity: null, crop: null }
    const first = await runTool(dana, 'update_layer', call)
    expect(await runTool(dana, 'update_layer', call)).toEqual(first)
    expect(harness.current.sqlite.prepare("SELECT count(*) AS n FROM slide_take WHERE origin = 'generated'").get()).toEqual({ n: 1 })
    expect(await runTool(dana, 'update_layer', { ...call, batchId: undefined, crop: { zoom: 2, cx: 0.5, cy: 0.5, rotation: 0 } })).toEqual({ ok: false, error: 'not_a_photo' })
    expect(await runTool(dana, 'edit_slide', { carouselId: 'c1', slideId: 'sl_slide0001', ops: [{ op: 'slide.remove', slideId: 'sl_slide0001' }] })).toEqual({ ok: false, error: 'not_one_slide' })
    expect(await runTool(dana, 'update_layer', { ...call, batchId: undefined, fromTakeId: 'tk_nope' })).toEqual({ ok: false, error: 'take_not_found' })
    expect(await runTool(dana, 'add_photo', { carouselId: 'c1', slideId: 'sl_slide0001' })).toMatchObject({ ok: false, error: 'invalid_input' })
    expect(await runTool(dana, 'paint', {})).toEqual({ ok: false, error: 'unknown_tool' })
    expect(await runTool(eve, 'get_carousel', { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await runTool(eve, 'remove_layer', { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_text0001' })).toEqual({ ok: false, error: 'not_found' })
    expect(await runTool(eve, 'use_version', { carouselId: 'c1', takeIds: [takeId(first)] })).toEqual({ ok: false, error: 'take_not_found' })
    expect(revision()).toBe(1)
  })

  it('creates frames on the board, updates them directly, and assigns them to Final Carousel slides', async () => {
    const headline = defaultTextLayer({ id: 'ly_draft001', text: 'Board variant' })
    const created = (await runTool(dana, 'create_frame', { carouselId: 'c1', background: '#f5efe6', layers: [headline], x: 1.5, y: 1.4 })) as { ok: true; frameId: string; revision: number }
    expect(created).toMatchObject({ ok: true, revision: 2 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameId, background: '#f5efe6', pos: { x: 1.5, y: 1.4 }, layers: [{ id: 'ly_draft001', text: 'Board variant' }] }],
    })

    const updated = await runTool(dana, 'update_frame', {
      carouselId: 'c1',
      frameId: created.frameId,
      layers: [{ ...headline, text: 'Updated on board' }],
    })
    expect(updated).toMatchObject({ ok: true, frameId: created.frameId, revision: 3 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameId, background: '#f5efe6' }],
    })

    const recolored = await runTool(dana, 'update_frame', {
      carouselId: 'c1',
      frameId: created.frameId,
      background: '#1e3a8a',
    })
    expect(recolored).toMatchObject({ ok: true, frameId: created.frameId, revision: 4 })

    const promoted = await runTool(dana, 'set_carousel_slide', { carouselId: 'c1', action: 'link', frameId: created.frameId, toIndex: 0, swap: true })
    expect(promoted).toMatchObject({ ok: true, revision: 5 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      slides: [{ id: created.frameId, number: 1, background: '#1e3a8a', layers: [{ text: 'Updated on board' }] }],
      frames: [{ id: 'sl_slide0001' }],
    })

    const addedSlot = await runTool(dana, 'set_carousel_slide', { carouselId: 'c1', action: 'add_slide' })
    expect(addedSlot).toMatchObject({ ok: true, revision: 6 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      slots: [created.frameId, null],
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
        layers: [{ type: 'photo', id: 'ly_photo001', photoId: 'as_upload001', x: 0.1, y: 0.1, w: 0.8, h: 0.8, rotation: 0, opacity: 1, crop: DEFAULT_CROP }],
      })) as { ok: true; frameId: string; revision: number }
      expect(created).toMatchObject({ ok: true, revision: 2 })

      const view1 = (await runTool(dana, 'get_carousel', { carouselId: 'c1' })) as { frames: { id: string; layers: { id: string; photoId: string; crop: { zoom: number } }[] }[] }
      const photoId = view1.frames[0].layers[0].photoId
      expect(photoId).toMatch(/^ph_/)

      // Crop, zoom, and resize the photo layer
      const cropped = await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId: created.frameId,
        ops: [{ op: 'layer.update', slideId: created.frameId, layerId: 'ly_photo001', patch: { w: 0.6, h: 0.6, crop: { zoom: 1.8, cx: 0.4, cy: 0.6, rotation: 5 } } }],
      })
      expect(cropped).toMatchObject({ ok: true, revision: 3 })

      // Move the photo layer from the frame onto the open board (bd_board000) in one batch
      const moved = await runTool(dana, 'update_frame', {
        carouselId: 'c1',
        frameId: created.frameId,
        ops: [
          { op: 'layer.remove', slideId: created.frameId, layerId: 'ly_photo001' },
          { op: 'layer.add', slideId: BOARD_ID, layer: { type: 'photo', id: 'ly_photo001', photoId, x: 0.2, y: 0.2, w: 0.6, h: 0.6, rotation: 0, opacity: 1, crop: { zoom: 1.8, cx: 0.4, cy: 0.6, rotation: 5 } } },
        ],
      })
      expect(moved).toMatchObject({ ok: true, revision: 4 })
      expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
        frames: [{ id: created.frameId, layers: [] }],
        looseLayers: [{ id: 'ly_photo001', photoId, crop: { zoom: 1.8, cx: 0.4, cy: 0.6, rotation: 5 } }],
      })
    } finally {
      Object.assign(env.MEDIA, { get: prevGet })
    }
  })

  it('updates text font, lineHeight, and letterSpacing through update_frame and returns them in get_carousel', async () => {
    const created = (await runTool(dana, 'create_frame', {
      carouselId: 'c1',
      layers: [defaultTextLayer({ id: 'ly_type0001', text: 'Serif headline', font: 'Playfair Display', lineHeight: 1.15, letterSpacing: 0.04 })],
    })) as { ok: true; frameId: string; revision: number }
    expect(created).toMatchObject({ ok: true, revision: 2 })

    const updated = await runTool(dana, 'update_frame', {
      carouselId: 'c1',
      frameId: created.frameId,
      ops: [{ op: 'layer.update', slideId: created.frameId, layerId: 'ly_type0001', patch: { font: 'Bebas Neue', lineHeight: 1.6, letterSpacing: 0.1 } }],
    })
    expect(updated).toMatchObject({ ok: true, revision: 3 })
    expect(await runTool(dana, 'get_carousel', { carouselId: 'c1' })).toMatchObject({
      frames: [{ id: created.frameId, layers: [{ id: 'ly_type0001', font: 'Bebas Neue', lineHeight: 1.6, letterSpacing: 0.1 }] }],
    })
  })
})
