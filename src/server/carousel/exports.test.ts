import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultTextLayer, fittedImage, fullBleedImage, type CarouselDoc } from '#/lib/carousel-doc'
import { boardSql, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
// Browser Run is faked at the browser module's boundary: each page's JPEG names its URL.
const fake = vi.hoisted(() => ({ sessions: [] as { urls: string[]; size: { width: number; height: number } }[], fail: false }))
vi.mock('./browser', () => ({
  screenshotPages: async (urls: string[], size: { width: number; height: number }) => {
    fake.sessions.push({ urls, size })
    if (fake.fail) throw new Error('the page never set data-ready')
    return urls.map((url) => new TextEncoder().encode(`jpeg of ${url}`))
  },
}))

const { applyCarouselOps, deleteCarousel, writeDraft } = await import('./carousels')
const { exportCarousel, exportImage, exportZip, getExport } = await import('./exports')
const { renderPhotoKey, renderSlide, renderToken } = await import('./render')
const { uploadPhoto } = await import('./photos')
const { ExportWorkflow } = await import('./export-workflow')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const runs: string[] = []
const stopped: string[] = []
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
    get: async (id: string) => ({ terminate: async () => void stopped.push(id) }),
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

/** Runs the Workflow inline: each step once, retries not simulated. */
function runWorkflow(exportId: string) {
  const step = { do: async (_name: string, ...args: unknown[]) => (args.at(-1) as () => Promise<unknown>)() }
  return new ExportWorkflow({} as never, {} as never).run({ payload: { exportId } } as never, step as never)
}

const draft: CarouselDoc = {
  v: 1,
  title: 'Week in the Bay: São Paulo!',
  aspect: '4:5',
  slides: [
    {
      id: 'sl_slide0001',
      layers: [
        fullBleedImage('ph_frame0001', '4:5', 'ly_photo0001'),
        defaultTextLayer({ id: 'ly_text0001', text: 'Hook' }),
        { id: 'ly_html0001', type: 'html', x: 0.1, y: 0.1, w: 0.4, h: 0.4, rotation: 0, opacity: 1, name: 'Card', html: '<img src="photo:ph_frame0002" />' },
      ],
    },
    { id: 'sl_slide0002', layers: [fullBleedImage('ph_frame0002', '4:5', 'ly_photo0002')] },
  ],
}

async function exported(actor = dana, revision?: number) {
  const result = await exportCarousel(actor, { carouselId: 'c1', revision })
  if (!result.ok) throw new Error(result.error)
  return result.export
}

const setText = (text: string) =>
  applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text } }] })

/** The render route's query for a slide, as Browser Run opens it. */
const queryOf = (url: string) => Object.fromEntries(new URL(url).searchParams) as { revision: string; slide: string; token: string }

