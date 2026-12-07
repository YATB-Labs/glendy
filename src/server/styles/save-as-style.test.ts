import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fullBleedImage, type CarouselDoc } from '#/lib/carousel-doc'
import { boardSql, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
// Browser Run is faked at the browser module's boundary: each page's JPEG names its URL.
vi.mock('#/server/carousel/browser', () => ({
  screenshotPages: async (urls: string[]) => urls.map((url) => new TextEncoder().encode(`jpeg of ${url}`)),
}))

const { deleteCarousel, writeDraft } = await import('#/server/carousel/carousels')
const { exportCarousel, getExport } = await import('#/server/carousel/exports')
const { ExportWorkflow } = await import('#/server/carousel/export-workflow')
const { createStyle, getStyle } = await import('./styles')
const { copyToStyle, saveAsStyle } = await import('./save-as-style')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const runs: string[] = []
const bucket = new Map<string, Uint8Array>()
const bytes = (body: Uint8Array | string) => (typeof body === 'string' ? new TextEncoder().encode(body) : body)
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
  EXPORT: {
    create: async ({ id }: { id: string }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
    },
    get: async () => ({ terminate: async () => {} }),
  },
  CAROUSEL: { get: async () => ({ terminate: async () => {} }) },
  MEDIA: {
    put: async (key: string, body: Uint8Array | string) => void bucket.set(key, bytes(body)),
    get: async (key: string) => {
      const body = bucket.get(key)
      return body ? { arrayBuffer: async () => body.slice().buffer, json: async () => JSON.parse(new TextDecoder().decode(body)) } : null
    },
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/** Runs the EXPORT Workflow inline: each step once. */
const runWorkflow = (exportId: string) =>
  new ExportWorkflow({} as never, {} as never).run(
    { payload: { exportId } } as never,
    { do: async (_name: string, ...args: unknown[]) => (args.at(-1) as () => Promise<unknown>)() } as never,
  )

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NEW = uuid(1)
const OLD = uuid(2)

const doc: CarouselDoc = {
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [fullBleedImage('ph_frame0001', '4:5', 'ly_photo0001')] },
    { id: 'sl_slide0002', layers: [fullBleedImage('ph_frame0002', '4:5', 'ly_photo0002')] },
  ],
}

const saveNew = (actor = dana) => saveAsStyle(actor, { carouselId: 'c1', target: { kind: 'new', styleId: NEW, title: 'From my carousel' } })
const saveTo = (styleId: string, actor = dana) => saveAsStyle(actor, { carouselId: 'c1', target: { kind: 'existing', styleId } })

async function saved(result: Awaited<ReturnType<typeof saveAsStyle>>) {
  if (!result.ok) throw new Error(result.error)
  return result
}

const styleImages = (styleId: string) =>
  rows(`SELECT ordinal, r2_key, source_carousel_id, file_name, width, height FROM carousel_style_image WHERE style_id = '${styleId}' ORDER BY ordinal`)

/** Fills a style with `n` uploaded images. */
function fill(styleId: string, n: number) {
  for (let i = 0; i < n; i++) {
    harness.current.sqlite.exec(`INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
      VALUES ('${styleId}-up${i}', '${styleId}', ${i}, 'brands/b1/styles/${styleId}/up${i}', 'up.png', 'image/png', 10, 1080, 1350)`)
  }
}

const key = (styleId: string, i: number) => `brands/b1/styles/${styleId}/from-c1-r1-${i}`

