import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { createStyle, getStyle, listStyles, styleSnapshot } = await import('./styles')
const { madeCarousels, removeMadeCarousel, saveCarouselToStyle } = await import('./made-carousels')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const exec = (sql: string) => harness.current.sqlite.exec(sql)

// The EXPORT Workflow is recorded, not run; each test sets the export's status itself.
const started: string[] = []
Object.assign(env, {
  EXPORT: {
    create: async ({ id }: { id: string }) => {
      if (started.includes(id)) throw new Error('instance.already_exists')
      started.push(id)
    },
  },
  MEDIA: { put: async () => {}, delete: async () => {}, list: async () => ({ objects: [], truncated: false }) },
})

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const S1 = uuid(1)
const doc = JSON.stringify({ v: 1, title: 'Bay', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [] }, { id: 'sl_slide0002', layers: [] }, { id: 'sl_slide0003', layers: [] }] })
const existing = (styleId = S1, carouselId = 'c1', extra = {}) => ({ carouselId, target: { kind: 'existing' as const, styleId }, ...extra })
const link = (carouselId = 'c1') => rows(`SELECT revision, slide_ordinals AS slides FROM carousel_style_carousel WHERE style_id = '${S1}' AND carousel_id = '${carouselId}'`)
/** Marks the carousel's export at a revision ready, with one image per slide. */
const ready = (carouselId = 'c1', revision = 1) => {
  exec(`UPDATE carousel_export SET status = 'ready' WHERE carousel_id = '${carouselId}' AND revision = ${revision}`)
  for (const ordinal of [0, 1, 2]) {
    exec(`INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height)
      SELECT id, ${ordinal}, 'k/' || id || '/${ordinal}', 1080, 1350 FROM carousel_export WHERE carousel_id = '${carouselId}' AND revision = ${revision}`)
  }
}

