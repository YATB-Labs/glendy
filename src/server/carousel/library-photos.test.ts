import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { photoLayer } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { usePhotoForCarousel, listCarouselPhotos } = await import('./library-photos')
const { applyCarouselOps, createScratchCarousel } = await import('./carousels')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const bucket = new Map<string, { bytes: ArrayBuffer | Uint8Array; contentType?: string }>()
Object.assign(env, {
  MEDIA: {
    get: async (key: string) => {
      const file = bucket.get(key)
      return file ? { arrayBuffer: async () => file.bytes } : null
    },
    put: async (key: string, bytes: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }) => {
      // Lets two concurrent picks both reach the insert before either lands.
      await new Promise((resolve) => setTimeout(resolve, 5))
      bucket.set(key, { bytes, contentType: options?.httpMetadata?.contentType })
    },
    delete: async (keys: string | string[]) => [keys].flat().forEach((key) => bucket.delete(key)),
  },
})

const doc = { v: 1, title: 'Bay', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [] }] }

beforeEach(() => {
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, doc) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft', 1, '${JSON.stringify(doc)}');
    INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('c1', 1, 'draft-1', 'system', 'u1', '[]', '[]');
    INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key, width, height, name) VALUES
      ('as_receipt01', 'b1', 'u1', 'photo', 'upload', 'ready', 'IMG_2231.png', 'image/png', 3, 'brands/b1/library/as_receipt01', 800, 600, 'receipt-close-up'),
      ('as_pending01', 'b1', 'u1', 'photo', 'upload', 'processing', 'b.png', 'image/png', 3, 'brands/b1/library/as_pending01', null, null, null),
      ('as_evesown01', 'b2', 'u2', 'photo', 'upload', 'ready', 'c.png', 'image/png', 3, 'brands/b2/library/as_evesown01', 10, 10, null);
  `)
  bucket.set('brands/b1/library/as_receipt01', { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' })
})

describe('usePhotoForCarousel', () => {
  it('copies a ready upload into the conversion’s photos once, even for two picks at once', async () => {
    const [a, b] = await Promise.all([usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_receipt01' }), usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_receipt01' })])
    expect(a).toEqual({ ok: true, photoId: expect.stringMatching(/^ph_/) })
    expect(b).toEqual(a)
    expect(await usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_receipt01' })).toEqual(a)
    expect(rows(`SELECT origin, asset_id, time_ms, from_photo_id, width, height FROM carousel_photo`)).toEqual([
      { origin: 'library', asset_id: 'as_receipt01', time_ms: null, from_photo_id: null, width: 800, height: 600 },
    ])
    expect([...bucket.keys()].sort()).toEqual(['brands/b1/conversions/vc1/photos/' + (a.ok && a.photoId) + '.jpg', 'brands/b1/library/as_receipt01'])
  })

  it('refuses someone else’s carousel or upload, and an upload that is not ready', async () => {
    expect(await usePhotoForCarousel(eve, { carouselId: 'c1', assetId: 'as_receipt01' })).toEqual({ ok: false, error: 'not_found' })
    expect(await usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_evesown01' })).toEqual({ ok: false, error: 'not_found' })
    expect(await usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_pending01' })).toEqual({ ok: false, error: 'not_ready' })
  })

  it('keeps the copy on the slide after the upload is deleted, with no name left to show', async () => {
    const picked = await usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_receipt01' })
    if (!picked.ok) throw new Error(picked.error)
    const layer = photoLayer({ photoId: picked.photoId, mediaAspect: 4 / 3 }, '4:5')
    expect(await applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'layer.add', slideId: 'sl_slide0001', layer }] })).toMatchObject({ ok: true })
    expect(await listCarouselPhotos(dana, { carouselId: 'c1' })).toEqual({ ok: true, photos: [{ photoId: picked.photoId, timeMs: null, name: 'receipt-close-up' }] })
    harness.current.sqlite.exec(`DELETE FROM brand_asset WHERE id = 'as_receipt01'`)
    expect(await listCarouselPhotos(dana, { carouselId: 'c1' })).toEqual({ ok: true, photos: [{ photoId: picked.photoId, timeMs: null, name: null }] })
    expect(await listCarouselPhotos(eve, { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('listCarouselPhotos', () => {
  it('lists every photo of the video with its moment, so a frame is told apart from an upload', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES ('ph_frame0001', 'vc1', 'b1', 'frame', 4200, 'k1', 1080, 1920)`)
    const picked = await usePhotoForCarousel(dana, { carouselId: 'c1', assetId: 'as_receipt01' })
    if (!picked.ok) throw new Error(picked.error)
    const listed = await listCarouselPhotos(dana, { carouselId: 'c1' })
    if (!listed.ok) throw new Error(listed.error)
    expect(listed.photos.sort((a, b) => a.photoId.localeCompare(b.photoId))).toEqual(
      [{ photoId: 'ph_frame0001', timeMs: 4200, name: null }, { photoId: picked.photoId, timeMs: null, name: 'receipt-close-up' }].sort((a, b) => a.photoId.localeCompare(b.photoId)),
    )
  })
})