beforeEach(async () => {
  Object.assign(fake, { sessions: [], fail: false })
  runs.length = 0
  stopped.length = 0
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 2000);
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    ${boardSql('bd2', 'b2', 'p2', 'u2')}
    INSERT INTO photo (id, board_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'bd1', 'b1', 'frame', 1000, 'k1', 1080, 1920),
      ('ph_frame0002', 'bd1', 'b1', 'frame', 2000, 'k2', 1080, 1920),
      ('ph_other0001', 'bd2', 'b2', 'frame', 1000, 'k3', 1080, 1920);
    INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'generating');
  `)
  await writeDraft('c1', 1, { doc: draft, model: 'claude-sonnet-5-5' })
})

describe('exportCarousel and the EXPORT Workflow', () => {
  it('renders every slide in one browser session at the export size, then zips them in order', async () => {
    const started = await exported()
    expect(started).toMatchObject({ carouselId: 'c1', revision: 1, aspect: '4:5', status: 'rendering', images: [], zipUrl: null })
    expect(runs).toEqual([started.id])

    expect(await runWorkflow(started.id)).toEqual({ status: 'ready' })
    expect(fake.sessions).toHaveLength(1)
    const [{ urls, size }] = fake.sessions
    expect(size).toEqual({ width: 1080, height: 1350 })
    expect(urls.map((url) => url.replace(/token=[^&]+/, 'token=T'))).toEqual([
      'http://localhost:3100/render/carousels/c1?revision=1&slide=0&token=T',
      'http://localhost:3100/render/carousels/c1?revision=1&slide=1&token=T',
    ])

    const ready = await getExport(dana, { exportId: started.id })
    expect(ready).toMatchObject({
      ok: true,
      export: {
        status: 'ready',
        errorCode: null,
        zipUrl: `/api/exports/${started.id}/zip`,
        images: [
          { ordinal: 0, url: `/api/exports/${started.id}/images/0`, width: 1080, height: 1350 },
          { ordinal: 1, url: `/api/exports/${started.id}/images/1`, width: 1080, height: 1350 },
        ],
      },
    })
    const prefix = `brands/b1/boards/bd1/carousels/c1/exports/${started.id}`
    expect(await exportImage(dana, { exportId: started.id, ordinal: '1' })).toEqual({ ok: true, key: `${prefix}/02.jpg`, contentType: 'image/jpeg' })
    expect(await exportZip(dana, { exportId: started.id })).toEqual({ ok: true, key: `${prefix}/carousel.zip`, contentType: 'application/zip', filename: 'Week in the Bay São Paulo.zip' })

    const dir = mkdtempSync(join(tmpdir(), 'glendy-export-'))
    writeFileSync(join(dir, 'export.zip'), bucket.get(`${prefix}/carousel.zip`) ?? new Uint8Array())
    expect(execFileSync('unzip', ['-Z1', join(dir, 'export.zip')], { encoding: 'utf8' }).trim().split('\n')).toEqual(['01.jpg', '02.jpg'])
    execFileSync('unzip', ['-q', join(dir, 'export.zip'), '-d', join(dir, 'out')])
    expect(readFileSync(join(dir, 'out', '01.jpg'), 'utf8')).toBe(`jpeg of ${urls[0]}`)
    expect(readFileSync(join(dir, 'out', '02.jpg'), 'utf8')).toBe(`jpeg of ${urls[1]}`)
  })

  it('exports a revision once: a double click or a retry returns the same export, and a new revision exports anew', async () => {
    const [a, b] = await Promise.all([exported(), exported()])
    expect(b.id).toBe(a.id)
    expect(await exported(dana, 1)).toMatchObject({ id: a.id })
    expect(runs).toEqual([a.id])
    expect(rows(`SELECT revision, status FROM carousel_export`)).toEqual([{ revision: 1, status: 'rendering' }])
    expect([...bucket.keys()].filter((k) => k.endsWith('doc.json'))).toEqual([`brands/b1/boards/bd1/carousels/c1/exports/${a.id}/doc.json`])

    await setText('Edited')
    const next = await exported()
    expect(next).toMatchObject({ revision: 2 })
    expect(next.id).not.toBe(a.id)
    // An old revision that was exported comes back; only the latest document is stored, so any other exports the latest.
    expect(await exported(dana, 1)).toMatchObject({ id: a.id, revision: 1 })
    await setText('Edited again')
    expect(await exported(dana, 2)).toMatchObject({ id: next.id })
    expect(await exported(dana, 1)).toMatchObject({ id: a.id })
    expect(rows(`SELECT revision FROM carousel_export ORDER BY revision`)).toEqual([{ revision: 1 }, { revision: 2 }])
  })

  it('renders the slides as they were at the exported revision, even when the creator edits meanwhile', async () => {
    const started = await exported()
    await setText('Changed after export')
    await runWorkflow(started.id)
    const [first] = fake.sessions[0].urls
    const rendered = await renderSlide({ carouselId: 'c1', ...queryOf(first) })
    expect(rendered).toMatchObject({ ok: true, aspect: '4:5', width: 1080, height: 1350, slide: { id: 'sl_slide0001', layers: [{ type: 'image' }, { text: 'Hook' }, { name: 'Card' }] } })
    if (!rendered.ok) throw new Error(rendered.error)
    const { revision, token } = queryOf(first)
    const query = new URLSearchParams({ revision, token })
    expect(rendered.photos).toEqual({ ph_frame0001: `/api/render/c1/photos/ph_frame0001?${query}`, ph_frame0002: `/api/render/c1/photos/ph_frame0002?${query}` })
    expect(await renderPhotoKey({ carouselId: 'c1', photoId: 'ph_frame0001', revision, token })).toEqual({ ok: true, key: 'k1', contentType: 'image/jpeg' })
    expect(await renderPhotoKey({ carouselId: 'c1', photoId: 'ph_frame0002', revision, token })).toEqual({ ok: true, key: 'k2', contentType: 'image/jpeg' })
  })

  it("renders a slide with an uploaded photo as an image layer over its background, served in the upload's own type", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 0, 0, 0, 1, 0, 8, 6, 0, 0, 0])
    const uploaded = await uploadPhoto(dana, { boardId: 'bd1', photoId: 'ph_upload0001', contentType: 'image/png', bytes: png })
    if (!uploaded.ok) throw new Error(uploaded.error)
    const layer = fittedImage(uploaded.photo.id, uploaded.photo, '4:5', 'ly_upload001')
    expect(layer).toMatchObject({ x: 0.1, w: 0.8, h: 0.4, y: 0.34 })
    expect(await applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'layer.add', slideId: 'sl_slide0001', layer }] })).toMatchObject({ ok: true })

    const started = await exported()
    await runWorkflow(started.id)
    const [first] = fake.sessions[0].urls
    const rendered = await renderSlide({ carouselId: 'c1', ...queryOf(first) })
    if (!rendered.ok) throw new Error(rendered.error)
    expect(rendered.slide.layers.map((l) => l.id)).toEqual(['ly_photo0001', 'ly_text0001', 'ly_html0001', 'ly_upload001'])
    const { revision, token } = queryOf(first)
    expect(rendered.photos.ph_upload0001).toBe(`/api/render/c1/photos/ph_upload0001?${new URLSearchParams({ revision, token })}`)
    expect(await renderPhotoKey({ carouselId: 'c1', photoId: 'ph_upload0001', revision, token })).toEqual({
      ok: true,
      key: 'brands/b1/boards/bd1/photos/ph_upload0001.png',
      contentType: 'image/png',
    })
  })

  it('fails with render_failed when a slide will not render, and a new request starts over', async () => {
    fake.fail = true
    const started = await exported()
    expect(await runWorkflow(started.id)).toEqual({ status: 'failed', errorCode: 'render_failed' })
    expect(await getExport(dana, { exportId: started.id })).toMatchObject({ ok: true, export: { status: 'failed', errorCode: 'render_failed', images: [], zipUrl: null } })
    expect(await exportZip(dana, { exportId: started.id })).toEqual({ ok: false, error: 'not_found' })

    fake.fail = false
    const retried = await exported()
    expect(retried).toMatchObject({ revision: 1, status: 'rendering' })
    expect(retried.id).not.toBe(started.id)
    expect([...bucket.keys()].filter((k) => k.includes(started.id))).toEqual([])
    expect(await runWorkflow(retried.id)).toEqual({ status: 'ready' })
    expect(await runWorkflow(started.id)).toEqual({ status: 'skipped' })
  })

  it("marks only the brand's first ready export as the first", async () => {
    const one = await exported()
    expect(one.first).toBe(false)
    await runWorkflow(one.id)
    await setText('Edited')
    const two = await exported()
    await runWorkflow(two.id)
    const firsts = async () => Promise.all([one, two].map(async (e) => ((r) => r.ok && r.export.first)(await getExport(dana, { exportId: e.id }))))
    expect(await firsts()).toEqual([true, false])
    // Same second, so insertion order decides, not the id.
    harness.current.sqlite.exec(`UPDATE carousel_export SET finished_at = (SELECT max(finished_at) FROM carousel_export)`)
    expect(await firsts()).toEqual([true, false])
  })

  it('removes the files of an export whose carousel was deleted while it rendered', async () => {
    const started = await exported()
    const step = { do: async (name: string, ...args: unknown[]) => {
      if (name === 'finish') await deleteCarousel(dana, { carouselId: 'c1' })
      return (args.at(-1) as () => Promise<unknown>)()
    } }
    await new ExportWorkflow({} as never, {} as never).run({ payload: { exportId: started.id } } as never, step as never)
    expect([...bucket.keys()]).toEqual([])
    // The delete also stops the export's run, which this inline run outlives.
    expect(stopped).toEqual([started.id])
  })

  it('serves an export and its render only to its owner or a valid render token', async () => {
    const started = await exported()
    await runWorkflow(started.id)
    expect(await exportCarousel(eve, { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await getExport(eve, { exportId: started.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await exportImage(eve, { exportId: started.id, ordinal: 0 })).toEqual({ ok: false, error: 'not_found' })
    expect(await exportImage(dana, { exportId: started.id, ordinal: 2 })).toEqual({ ok: false, error: 'not_found' })
    expect(await exportZip(eve, { exportId: started.id })).toEqual({ ok: false, error: 'not_found' })

    const token = await renderToken('c1', 1)
    expect(await renderSlide({ carouselId: 'c1', revision: 1, slide: 1, token })).toMatchObject({ ok: true, slide: { id: 'sl_slide0002' } })
    expect(await renderSlide({ carouselId: 'c1', revision: 1, slide: 2, token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSlide({ carouselId: 'c1', revision: 2, slide: 0, token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSlide({ carouselId: 'c1', revision: 1, slide: 0, token: `${token}x` })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSlide({ carouselId: 'c1', revision: 1, slide: 0, token: await renderToken('c1', 1, Date.now() - 16 * 60_000) })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderPhotoKey({ carouselId: 'c1', photoId: 'ph_other0001', revision: 1, token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderPhotoKey({ carouselId: 'c1', photoId: 'ph_frame0001', revision: 2, token })).toEqual({ ok: false, error: 'not_found' })
  })
})
