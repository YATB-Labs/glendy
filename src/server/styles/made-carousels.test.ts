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
const { carouselStyleLinks, madeCarousels, removeMadeCarousel, saveCarouselToStyles } = await import('./made-carousels')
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
const S2 = uuid(2)
const into = (...styleIds: string[]) => styleIds.map((styleId) => ({ kind: 'existing' as const, styleId }))
const save = (actor: { userId: string }, input: Partial<Parameters<typeof saveCarouselToStyles>[1]>) => saveCarouselToStyles(actor, { carouselId: 'c1', add: [], remove: [], ...input })
const link = (carouselId = 'c1', styleId = S1) => rows(`SELECT slide_ordinals AS slides FROM carousel_style_carousel WHERE style_id = '${styleId}' AND carousel_id = '${carouselId}'`)
const exports = () => rows(`SELECT revision, status FROM carousel_export WHERE carousel_id = 'c1' ORDER BY revision`)
/** Marks the carousel's export at a revision ready, with one image per slide, making it if there is none. */
const ready = (carouselId = 'c1', revision = 1) => {
  exec(`INSERT OR IGNORE INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('e-${carouselId}-${revision}', '${carouselId}', ${revision}, '4:5', 'rendering')`)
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
  await createStyle(eve, { id: S2, title: 'Mine' })
})