beforeEach(async () => {
  started.length = 0
  harness.current = migratedDrizzle()
  exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, title, doc) VALUES
      ('c1', 'vc1', 'b1', 'u1', 'draft', 1, 'Bay week', '${doc}'),
      ('c2', 'vc1', 'b1', 'u1', 'generating', 0, '', null);`)
  await createStyle(dana, { id: S1, title: 'Listicle' })
  await createStyle(eve, { id: uuid(2), title: 'Mine' })
})

describe('saveCarouselToStyle', () => {
  it('saves into a new style, made by the client id, and starts the export without waiting for it', async () => {
    const saved = await saveCarouselToStyle(dana, { carouselId: 'c1', target: { kind: 'new', styleId: uuid(3), title: 'Bay look' } })
    expect(saved).toMatchObject({ ok: true, styleId: uuid(3), created: true, carousel: { carouselId: 'c1', title: 'Bay week', revision: 1, state: 'drawing', slides: [] } })
    expect(rows(`SELECT title, brand_id FROM carousel_style WHERE id = '${uuid(3)}'`)).toEqual([{ title: 'Bay look', brand_id: 'b1' }])
    expect(started).toHaveLength(1)
    expect(rows(`SELECT carousel_id, revision, slide_ordinals FROM carousel_style_carousel WHERE style_id = '${uuid(3)}'`)).toEqual([{ carousel_id: 'c1', revision: 1, slide_ordinals: null }])
  })

  it('is one style and one link under a double submit', async () => {
    const target = { kind: 'new' as const, styleId: uuid(3), title: 'Bay look' }
    const results = await Promise.all([saveCarouselToStyle(dana, { carouselId: 'c1', target }), saveCarouselToStyle(dana, { carouselId: 'c1', target })])
    expect(results.every((r) => r.ok)).toBe(true)
    expect(rows(`SELECT count(*) AS n FROM carousel_style WHERE id = '${uuid(3)}'`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_export`)).toEqual([{ n: 1 }])
  })

  it('saves into an existing style and a newer save replaces the revision and slides', async () => {
    expect(await saveCarouselToStyle(dana, existing(S1, 'c1', { slides: [2, 0, 0] }))).toMatchObject({ ok: true, created: true })
    expect(link()).toEqual([{ revision: 1, slides: '[0,2]' }])
    exec(`UPDATE carousel SET revision = 2 WHERE id = 'c1'`)
    expect(await saveCarouselToStyle(dana, existing())).toMatchObject({ ok: true, created: false, carousel: { revision: 2 } })
    expect(link()).toEqual([{ revision: 2, slides: null }])
    // Picking every slide is the same as picking none out.
    await saveCarouselToStyle(dana, existing(S1, 'c1', { slides: [0, 1, 2] }))
    expect(link()).toEqual([{ revision: 2, slides: null }])
  })

  it('refuses a carousel or style that is not the actor’s or not the same brand', async () => {
    expect(await saveCarouselToStyle(eve, existing())).toEqual({ ok: false, error: 'not_found' })
    expect(await saveCarouselToStyle(dana, existing(uuid(2)))).toEqual({ ok: false, error: 'not_found' })
    exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Dana two')`)
    exec(`INSERT INTO carousel_style (id, brand_id, created_by_user_id, title) VALUES ('${uuid(4)}', 'b3', 'u1', 'Other brand')`)
    expect(await saveCarouselToStyle(dana, existing(uuid(4)))).toEqual({ ok: false, error: 'not_found' })
    expect(await saveCarouselToStyle(dana, existing(S1, 'c2'))).toEqual({ ok: false, error: 'not_draft' })
    expect(await saveCarouselToStyle(dana, existing(S1, 'c1', { slides: [3] }))).toEqual({ ok: false, error: 'bad_slides' })
    expect(await saveCarouselToStyle(dana, { carouselId: 'c1', target: { kind: 'new', styleId: uuid(5), title: 'x'.repeat(61) } })).toEqual({ ok: false, error: 'too_long' })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 0 }])
  })

  it('keeps at most 10 carousels in a style, but still updates one it holds', async () => {
    for (let n = 1; n <= 11; n++) {
      exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, title, doc) VALUES ('x${n}', 'vc1', 'b1', 'u1', 'draft', 1, 'T${n}', '${doc}')`)
    }
    const results = await Promise.all(Array.from({ length: 11 }, (_, i) => saveCarouselToStyle(dana, existing(S1, `x${i + 1}`))))
    expect(results.filter((r) => r.ok)).toHaveLength(10)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'too_many_carousels' }])
    const [held] = (await madeCarousels(S1)).map((c) => c.carouselId)
    expect(await saveCarouselToStyle(dana, existing(S1, held, { slides: [1] }))).toMatchObject({ ok: true, created: false })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 10 }])
  })
})

describe('madeCarousels', () => {
  it('derives the state from the export and lists the picked slides of a ready one', async () => {
    await saveCarouselToStyle(dana, existing(S1, 'c1', { slides: [0, 2] }))
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'drawing', slides: [] }])
    ready()
    const [made] = await madeCarousels(S1)
    expect(made).toMatchObject({ state: 'ready', slides: [0, 2].map((ordinal) => ({ ordinal, url: `/api/exports/${made.exportId}/images/${ordinal}` })) })
    exec(`UPDATE carousel_export SET status = 'failed'`)
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'failed', slides: [] }])
    exec(`DELETE FROM carousel_export`)
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'failed', exportId: null }])
  })

  it('retries a failed export by saving again', async () => {
    await saveCarouselToStyle(dana, existing())
    exec(`UPDATE carousel_export SET status = 'failed'`)
    exec(`UPDATE carousel SET revision = 3`)
    expect(await saveCarouselToStyle(dana, existing())).toMatchObject({ ok: true, carousel: { revision: 3, state: 'drawing' } })
  })

  it('shows in the style, its list card and the model’s references', async () => {
    await saveCarouselToStyle(dana, existing(S1, 'c1', { slides: [1, 2] }))
    ready()
    expect(await getStyle(dana, { styleId: S1 })).toMatchObject({ ok: true, style: { isEmpty: false, madeCarousels: [{ carouselId: 'c1' }] } })
    const listed = await listStyles(dana, {})
    const exportId = (rows(`SELECT id FROM carousel_export`)[0] as { id: string }).id
    expect(listed).toMatchObject({ styles: [{ id: S1, carouselCount: 1, fan: [{ kind: 'made', id: exportId, ordinal: 1 }], isEmpty: false }] })
    expect(await styleSnapshot('b1', S1)).toMatchObject({ references: [{ key: `k/${exportId}/1`, contentType: 'image/jpeg' }, { key: `k/${exportId}/2`, contentType: 'image/jpeg' }] })
  })
})

describe('removeMadeCarousel', () => {
  it('takes the carousel out of the style once, however often it is asked, and only for its owner', async () => {
    await saveCarouselToStyle(dana, existing())
    expect(await removeMadeCarousel(eve, { styleId: S1, carouselId: 'c1' })).toEqual({ ok: true })
    expect(link()).toHaveLength(1)
    expect(await removeMadeCarousel(dana, { styleId: S1, carouselId: 'c1' })).toEqual({ ok: true })
    expect(await removeMadeCarousel(dana, { styleId: S1, carouselId: 'c1' })).toEqual({ ok: true })
    expect(link()).toEqual([])
    expect(rows(`SELECT count(*) AS n FROM carousel_export`)).toEqual([{ n: 1 }])
  })
})
