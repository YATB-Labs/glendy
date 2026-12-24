import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ID, defaultTextLayer, type CarouselDoc } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'
import type { ScreenshotOptions } from './browser'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const fake = vi.hoisted(() => ({
  calls: [] as { urls: string[]; size: { width: number; height: number }; options?: ScreenshotOptions }[],
  fail: false,
}))
vi.mock('./browser', () => ({
  screenshotPages: async (urls: string[], size: { width: number; height: number }, options?: ScreenshotOptions) => {
    fake.calls.push({ urls, size, options })
    if (fake.fail) throw new Error('the page never set data-ready')
    return urls.map((url) => new TextEncoder().encode(`jpeg:${url}`))
  },
}))

const { writeDraft } = await import('./carousels')
const { PREVIEW_QUALITY, PREVIEW_SCALE, previewFrame, previewFrameInput } = await import('./preview')
const { frameRenderUrl, renderFrame, renderPhotoKey } = await import('./render')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }

Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
})

const crop = { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 }
const draft: CarouselDoc = {
  v: 1,
  title: 'Preview test deck',
  aspect: '4:5',
  slides: [
    {
      id: 'sl_linked01',
      layers: [
        { id: 'ly_photo001', type: 'photo', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, photoId: 'ph_frame0001', crop },
        defaultTextLayer({ id: 'ly_text0001', text: 'Linked slide' }),
      ],
    },
  ],
  board: {
    slots: ['sl_linked01', null],
    pool: [
      {
        id: 'sl_pooled01',
        background: '#ffffff',
        layers: [
          defaultTextLayer({ id: 'ly_text0002', text: 'Unplaced frame' }),
          { id: 'ly_html0001', type: 'html', x: 0.1, y: 0.1, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Card', html: '<img src="photo:ph_frame0002" />' },
        ],
      },
    ],
    loose: { id: BOARD_ID, layers: [] },
    frames: {},
  },
}

beforeEach(async () => {
  harness.current = migratedDrizzle()
  fake.calls.length = 0
  fake.fail = false
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Dana', 'dana@example.com', 1),
      ('u2', 'Eve', 'eve@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES
      ('b1', 'u1', 'Dana Studio'),
      ('b2', 'u2', 'Eve Studio');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
      ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 2000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
      ('cv1', 'b1', 'p1', 'u1', 'ready'),
      ('cv2', 'b2', 'p2', 'u2', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title) VALUES
      ('ca1', 'cv1', 'b1', 'u1', 'generating', 'Preview test deck'),
      ('ca_gen', 'cv1', 'b1', 'u1', 'generating', 'Still generating'),
      ('ca_other', 'cv2', 'b2', 'u2', 'draft', 'Other brand deck');
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'cv1', 'b1', 'frame', 1000, 'brands/b1/c1/p1.jpg', 1080, 1350),
      ('ph_frame0002', 'cv1', 'b1', 'frame', 2000, 'brands/b1/c1/p2.jpg', 1080, 1350),
      ('ph_other0001', 'cv2', 'b2', 'frame', 1000, 'brands/b2/c2/p1.jpg', 1080, 1350);
  `)
  await writeDraft('ca1', 1, { doc: draft, model: 'test' })
})

describe('previewFrame', () => {
  it('validates that exactly one of frameId or slide is supplied', () => {
    expect(previewFrameInput.safeParse({ carouselId: 'ca1' }).success).toBe(false)
    expect(previewFrameInput.safeParse({ carouselId: 'ca1', frameId: 'sl_linked01', slide: 1 }).success).toBe(false)
    expect(previewFrameInput.safeParse({ carouselId: 'ca1', frameId: 'sl_linked01' }).success).toBe(true)
    expect(previewFrameInput.safeParse({ carouselId: 'ca1', slide: 1 }).success).toBe(true)
    expect(previewFrameInput.safeParse({ carouselId: 'ca1', slide: 0 }).success).toBe(false)
  })

  it('renders an unplaced board frame by frameId at half export scale without creating exports', async () => {
    const res = await previewFrame(dana, { carouselId: 'ca1', frameId: 'sl_pooled01' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res).toMatchObject({
      ok: true,
      carouselId: 'ca1',
      frameId: 'sl_pooled01',
      slide: null,
      revision: 1,
      aspect: '4:5',
      width: 540,
      height: 675,
      mimeType: 'image/jpeg',
    })
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]?.size).toEqual({ width: 1080, height: 1350 })
    expect(fake.calls[0]?.options).toEqual({ scale: PREVIEW_SCALE, quality: PREVIEW_QUALITY })

    const url = new URL(fake.calls[0]!.urls[0]!)
    expect(url.pathname).toBe('/render/carousels/ca1')
    expect(url.searchParams.get('frame')).toBe('sl_pooled01')
    expect(url.searchParams.get('token')).toBeTruthy()

    const exportCount = (harness.current.sqlite.prepare(`SELECT count(*) AS n FROM carousel_export`).get() as { n: number }).n
    expect(exportCount).toBe(0)
  })

  it('renders a 16:9 frame at half of 1920 x 1080', async () => {
    harness.current.sqlite.exec(`UPDATE carousel SET doc = json_set(doc, '$.aspect', '16:9') WHERE id = 'ca1'`)
    expect(await previewFrame(dana, { carouselId: 'ca1', slide: 1 })).toMatchObject({ ok: true, aspect: '16:9', width: 960, height: 540 })
    expect(fake.calls[0]?.size).toEqual({ width: 1920, height: 1080 })
  })

  it('renders a linked Final Carousel slide by 1-based slide number and reports the same frameId', async () => {
    const bySlide = await previewFrame(dana, { carouselId: 'ca1', slide: 1 })
    const byFrame = await previewFrame(dana, { carouselId: 'ca1', frameId: 'sl_linked01' })
    expect(bySlide.ok).toBe(true)
    expect(byFrame.ok).toBe(true)
    if (!bySlide.ok || !byFrame.ok) return
    expect(bySlide.frameId).toBe('sl_linked01')
    expect(bySlide.slide).toBe(1)
    expect(byFrame.slide).toBe(1)
  })

  it('returns typed errors for empty slots, out-of-range slides, loose board id, non-drafts, and missing frames', async () => {
    expect(await previewFrame(dana, { carouselId: 'ca1', slide: 2 })).toEqual({ ok: false, error: 'empty_slot' })
    expect(await previewFrame(dana, { carouselId: 'ca1', slide: 3 })).toEqual({ ok: false, error: 'not_found' })
    expect(await previewFrame(dana, { carouselId: 'ca1', frameId: BOARD_ID })).toEqual({ ok: false, error: 'not_found' })
    expect(await previewFrame(dana, { carouselId: 'ca1', frameId: 'sl_missing1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await previewFrame(dana, { carouselId: 'ca_gen', slide: 1 })).toEqual({ ok: false, error: 'not_draft' })
    expect(fake.calls).toHaveLength(0)
  })

  it('enforces ownership before touching Browser Run', async () => {
    expect(await previewFrame(eve, { carouselId: 'ca1', frameId: 'sl_pooled01' })).toEqual({ ok: false, error: 'not_found' })
    expect(await previewFrame(eve, { carouselId: 'ca1', slide: 1 })).toEqual({ ok: false, error: 'not_found' })
    expect(fake.calls).toHaveLength(0)
  })

  it('maps Browser Run errors to render_failed', async () => {
    fake.fail = true
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await previewFrame(dana, { carouselId: 'ca1', frameId: 'sl_pooled01' })).toEqual({ ok: false, error: 'render_failed' })
      // Workers Logs drops an Error nested in an object, so the reason has to be words.
      expect(errSpy).toHaveBeenCalledWith('get_frame render failed', expect.objectContaining({ error: expect.stringContaining('the page never set data-ready') }))
    } finally {
      errSpy.mockRestore()
    }
  })
})

describe('renderFrame & renderPhotoKey for frame tokens', () => {
  it('draws a live board frame with signed photo URLs and rejects tampered/wrong-frame/other-carousel tokens', async () => {
    const url = new URL(await frameRenderUrl('ca1', 'sl_pooled01'))
    const token = url.searchParams.get('token')!

    const rendered = await renderFrame({ carouselId: 'ca1', frame: 'sl_pooled01', token })
    expect(rendered.ok).toBe(true)
    if (!rendered.ok) return
    expect(rendered.width).toBe(1080)
    expect(rendered.height).toBe(1350)
    expect(rendered.slide.id).toBe('sl_pooled01')
    expect(rendered.photos.ph_frame0002).toContain('/api/render/ca1/photos/ph_frame0002?')
    expect(rendered.photos.ph_frame0002).toContain('frame=sl_pooled001'.replace('001', '01'))

    // Valid photo lookup for this carousel's conversion
    const photoOk = await renderPhotoKey({ carouselId: 'ca1', photoId: 'ph_frame0002', frame: 'sl_pooled01', token })
    expect(photoOk).toEqual({ ok: true, key: 'brands/b1/c1/p2.jpg', contentType: 'image/jpeg' })

    // Cross-carousel photo is rejected even with a valid frame token
    expect(await renderPhotoKey({ carouselId: 'ca1', photoId: 'ph_other0001', frame: 'sl_pooled01', token })).toEqual({ ok: false, error: 'not_found' })

    // Wrong frame, wrong carousel, tampered token, and BOARD_ID are all rejected
    expect(await renderFrame({ carouselId: 'ca1', frame: 'sl_linked01', token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderFrame({ carouselId: 'ca_other', frame: 'sl_pooled01', token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderFrame({ carouselId: 'ca1', frame: 'sl_pooled01', token: `${token}x` })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderFrame({ carouselId: 'ca1', frame: BOARD_ID, token })).toEqual({ ok: false, error: 'not_found' })
  })
})