describe('saveCarouselToStyles', () => {
  it('saves into a new style made by the client id and starts the export without waiting for it', async () => {
    const saved = await save(dana, { add: [{ kind: 'new', styleId: uuid(3), title: 'Bay look' }] })
    expect(saved).toMatchObject({ ok: true, results: [{ styleId: uuid(3), title: 'Bay look', outcome: 'saved', carousel: { carouselId: 'c1', title: 'Bay week', state: 'drawing', slides: [] } }] })
    expect(rows(`SELECT title, brand_id FROM carousel_style WHERE id = '${uuid(3)}'`)).toEqual([{ title: 'Bay look', brand_id: 'b1' }])
    expect(started).toHaveLength(1)
    expect(link('c1', uuid(3))).toEqual([{ slides: null }])
  })

  it('saves into several styles at once, new and existing', async () => {
    const S3 = uuid(3)
    await createStyle(dana, { id: S3, title: 'Third' })
    const saved = await save(dana, { add: [...into(S1, S3), { kind: 'new', styleId: uuid(4), title: 'Fresh' }] })
    expect(saved).toMatchObject({ ok: true, results: [{ styleId: S1, outcome: 'saved' }, { styleId: S3, outcome: 'saved' }, { styleId: uuid(4), title: 'Fresh', outcome: 'saved' }] })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 3 }])
    expect(exports()).toHaveLength(1)
  })

  it('is one style and one link under a double submit', async () => {
    const input = { add: [{ kind: 'new' as const, styleId: uuid(3), title: 'Bay look' }, ...into(S1)] }
    const results = await Promise.all([save(dana, input), save(dana, input)])
    expect(results.every((r) => r.ok)).toBe(true)
    expect(rows(`SELECT count(*) AS n FROM carousel_style WHERE id = '${uuid(3)}'`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 2 }])
    expect(exports()).toHaveLength(1)
  })

  it('re-saving a style that holds the carousel replaces its slides', async () => {
    await save(dana, { add: into(S1), slides: [2, 0, 0] })
    expect(link()).toEqual([{ slides: '[0,2]' }])
    expect(await save(dana, { add: into(S1) })).toMatchObject({ ok: true, results: [{ outcome: 'saved' }] })
    expect(link()).toEqual([{ slides: null }])
    // Picking every slide is the same as picking none out.
    await save(dana, { add: into(S1), slides: [0, 1, 2] })
    expect(link()).toEqual([{ slides: null }])
  })

  it('takes the carousel out of the styles named in remove, while saving into others', async () => {
    await save(dana, { add: into(S1) })
    const S3 = uuid(3)
    await createStyle(dana, { id: S3, title: 'Third' })
    const saved = await save(dana, { add: into(S3), remove: [S1] })
    expect(saved).toMatchObject({ ok: true, results: [{ styleId: S3, outcome: 'saved' }, { styleId: S1, title: 'Listicle', outcome: 'removed' }] })
    expect(link()).toEqual([])
    expect(link('c1', S3)).toHaveLength(1)
    expect(await save(dana, { remove: [S1] })).toMatchObject({ ok: true, results: [{ styleId: S1, outcome: 'removed' }] })
    expect(exports()).toHaveLength(1)
  })

  it('refuses a carousel or style that is not the actor’s or not the same brand', async () => {
    expect(await save(eve, { add: into(S1) })).toEqual({ ok: false, error: 'not_found' })
    expect(await save(dana, { add: into(S2), remove: [S2] })).toMatchObject({ ok: true, results: [{ styleId: S2, error: 'not_found' }] })
    exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Dana two')`)
    exec(`INSERT INTO carousel_style (id, brand_id, created_by_user_id, title) VALUES ('${uuid(4)}', 'b3', 'u1', 'Other brand')`)
    expect(await save(dana, { add: into(uuid(4)) })).toMatchObject({ ok: true, results: [{ error: 'not_found' }] })
    expect(await save(dana, { carouselId: 'c2', add: into(S1) })).toEqual({ ok: false, error: 'not_draft' })
    expect(await save(dana, { add: into(S1), slides: [3] })).toEqual({ ok: false, error: 'bad_slides' })
    expect(await save(dana, { add: [{ kind: 'new', styleId: uuid(5), title: 'x'.repeat(61) }] })).toMatchObject({ ok: true, results: [{ error: 'too_long' }] })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 0 }])
    expect(exports()).toEqual([])
  })

  it('reports a full style on its own while the others save', async () => {
    for (let n = 1; n <= 10; n++) {
      exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, title, doc) VALUES ('x${n}', 'vc1', 'b1', 'u1', 'draft', 1, 'T${n}', '${doc}')`)
      exec(`INSERT INTO carousel_style_carousel (style_id, carousel_id, added_by_user_id) VALUES ('${S1}', 'x${n}', 'u1')`)
    }
    const S3 = uuid(3)
    await createStyle(dana, { id: S3, title: 'Roomy' })
    expect(await save(dana, { add: into(S1, S3) })).toMatchObject({ ok: true, results: [{ styleId: S1, error: 'too_many_carousels' }, { styleId: S3, outcome: 'saved' }] })
    expect(link()).toEqual([])
    // A carousel the full style already holds still updates.
    expect(await save(dana, { carouselId: 'x1', add: into(S1), slides: [1] })).toMatchObject({ ok: true, results: [{ outcome: 'saved' }] })
    expect(link('x1')).toEqual([{ slides: '[1]' }])
  })

  it('keeps at most 10 carousels in a style under concurrent saves', async () => {
    for (let n = 1; n <= 11; n++) {
      exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, title, doc) VALUES ('x${n}', 'vc1', 'b1', 'u1', 'draft', 1, 'T${n}', '${doc}')`)
    }
    const results = await Promise.all(Array.from({ length: 11 }, (_, i) => save(dana, { carouselId: `x${i + 1}`, add: into(S1) })))
    expect(results.flatMap((r) => (r.ok ? r.results : []))).toHaveLength(11)
    expect(results.flatMap((r) => (r.ok ? r.results : [])).filter((r) => 'error' in r)).toEqual([{ styleId: S1, title: 'Listicle', error: 'too_many_carousels' }])
    expect(rows(`SELECT count(*) AS n FROM carousel_style_carousel`)).toEqual([{ n: 10 }])
  })

  describe('the export', () => {
    it('is not started when one is ready or drawing', async () => {
      ready()
      await save(dana, { add: into(S1) })
      expect(exports()).toEqual([{ revision: 1, status: 'ready' }])
      expect(started).toEqual([])
      exec(`DELETE FROM carousel_export`)
      await save(dana, { add: into(S1) }) // starts one
      expect(exports()).toEqual([{ revision: 1, status: 'rendering' }])
      await createStyle(dana, { id: uuid(3), title: 'Third' })
      await save(dana, { add: into(uuid(3)) })
      expect(started).toHaveLength(1)
    })

    it('is not started for an older revision’s ready export when the carousel has since changed', async () => {
      ready('c1', 1)
      exec(`UPDATE carousel SET revision = 2`)
      await save(dana, { add: into(S1) })
      expect(exports()).toEqual([{ revision: 1, status: 'ready' }])
    })

    it('starts a new one when the only export failed', async () => {
      await save(dana, { add: into(S1) })
      exec(`UPDATE carousel_export SET status = 'failed'`)
      exec(`UPDATE carousel SET revision = 2`)
      expect(await save(dana, { add: into(S1) })).toMatchObject({ ok: true, results: [{ outcome: 'saved', carousel: { state: 'drawing' } }] })
      expect(exports()).toEqual([{ revision: 1, status: 'failed' }, { revision: 2, status: 'rendering' }])
      expect(await madeCarousels(S1)).toMatchObject([{ state: 'drawing' }])
    })

    it('is not started by taking a carousel out', async () => {
      await save(dana, { add: into(S1) })
      exec(`DELETE FROM carousel_export`)
      await save(dana, { remove: [S1] })
      expect(exports()).toEqual([])
    })
  })
})

