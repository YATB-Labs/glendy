import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { addStyleImage, createStyle, deleteStyle, getStyle, listStyles, removeStyleImage, reorderStyleImages, styleImageKey, styleSnapshot, updateStyle } = await import('./styles')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const bucket = new Map<string, number>()
Object.assign(env, {
  MEDIA: {
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body.byteLength),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0x38, 0, 0, 5, 0x46, 8, 6, 0, 0, 0])

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const S1 = uuid(1)

const add = (imageId: string, over: Partial<Parameters<typeof addStyleImage>[1]> = {}) =>
  addStyleImage(dana, { styleId: S1, imageId, fileName: 'slide.png', contentType: 'image/png', bytes: PNG, ...over })

const order = async () => {
  const got = await getStyle(dana, { styleId: S1 })
  if (!got.ok) throw new Error(got.error)
  return got.style.images.map((i) => `${i.ordinal}:${i.id}`)
}

beforeEach(async () => {
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
  `)
  expect(await createStyle(dana, { id: S1, title: '  Cozy explainer ' })).toMatchObject({ ok: true, created: true, style: { title: 'Cozy explainer', isEmpty: true } })
})

describe('createStyle', () => {
  it('is idempotent on the client id, and names an untitled style', async () => {
    expect(await createStyle(dana, { id: S1, title: 'Something else' })).toMatchObject({ ok: true, created: false, style: { title: 'Cozy explainer' } })
    expect(await createStyle(dana, { id: uuid(9), instructions: 'x'.repeat(4001) })).toEqual({ ok: false, error: 'too_long', path: 'instructions', limit: 4000, received: 4001 })
    expect(await createStyle(dana, { id: uuid(2), instructions: 'Short sentences.' })).toMatchObject({
      ok: true,
      created: true,
      style: { title: 'Untitled style', instructions: 'Short sentences.', isEmpty: false },
    })
    expect(rows(`SELECT count(*) AS n FROM carousel_style`)).toEqual([{ n: 2 }])
  })

  it("refuses another user's brand, and an id another brand already used", async () => {
    expect(await createStyle(dana, { id: uuid(2), brandId: 'b2' })).toEqual({ ok: false, error: 'not_found' })
    expect(await createStyle(eve, { id: S1 })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT id, brand_id FROM carousel_style`)).toEqual([{ id: S1, brand_id: 'b1' }])
  })

  it('stops at 50 styles a brand', async () => {
    for (let n = 2; n <= 50; n++) expect((await createStyle(dana, { id: uuid(n) })).ok).toBe(true)
    expect(await createStyle(dana, { id: uuid(51) })).toEqual({ ok: false, error: 'too_many_styles' })
    expect((await createStyle(eve, { id: uuid(52) })).ok).toBe(true)
  })
})

