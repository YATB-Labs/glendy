import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CROP, defaultTextLayer, slidePhotos, type CarouselDoc, type Layer, type Slide } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { writeDraft, undoCarousel, redoCarousel, getCarousel } = await import('./carousels')
const { importFrames } = await import('./import-frames')
const { runTool } = await import('./tools')

const dana = { userId: 'u1' }
const files = new Map<string, ArrayBuffer>()
Object.assign(env, {
  MEDIA: {
    put: async (key: string, body: ArrayBuffer) => void files.set(key, body),
    get: async (key: string) => (files.has(key) ? { arrayBuffer: async () => files.get(key), httpMetadata: { contentType: 'image/jpeg' } } : null),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => files.delete(k)),
  },
  CAROUSEL_LIVE: { getByName: () => ({ publish: async () => undefined, closeAll: async () => undefined }) },
})

const photo = (id: string, photoId: string): Layer => ({ type: 'photo', id, x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, photoId, crop: DEFAULT_CROP })
const html = (id: string, markup: string): Layer => ({ type: 'html', id, name: 'CTA', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, html: markup })
const doc = (title: string, slides: Slide[], pool: Slide[] = []): CarouselDoc => ({
  v: 1,
  title,
  aspect: '4:5',
  slides,
  ...(pool.length ? { board: { frames: {}, pool, loose: { id: 'bd_board000', layers: [] } } } : {}),
})

const CTA = '<div><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#548CFF"></circle></svg><img src="photo:ph_frame0001" /><p>Made with glendy.ai</p></div>'
const part1 = doc('Part 1', [
  { id: 'sl_part1s001', layers: [defaultTextLayer({ id: 'ly_hook00001', text: 'Hook' })] },
  { id: 'sl_part1s002', layers: [photo('ly_photo0001', 'ph_frame0001'), photo('ly_photo0002', 'ph_libry0001')] },
  { id: 'sl_part1cta1', background: '#ffffff', layers: [html('ly_html00001', CTA)] },
])
const part2 = doc('Part 2', [{ id: 'sl_part2s001', layers: [defaultTextLayer({ id: 'ly_p2text001', text: 'Part 2' })] }])