describe('a style’s carousels', () => {
  it('derives the state and slides from the newest ready export, and follows a later one with no re-save', async () => {
    await save(dana, { add: into(S1), slides: [0, 2] })
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'drawing', slides: [] }])
    ready('c1', 1)
    const [first] = await madeCarousels(S1)
    expect(first).toMatchObject({ state: 'ready', slides: [0, 2].map((ordinal) => ({ ordinal, url: `/api/exports/${first.exportId}/images/${ordinal}` })) })
    // A Download at a newer revision: the style shows it; while it draws, it keeps the ready one.
    exec(`UPDATE carousel SET revision = 2`)
    exec(`INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('e2', 'c1', 2, '4:5', 'rendering')`)
    expect(await madeCarousels(S1)).toMatchObject([{ exportId: first.exportId, state: 'ready' }])
    ready('c1', 2)
    expect(await madeCarousels(S1)).toMatchObject([{ exportId: 'e2', state: 'ready', slides: [{ ordinal: 0 }, { ordinal: 2 }] }])
    expect(link()).toEqual([{ slides: '[0,2]' }])
  })

  it('shows failed only when no export is ready, and skips picks past the slide count', async () => {
    await save(dana, { add: into(S1), slides: [1, 2] })
    exec(`UPDATE carousel_export SET status = 'failed'`)
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'failed', slides: [] }])
    exec(`DELETE FROM carousel_export`)
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'failed', exportId: null }])
    // The export shown has two slides, so the pick of slide 3 has nothing to show.
    exec(`INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('e1', 'c1', 1, '4:5', 'ready')`)
    exec(`INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES ('e1', 0, 'k0', 1080, 1350), ('e1', 1, 'k1', 1080, 1350)`)
    expect(await madeCarousels(S1)).toMatchObject([{ state: 'ready', slides: [{ ordinal: 1 }] }])
  })

  it('shows in the style, its list card and the model’s references', async () => {
    await save(dana, { add: into(S1), slides: [1, 2] })
    ready()
    expect(await getStyle(dana, { styleId: S1 })).toMatchObject({ ok: true, style: { isEmpty: false, madeCarousels: [{ carouselId: 'c1' }] } })
    const listed = await listStyles(dana, {})
    const exportId = (rows(`SELECT id FROM carousel_export`)[0] as { id: string }).id
    expect(listed).toMatchObject({ styles: [{ id: S1, carouselCount: 1, fan: [{ kind: 'made', id: exportId, ordinal: 1 }], isEmpty: false }] })
    expect(await styleSnapshot('b1', S1)).toMatchObject({ references: [{ key: `k/${exportId}/1`, contentType: 'image/jpeg' }, { key: `k/${exportId}/2`, contentType: 'image/jpeg' }] })
  })
})

describe('carouselStyleLinks', () => {
  it('lists the styles that hold the carousel with their slides, for its owner only', async () => {
    await save(dana, { add: into(S1), slides: [0, 2] })
    expect(await carouselStyleLinks(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, links: [{ styleId: S1, slideOrdinals: [0, 2], addedAt: expect.any(Date) }] })
    expect(await carouselStyleLinks(eve, { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('removeMadeCarousel', () => {
  it('takes the carousel out of the style once, however often it is asked, and only for its owner', async () => {
    await save(dana, { add: into(S1) })
    expect(await removeMadeCarousel(eve, { styleId: S1, carouselId: 'c1' })).toEqual({ ok: true })
    expect(link()).toHaveLength(1)
    expect(await removeMadeCarousel(dana, { styleId: S1, carouselId: 'c1' })).toEqual({ ok: true })
    expect(await removeMadeCarousel(dana, { styleId: S1, carouselId: 'c1' })).toEqual({ ok: true })
    expect(link()).toEqual([])
    expect(rows(`SELECT count(*) AS n FROM carousel_export`)).toEqual([{ n: 1 }])
  })
})