describe('updateStyle', () => {
  it('writes only the fields it is given', async () => {
    await updateStyle(dana, { styleId: S1, instructions: 'Line one.\n\nLine two.' })
    await updateStyle(dana, { styleId: S1, title: 'Bold' })
    expect(rows(`SELECT title, instructions FROM carousel_style`)).toEqual([{ title: 'Bold', instructions: 'Line one.\n\nLine two.' }])
    await updateStyle(dana, { styleId: S1, title: '   ', instructions: ' \n ' })
    expect(rows(`SELECT title, instructions FROM carousel_style`)).toEqual([{ title: 'Untitled style', instructions: '' }])
  })

  it('refuses text over the limits and leaves the saved text alone', async () => {
    expect(await updateStyle(dana, { styleId: S1, title: 'x'.repeat(61) })).toEqual({ ok: false, error: 'too_long', path: 'title', limit: 60, received: 61 })
    expect(await updateStyle(dana, { styleId: S1, instructions: 'x'.repeat(4001) })).toEqual({ ok: false, error: 'too_long', path: 'instructions', limit: 4000, received: 4001 })
    expect((await updateStyle(dana, { styleId: S1, instructions: 'x'.repeat(4000) })).ok).toBe(true)
    expect(rows(`SELECT title, length(instructions) AS n FROM carousel_style`)).toEqual([{ title: 'Cozy explainer', n: 4000 }])
  })

  it("is not_found for another user's style", async () => {
    expect(await updateStyle(eve, { styleId: S1, title: 'Mine now' })).toEqual({ ok: false, error: 'not_found' })
    expect(await getStyle(eve, { styleId: S1 })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT title FROM carousel_style`)).toEqual([{ title: 'Cozy explainer' }])
  })
})

describe('images', () => {
  it('adds at the end with the header size, stores the bytes, and bumps the style', async () => {
    harness.current.sqlite.exec(`UPDATE carousel_style SET updated_at = 0`)
    expect(await add(uuid(10))).toEqual({ ok: true, created: true, image: { id: uuid(10), width: 1080, height: 1350, ordinal: 0 } })
    expect((await add(uuid(11))).ok).toBe(true)
    expect(await order()).toEqual([`0:${uuid(10)}`, `1:${uuid(11)}`])
    expect([...bucket.keys()]).toEqual([`brands/b1/styles/${S1}/${uuid(10)}`, `brands/b1/styles/${S1}/${uuid(11)}`])
    expect(rows(`SELECT updated_at > 0 AS bumped FROM carousel_style`)).toEqual([{ bumped: 1 }])
  })

  it('returns the same image for a retried upload', async () => {
    await add(uuid(10))
    expect(await add(uuid(10), { fileName: 'again.png' })).toMatchObject({ ok: true, created: false, image: { id: uuid(10), ordinal: 0 } })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_image`)).toEqual([{ n: 1 }])
  })

  it('refuses other types, unreadable headers, files over 10 MB, and other users', async () => {
    expect(await add(uuid(10), { contentType: 'image/gif' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await add(uuid(10), { contentType: 'image/jpeg' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await add(uuid(10), { bytes: new Uint8Array(10 * 1024 * 1024 + 1) })).toEqual({ ok: false, error: 'too_large' })
    expect(await addStyleImage(eve, { styleId: S1, imageId: uuid(10), fileName: 'a.png', contentType: 'image/png', bytes: PNG })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_image`)).toEqual([{ n: 0 }])
    expect(bucket.size).toBe(0)
  })

  it('holds 20 a style, even when the last uploads arrive together', async () => {
    for (let n = 0; n < 18; n++) await add(uuid(100 + n))
    const together = await Promise.all([add(uuid(200)), add(uuid(201)), add(uuid(202))])
    expect(together.filter((r) => r.ok)).toHaveLength(2)
    expect(together.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'too_many_images' }])
    expect(await add(uuid(300))).toEqual({ ok: false, error: 'too_many_images' })
    expect(rows(`SELECT count(*) AS n, count(DISTINCT ordinal) AS ordinals, max(ordinal) AS last FROM carousel_style_image`)).toEqual([{ n: 20, ordinals: 20, last: 19 }])
    expect(bucket.size).toBe(20)
  })

  it('removes an image, its bytes, and the gap it leaves; removing it again is fine', async () => {
    for (const n of [10, 11, 12]) await add(uuid(n))
    expect(await removeStyleImage(dana, { styleId: S1, imageId: uuid(10) })).toEqual({ ok: true })
    expect(await order()).toEqual([`0:${uuid(11)}`, `1:${uuid(12)}`])
    expect(bucket.has(`brands/b1/styles/${S1}/${uuid(10)}`)).toBe(false)
    expect(await removeStyleImage(dana, { styleId: S1, imageId: uuid(10) })).toEqual({ ok: true })
    expect(await removeStyleImage(eve, { styleId: S1, imageId: uuid(11) })).toEqual({ ok: true })
    expect(await order()).toEqual([`0:${uuid(11)}`, `1:${uuid(12)}`])
  })

  it('reorders to exactly the ids given, and refuses anything else', async () => {
    for (const n of [10, 11, 12]) await add(uuid(n))
    expect(await reorderStyleImages(dana, { styleId: S1, imageIds: [uuid(12), uuid(10), uuid(11)] })).toMatchObject({ ok: true })
    expect(await order()).toEqual([`0:${uuid(12)}`, `1:${uuid(10)}`, `2:${uuid(11)}`])
    for (const imageIds of [[uuid(12), uuid(10)], [uuid(12), uuid(10), uuid(10)], [uuid(12), uuid(10), uuid(11), uuid(13)], [uuid(12), uuid(10), uuid(13)]]) {
      expect(await reorderStyleImages(dana, { styleId: S1, imageIds })).toEqual({ ok: false, error: 'invalid_order' })
    }
    expect(await reorderStyleImages(eve, { styleId: S1, imageIds: [uuid(10), uuid(11), uuid(12)] })).toEqual({ ok: false, error: 'not_found' })
    expect(await order()).toEqual([`0:${uuid(12)}`, `1:${uuid(10)}`, `2:${uuid(11)}`])
  })

  it('locates bytes only for the owner of the style', async () => {
    await add(uuid(10))
    expect(await styleImageKey(dana, { styleId: S1, imageId: uuid(10) })).toEqual({ ok: true, key: `brands/b1/styles/${S1}/${uuid(10)}`, contentType: 'image/png' })
    expect(await styleImageKey(eve, { styleId: S1, imageId: uuid(10) })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('listStyles', () => {
  it('lists the brand newest-edited first, with counts and the first three images', async () => {
    for (const n of [10, 11, 12, 13]) await add(uuid(n))
    await reorderStyleImages(dana, { styleId: S1, imageIds: [uuid(13), uuid(10), uuid(11), uuid(12)] })
    await createStyle(dana, { id: uuid(2) })
    harness.current.sqlite.exec(`UPDATE carousel_style SET updated_at = CASE id WHEN '${S1}' THEN 2000 ELSE 1000 END`)
    await createStyle(eve, { id: uuid(3) })
    const listed = await listStyles(dana, {})
    expect(listed).toMatchObject({
      ok: true,
      brandId: 'b1',
      styles: [
        { id: S1, imageCount: 4, carouselCount: 0, fan: [uuid(13), uuid(10), uuid(11)].map((id) => ({ kind: 'image', id })), isEmpty: false },
        { id: uuid(2), imageCount: 0, carouselCount: 0, fan: [], isEmpty: true },
      ],
    })
    expect(await listStyles(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('fans out images and ready inspiration carousels in turn, each carousel by its first image slide', async () => {
    for (const n of [10, 11]) await add(uuid(n))
    harness.current.sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES
        ('p1', 'tiktok', '1', 'https://t/1', 'carousel', 'ready'),
        ('p2', 'tiktok', '2', 'https://t/2', 'carousel', 'downloading'),
        ('p3', 'tiktok', '3', 'https://t/3', 'carousel', 'ready');
      INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
        ('p1c', 'p1', 'cover', 0, 'k/p1c', 'image/jpeg', 9, 'apify'),
        ('p1b', 'p1', 'image', 2, 'k/p1b', 'image/jpeg', 9, 'apify'),
        ('p1a', 'p1', 'image', 1, 'k/p1a', 'image/jpeg', 9, 'apify'),
        ('p2a', 'p2', 'image', 0, 'k/p2a', 'image/jpeg', 9, 'apify'),
        ('p3a', 'p3', 'image', 0, 'k/p3a', 'image/jpeg', 9, 'apify');
      INSERT INTO carousel_style_post (style_id, post_id, added_by_user_id, created_at) VALUES
        ('${S1}', 'p3', 'u1', 3), ('${S1}', 'p2', 'u1', 2), ('${S1}', 'p1', 'u1', 1);
    `)
    expect(await listStyles(dana, {})).toMatchObject({
      ok: true,
      styles: [
        {
          id: S1,
          imageCount: 2,
          carouselCount: 3,
          fan: [
            { kind: 'image', id: uuid(10) },
            { kind: 'slide', id: 'p1a' },
            { kind: 'image', id: uuid(11) },
          ],
        },
      ],
    })
  })
})

describe('styleSnapshot', () => {
  const keyOf = (id: string) => `brands/b1/styles/${S1}/${id}`
  const linkCarousels = () =>
    harness.current.sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES
        ('p1', 'tiktok', '1', 'https://t/1', 'carousel', 'ready'),
        ('p2', 'tiktok', '2', 'https://t/2', 'carousel', 'downloading'),
        ('p3', 'tiktok', '3', 'https://t/3', 'carousel', 'ready');
      INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
        ('p1c', 'p1', 'cover', 0, 'k/p1c', 'image/jpeg', 9, 'apify'),
        ('p1b', 'p1', 'image', 2, 'k/p1b', 'image/jpeg', 9, 'apify'),
        ('p1a', 'p1', 'image', 1, 'k/p1a', 'image/jpeg', 9, 'apify'),
        ('p2a', 'p2', 'image', 0, 'k/p2a', 'image/jpeg', 9, 'apify'),
        ('p3a', 'p3', 'image', 0, 'k/p3a', 'image/webp', 9, 'apify');
      INSERT INTO carousel_style_post (style_id, post_id, added_by_user_id, created_at) VALUES
        ('${S1}', 'p3', 'u1', 3), ('${S1}', 'p2', 'u1', 2), ('${S1}', 'p1', 'u1', 1);
    `)

  it('lists the words, the uploaded images by ordinal, then the slides of ready inspiration carousels in link order', async () => {
    await updateStyle(dana, { styleId: S1, instructions: 'Short sentences.' })
    for (const n of [10, 11]) await add(uuid(n))
    await reorderStyleImages(dana, { styleId: S1, imageIds: [uuid(11), uuid(10)] })
    linkCarousels()
    expect(await styleSnapshot('b1', S1)).toEqual({
      id: S1,
      title: 'Cozy explainer',
      instructions: 'Short sentences.',
      references: [
        { key: keyOf(uuid(11)), contentType: 'image/png', reference: { kind: 'image', imageId: uuid(11) } },
        { key: keyOf(uuid(10)), contentType: 'image/png', reference: { kind: 'image', imageId: uuid(10) } },
        { key: 'k/p1a', contentType: 'image/jpeg', reference: { kind: 'inspiration', assetId: 'p1a' } },
        { key: 'k/p1b', contentType: 'image/jpeg', reference: { kind: 'inspiration', assetId: 'p1b' } },
        { key: 'k/p3a', contentType: 'image/webp', reference: { kind: 'inspiration', assetId: 'p3a' } },
      ],
    })
  })

  it('lists every reference, past the 20 one upload can add', async () => {
    for (let n = 10; n < 30; n++) await add(uuid(n))
    linkCarousels()
    const snapshot = await styleSnapshot('b1', S1)
    expect(snapshot?.references).toHaveLength(23)
    expect(snapshot?.references.slice(0, 20).every((r) => r.key.startsWith('brands/b1/styles/'))).toBe(true)
    expect(snapshot?.references.slice(20).map((r) => r.reference)).toEqual([
      { kind: 'inspiration', assetId: 'p1a' },
      { kind: 'inspiration', assetId: 'p1b' },
      { kind: 'inspiration', assetId: 'p3a' },
    ])
  })

  it("is null for another brand's style or one that is gone", async () => {
    expect(await styleSnapshot('b2', S1)).toBeNull()
    expect(await styleSnapshot('b1', uuid(99))).toBeNull()
  })
})

describe('deleteStyle', () => {
  it('deletes the style, its images and its bytes, and is idempotent', async () => {
    await add(uuid(10))
    bucket.set('brands/b1/styles/other/x', 1)
    expect(await deleteStyle(eve, { styleId: S1 })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM carousel_style`)).toEqual([{ n: 1 }])
    expect(await deleteStyle(dana, { styleId: S1 })).toEqual({ ok: true })
    expect(rows(`SELECT (SELECT count(*) FROM carousel_style) AS styles, (SELECT count(*) FROM carousel_style_image) AS images`)).toEqual([{ styles: 0, images: 0 }])
    expect([...bucket.keys()]).toEqual(['brands/b1/styles/other/x'])
    expect(await deleteStyle(dana, { styleId: S1 })).toEqual({ ok: true })
  })
})