beforeEach(async () => {
  runs.length = 0
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000);
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    INSERT INTO photo (id, board_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'bd1', 'b1', 'frame', 1000, 'k1', 1080, 1920),
      ('ph_frame0002', 'bd1', 'b1', 'frame', 2000, 'k2', 1080, 1920);
    INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'generating');
  `)
  await writeDraft('c1', 1, { doc, model: 'claude-sonnet-5-5' })
  expect((await createStyle(dana, { id: OLD, title: 'Cozy' })).ok).toBe(true)
})

describe('saveAsStyle', () => {
  it('saves the slides as a new style: the export renders them, then its Workflow copies them in order', async () => {
    const started = await saved(await saveNew())
    expect(started).toMatchObject({ styleId: NEW, export: { status: 'rendering', style: { id: NEW, added: null } } })
    expect(await getStyle(dana, { styleId: NEW })).toMatchObject({ ok: true, style: { title: 'From my carousel', images: [] } })

    expect(await runWorkflow(started.export.id)).toEqual({ status: 'ready' })
    expect(await getExport(dana, { exportId: started.export.id })).toMatchObject({ ok: true, export: { status: 'ready', style: { id: NEW, added: 2 } } })
    expect(styleImages(NEW)).toEqual([
      { ordinal: 0, r2_key: key(NEW, 0), source_carousel_id: 'c1', file_name: 'slide-01.jpg', width: 1080, height: 1350 },
      { ordinal: 1, r2_key: key(NEW, 1), source_carousel_id: 'c1', file_name: 'slide-02.jpg', width: 1080, height: 1350 },
    ])
    // The style's copy is the export's JPEG, under the style's own prefix.
    const exported = `brands/b1/boards/bd1/carousels/c1/exports/${started.export.id}/02.jpg`
    expect(bucket.get(key(NEW, 1))).toEqual(bucket.get(exported))
  })

  it('adds to an existing style at once when the revision is already exported, after its own images', async () => {
    fill(OLD, 3)
    const exported = await exportCarousel(dana, { carouselId: 'c1' })
    if (!exported.ok) throw new Error(exported.error)
    await runWorkflow(exported.export.id)

    const done = await saved(await saveTo(OLD))
    expect(done.export).toMatchObject({ id: exported.export.id, status: 'ready', style: { id: OLD, added: 2 } })
    expect(runs).toEqual([exported.export.id])
    expect(styleImages(OLD).slice(3)).toMatchObject([
      { ordinal: 3, r2_key: key(OLD, 0), source_carousel_id: 'c1' },
      { ordinal: 4, r2_key: key(OLD, 1), source_carousel_id: 'c1' },
    ])
  })

  it('adds slides in order until the style holds 20, and adds nothing to a full style', async () => {
    fill(OLD, 19)
    const partial = await saved(await saveTo(OLD))
    await runWorkflow(partial.export.id)
    expect(await getExport(dana, { exportId: partial.export.id })).toMatchObject({ ok: true, export: { images: [{}, {}], style: { added: 1 } } })
    expect(styleImages(OLD).slice(19)).toMatchObject([{ ordinal: 19, r2_key: key(OLD, 0) }])
    expect(bucket.has(key(OLD, 1))).toBe(false)

    const FULL = uuid(3)
    expect((await createStyle(dana, { id: FULL })).ok).toBe(true)
    fill(FULL, 20)
    // The export is ready, so the copy runs at once.
    const full = await saved(await saveTo(FULL))
    expect(full.export).toMatchObject({ id: partial.export.id, status: 'ready', style: { id: FULL, added: 0 } })
    expect(styleImages(FULL)).toHaveLength(20)
    expect(styleImages(FULL).every((r) => r.source_carousel_id === null)).toBe(true)
  })

  it('is safe to retry: one style, one image per slide, the same keys', async () => {
    const [a, b] = await Promise.all([saveNew(), saveNew()])
    const first = await saved(a)
    expect((await saved(b)).export.id).toBe(first.export.id)
    await runWorkflow(first.export.id)
    // A retried Workflow step, and the creator saving again.
    await copyToStyle(first.export.id)
    expect(await saveNew()).toMatchObject({ ok: true, export: { style: { id: NEW, added: 2 } } })

    expect(rows(`SELECT count(*) AS n FROM carousel_style WHERE id = '${NEW}'`)).toEqual([{ n: 1 }])
    expect(styleImages(NEW).map((r) => r.r2_key)).toEqual([key(NEW, 0), key(NEW, 1)])
    expect([...bucket.keys()].filter((k) => k.includes(`/styles/${NEW}/`))).toEqual([key(NEW, 0), key(NEW, 1)])
  })

  it('a save to another style while the revision renders does not take the slides from the first', async () => {
    const first = await saved(await saveNew())
    await saved(await saveTo(OLD))
    await runWorkflow(first.export.id)
    // The Workflow copied into the style the export records last; saving again copies into the first one too.
    expect(await saveNew()).toMatchObject({ ok: true, styleId: NEW, added: 2 })
    expect(styleImages(NEW).map((r) => r.r2_key)).toEqual([key(NEW, 0), key(NEW, 1)])
    expect(styleImages(OLD).map((r) => r.r2_key)).toEqual([key(OLD, 0), key(OLD, 1)])
  })

  it('keeps the saved images when the carousel is deleted, without their source', async () => {
    const started = await saved(await saveTo(OLD))
    await runWorkflow(started.export.id)
    await deleteCarousel(dana, { carouselId: 'c1' })
    expect(styleImages(OLD)).toMatchObject([
      { r2_key: key(OLD, 0), source_carousel_id: null },
      { r2_key: key(OLD, 1), source_carousel_id: null },
    ])
    expect(bucket.has(key(OLD, 0))).toBe(true)
  })

  it("refuses another user's carousel or style, and starts nothing", async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel_style (id, brand_id, created_by_user_id, title) VALUES ('eve-style', 'b2', 'u2', 'Eve')`)
    expect(await saveNew(eve)).toEqual({ ok: false, error: 'not_found' })
    expect(await saveTo(OLD, eve)).toEqual({ ok: false, error: 'not_found' })
    expect(await saveTo('eve-style')).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT id FROM carousel_style ORDER BY id`)).toEqual([{ id: OLD }, { id: 'eve-style' }])
    expect(rows(`SELECT id FROM carousel_export`)).toEqual([])
  })
})