beforeEach(async () => {
  files.clear()
  files.set('k1', new Uint8Array([1, 2, 3]).buffer)
  files.set('lib1', new Uint8Array([4, 5]).buffer)
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve'), ('b3', 'u1', 'Dana Two');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 4000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
      ('vc1', 'b1', 'p1', 'u1', 'ready'), ('vc2', 'b1', 'p2', 'u1', 'ready'), ('vc3', 'b2', 'p1', 'u2', 'ready'), ('vc4', 'b3', 'p1', 'u1', 'ready');
    INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, name, content_type, size_bytes, r2_key, width, height) VALUES
      ('as_upload001', 'b1', 'u1', 'photo', 'upload', 'ready', 'logo.png', 'Logo', 'image/png', 2, 'lib1', 100, 100);
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, asset_id, r2_key, width, height) VALUES
      ('ph_frame0001', 'vc1', 'b1', 'frame', 1000, NULL, 'k1', 1080, 1920),
      ('ph_libry0001', 'vc1', 'b1', 'library', NULL, 'as_upload001', 'k-lib-copy', 100, 100);
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES
      ('c1', 'vc1', 'b1', 'u1', 'generating'), ('c2', 'vc2', 'b1', 'u1', 'generating'), ('c3', 'vc1', 'b1', 'u1', 'generating'),
      ('c4', 'vc3', 'b2', 'u2', 'generating'), ('c5', 'vc4', 'b3', 'u1', 'generating');
  `)
  await writeDraft('c1', 1, { doc: part1, model: 'm' })
  await writeDraft('c2', 1, { doc: part2, model: 'm' })
  await writeDraft('c3', 1, { doc: part2, model: 'm' })
  await writeDraft('c4', 1, { doc: part2, model: 'm' })
  await writeDraft('c5', 1, { doc: part2, model: 'm' })
})

const batch = () => crypto.randomUUID()
const docOf = async (carouselId: string) => ((await getCarousel(dana, { carouselId })) as { doc: CarouselDoc }).doc
const photoRows = (conversionId: string) =>
  harness.current.sqlite.prepare('SELECT id, origin, from_photo_id AS fromPhotoId, asset_id AS assetId FROM carousel_photo WHERE conversion_id = ? ORDER BY origin').all(conversionId) as {
    id: string
    origin: string
    fromPhotoId: string | null
    assetId: string | null
  }[]

describe('importFrames', () => {
  it('copies the CTA slide verbatim with fresh ids onto the board, and the source is untouched', async () => {
    const before = await docOf('c1')
    const result = await importFrames(dana, { carouselId: 'c3', batchId: batch(), sourceCarouselId: 'c1', slides: [3] })
    expect(result).toMatchObject({ ok: true, copiedPhotos: 0 })
    if (!result.ok) return
    const copy = result.doc.board?.pool.find((s) => s.id === result.frameIds[0])
    expect(copy?.id).not.toBe('sl_part1cta1')
    expect(copy?.id).toMatch(/^sl_/)
    expect(copy?.background).toBe('#ffffff')
    expect(copy?.layers[0].id).not.toBe('ly_html00001')
    // Same conversion: the photo is shared, so the html keeps its photo: id.
    expect(copy?.layers[0]).toMatchObject({ type: 'html', html: CTA })
    expect(result.doc.slides.map((s) => s.id)).toEqual(['sl_part2s001'])
    expect(await docOf('c1')).toEqual(before)
  })

  it('copies photos into another conversion and rewrites photo layers and html <img> refs', async () => {
    const result = await importFrames(dana, { carouselId: 'c2', batchId: batch(), sourceCarouselId: 'c1', slides: [2, 3], addToCarousel: true })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const rows = photoRows('vc2')
    // The upload is picked again from the upload; the video frame is copied once, though two slides show it.
    expect(rows.map((r) => [r.origin, r.fromPhotoId, r.assetId])).toEqual([
      ['import', 'ph_frame0001', null],
      ['library', null, 'as_upload001'],
    ])
    expect(result.copiedPhotos).toBe(1)
    const [frameCopy, libraryCopy] = [rows[0].id, rows[1].id]
    const [photos, cta] = result.frameIds.map((id) => result.doc.slides.find((s) => s.id === id) as Slide)
    expect(slidePhotos(photos)).toEqual([frameCopy, libraryCopy])
    expect(cta.layers[0]).toMatchObject({ type: 'html', html: CTA.replace('photo:ph_frame0001', `photo:${frameCopy}`) })
    expect(files.has(`brands/b1/conversions/vc2/photos/${frameCopy}.jpg`)).toBe(true)
    // Added to the end of the Final Carousel, in the order asked.
    expect(result.doc.slides.map((s) => s.id)).toEqual(['sl_part2s001', ...result.frameIds])

    // A second import reuses the copies instead of copying again.
    const again = await importFrames(dana, { carouselId: 'c2', batchId: batch(), sourceCarouselId: 'c1', frameIds: ['sl_part1s002'] })
    expect(again).toMatchObject({ ok: true, copiedPhotos: 0 })
    expect(photoRows('vc2')).toHaveLength(2)
  })

  it('copies a board with over 99 photos, in queries D1 can bind', async () => {
    const ids = Array.from({ length: 130 }, (_, i) => `ph_many${String(i).padStart(5, '0')}`)
    harness.current.sqlite.exec(
      `INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES ${ids.map((id, i) => `('${id}', 'vc1', 'b1', 'frame', ${5000 + i}, 'key-${id}', 10, 10)`).join(', ')};`,
    )
    for (const id of ids) files.set(`key-${id}`, new Uint8Array([9]).buffer)
    const slides = [0, 1].map((n) => ({ id: `sl_many0000${n}`, layers: ids.slice(n * 65, n * 65 + 65).map((id, i) => photo(`ly_m${n}${String(i).padStart(7, '0')}`, id)) }))
    harness.current.sqlite.prepare("UPDATE carousel SET doc = ? WHERE id = 'c1'").run(JSON.stringify(doc('Many', slides)))
    const result = await importFrames(dana, { carouselId: 'c2', batchId: batch(), sourceCarouselId: 'c1', slides: [1, 2] })
    expect(result).toMatchObject({ ok: true, copiedPhotos: 130 })
    if (!result.ok) return
    const copied = new Set(result.frameIds.flatMap((id) => slidePhotos(result.doc.board?.pool.find((s) => s.id === id) as Slide)))
    expect(copied.size).toBe(130)
    expect([...copied].every((id) => !ids.includes(id))).toBe(true)
  })

  it('refuses a source in another brand, even one the same creator owns, and a source that is not theirs', async () => {
    for (const sourceCarouselId of ['c4', 'c5', 'missing']) {
      expect(await importFrames(dana, { carouselId: 'c2', batchId: batch(), sourceCarouselId, slides: [1] })).toEqual({ ok: false, error: 'source_not_found' })
    }
    expect(await importFrames({ userId: 'u2' }, { carouselId: 'c2', batchId: batch(), sourceCarouselId: 'c1', slides: [1] })).toEqual({ ok: false, error: 'not_found' })
    expect(await importFrames(dana, { carouselId: 'c2', batchId: batch(), sourceCarouselId: 'c1', slides: [9] })).toEqual({ ok: false, error: 'frame_not_found' })
    expect(await importFrames(dana, { carouselId: 'c2', batchId: batch(), sourceCarouselId: 'c1' })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'frameIds', received: 'missing' }] })
  })

  it('lands as one revision that one undo takes back, and a retried batch imports once', async () => {
    const before = await docOf('c2')
    const id = batch()
    const first = await importFrames(dana, { carouselId: 'c2', batchId: id, sourceCarouselId: 'c1', slides: [1, 3], addToCarousel: true, afterSlideId: 'sl_part2s001' })
    const retry = await importFrames(dana, { carouselId: 'c2', batchId: id, sourceCarouselId: 'c1', slides: [1, 3], addToCarousel: true })
    expect(first.ok && retry.ok && retry.frameIds).toEqual(first.ok && first.frameIds)
    expect(first.ok && retry.ok && retry.revision).toBe(first.ok && first.revision)
    expect((await docOf('c2')).slides).toHaveLength(3)

    const undone = await undoCarousel(dana, { carouselId: 'c2' })
    expect(undone.ok).toBe(true)
    expect(await docOf('c2')).toEqual(before)
    await redoCarousel(dana, { carouselId: 'c2' })
    expect((await docOf('c2')).slides.map((s) => s.id)).toEqual(['sl_part2s001', ...(first.ok ? first.frameIds : [])])
  })
})

describe('the import tools', () => {
  it('import_frames imports by slide number and answers without the document; list_carousels finds the source in the brand', async () => {
    const listed = (await runTool(dana, 'list_carousels', { carouselId: 'c2', query: 'part 1' })) as { ok: true; carousels: { id: string }[] }
    expect(listed.carousels.map((c) => c.id)).toEqual(['c1'])
    const all = (await runTool(dana, 'list_carousels', { carouselId: 'c2' })) as { ok: true; carousels: { id: string }[] }
    expect(all.carousels.map((c) => c.id).sort()).toEqual(['c1', 'c2', 'c3'])
    expect(await runTool(dana, 'list_carousels', { carouselId: 'c4' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })

    const result = (await runTool(dana, 'import_frames', { carouselId: 'c2', sourceCarouselId: 'c1', slides: [3], addToCarousel: true })) as Record<string, unknown>
    expect(result).toMatchObject({ ok: true, copiedPhotos: 1 })
    expect(result).not.toHaveProperty('doc')
    expect((await docOf('c2')).slides.map((s) => s.id)).toEqual(['sl_part2s001', ...(result.frameIds as string[])])
  })
})