describe('createScratchCarousel with uploadIds', () => {
  const count = (table: string) => (rows(`SELECT count(*) AS n FROM ${table}`)[0] as { n: number }).n
  const slidesOf = (carouselId: string) =>
    (JSON.parse((rows(`SELECT doc FROM carousel WHERE id = '${carouselId}'`)[0] as { doc: string }).doc) as { slides: { layers: Record<string, unknown>[] }[] }).slides

  beforeEach(() => {
    harness.current.sqlite.exec(`INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key, width, height)
      VALUES ('as_second0001', 'b1', 'u1', 'photo', 'upload', 'ready', 'two.png', 'image/png', 3, 'brands/b1/library/as_second0001', 600, 800)`)
    bucket.set('brands/b1/library/as_second0001', { bytes: new Uint8Array([4, 5, 6]), contentType: 'image/png' })
  })

  it('starts with one full-bleed photo slide per upload in order, and a retry makes nothing twice', async () => {
    const requestId = crypto.randomUUID()
    const input = { requestId, uploadIds: ['as_second0001', 'as_receipt01'] }
    const made = await createScratchCarousel(dana, input)
    expect(made).toMatchObject({ ok: true, carousel: { id: requestId, revision: 2 } })
    const photoOf = (assetId: string) => (rows(`SELECT id FROM carousel_photo WHERE asset_id = '${assetId}'`)[0] as { id: string }).id
    expect(slidesOf(requestId).map((slide) => slide.layers)).toEqual([
      [expect.objectContaining({ type: 'photo', photoId: photoOf('as_second0001'), x: 0, y: 0, w: 1, h: 1.25 })],
      [expect.objectContaining({ type: 'photo', photoId: photoOf('as_receipt01'), x: 0, y: 0, w: 1, h: 1.25 })],
    ])
    expect(await createScratchCarousel(dana, input)).toEqual(made)
    expect(slidesOf(requestId)).toHaveLength(2)
    expect(count('carousel_photo')).toBe(2)
    expect(rows(`SELECT revision FROM carousel_revision WHERE carousel_id = '${requestId}'`)).toHaveLength(2)
  })

  it('refuses an upload that is missing, not ready, or another brand’s before it writes anything', async () => {
    const before = [count('carousel'), count('video_conversion'), count('carousel_photo')]
    for (const bad of ['as_nope', 'as_pending01', 'as_evesown01']) {
      expect(await createScratchCarousel(dana, { requestId: crypto.randomUUID(), uploadIds: ['as_receipt01', bad] })).toEqual({ ok: false, error: 'upload_not_found' })
    }
    expect([count('carousel'), count('video_conversion'), count('carousel_photo')]).toEqual(before)
  })
})
