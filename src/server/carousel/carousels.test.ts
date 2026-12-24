import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftPlan } from '#/lib/carousel'
import { defaultTextLayer, photoLayer, type CarouselDoc, type Op } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const {
  applyCarouselOps,
  carouselForRun,
  createScratchCarousel,
  deleteCarousel,
  duplicateCarousel,
  failCarousel,
  generateCarousel,
  getCarousel,
  listCarouselRevisions,
  listCarousels,
  patchProgress,
  planCarousel,
  redoCarousel,
  saveProgress,
  sanitizeOp,
  undoCarousel,
  writeDraft,
} = await import('./carousels')
const { styleReferences } = await import('./analysis')
const { listConversions } = await import('./conversions')
const { getCarouselEditor } = await import('./editor')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const bucket = new Set<string>()
const sizes = new Map<string, number>()
const started: string[] = []
Object.assign(env, {
  CAROUSEL: {
    get: async () => ({ terminate: async () => {} }),
    create: async ({ id }: { id: string }) => void started.push(id),
  },
  MEDIA: {
    head: async (key: string) => (sizes.has(key) ? { size: sizes.get(key) } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string[]) => keys.forEach((k) => bucket.delete(k)),
  },
})

const draft: CarouselDoc = {
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })] },
    { id: 'sl_slide0002', layers: [] },
  ],
}

const edit = (actor: { userId: string }, ...ops: Op[]) => applyCarouselOps(actor, { carouselId: 'c1', batchId: crypto.randomUUID(), ops })
const docOf = async () => {
  const result = await getCarousel(dana, { carouselId: 'c1' })
  if (!result.ok) throw new Error(result.error)
  return { revision: result.carousel.revision, doc: result.doc }
}
// Eve stands in for a second actor on Dana's carousel, as an agent will later.
const asEve = async <T>(run: () => Promise<T>) => {
  harness.current.sqlite.exec(`UPDATE brand SET owner_user_id = 'u2' WHERE id = 'b1'`)
  try {
    return await run()
  } finally {
    harness.current.sqlite.exec(`UPDATE brand SET owner_user_id = 'u1' WHERE id = 'b1'`)
  }
}

// Holds every write batch for a macrotask, so concurrent requests both read the same revision before either writes.
const slowBatches = () => {
  const { db } = harness.current
  const batch = db.batch.bind(db)
  db.batch = async (queries) => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    return batch(queries)
  }
}

beforeEach(async () => {
  bucket.clear()
  sizes.clear()
  started.length = 0
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 2000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
      ('vc1', 'b1', 'p1', 'u1', 'ready'), ('vc2', 'b2', 'p2', 'u2', 'ready');
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'vc1', 'b1', 'frame', 1000, 'k1', 1080, 1920),
      ('ph_frame0002', 'vc1', 'b1', 'frame', 2000, 'k2', 1080, 1920),
      ('ph_frame0003', 'vc1', 'b1', 'frame', 3000, 'k3', 1080, 1920),
      ('ph_other0001', 'vc2', 'b2', 'frame', 1000, 'k4', 1080, 1920);
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source, duration_ms)
      VALUES ('v1', 'p1', 'video', 0, 'k/video', 'video/mp4', 9, 'apify', 48000);
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, created_at) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating', 1000);
  `)
  expect(await writeDraft('c1', 1, { doc: draft, model: 'claude-sonnet-5-5' })).toBe(true)
})

describe('writeDraft', () => {
  it('saves the draft once as revision 1 by the system actor', async () => {
    expect(await writeDraft('c1', 1, { doc: { ...draft, title: 'Again' }, model: 'm' })).toBe(false)
    expect(await docOf()).toEqual({ revision: 1, doc: draft })
    expect(rows(`SELECT status, title, model FROM carousel`)).toEqual([{ status: 'draft', title: 'Week in the Bay', model: 'claude-sonnet-5-5' }])
    expect(rows(`SELECT revision, actor_via, actor_user_id, ops FROM carousel_revision`)).toEqual([{ revision: 1, actor_via: 'system', actor_user_id: 'u1', ops: '[]' }])
  })

  it('ignores a stale attempt', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating', 2)`)
    expect(await writeDraft('c2', 1, { doc: draft, model: 'm' })).toBe(false)
    expect(rows(`SELECT status, revision FROM carousel WHERE id = 'c2'`)).toEqual([{ status: 'generating', revision: 0 }])
  })
})

const plan: DraftPlan = {
  title: 'Week',
  look: {
    displayFont: 'Anton',
    bodyFont: 'Inter',
    sizes: { headline: 120, subhead: 64, body: 40, label: 28 },
    colors: { background: '#000000', text: '#ffffff', muted: '#a1a1aa', accent: '#548cff', highlight: '#facc15' },
    margin: 72,
    background: 'Flat black.',
    decoration: 'None.',
  },
  slides: [
    { idea: 'Hook', layout: 'big statement', content: ['Hook'] },
    { idea: 'Two', layout: 'list', content: ['One', 'Two'] },
  ],
}
const outlined = { aspect: '4:5', plan } as const

describe('progress', () => {
  it('shows how far a draft has come, for this attempt only, and clears when the draft saves', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating', 2)`)
    const progress = () => getCarousel(dana, { carouselId: 'c2' }).then((r) => r.ok && r.carousel.progress)
    const [first, second] = draft.slides
    await saveProgress('c2', 2, { ...outlined, slides: [first, null], slideStatus: ['designing', 'queued'] })
    await saveProgress('c2', 1, { ...outlined, slides: [first, second], slideStatus: ['done', 'designing'] })
    await patchProgress('c2', 1, { slides: { 1: second } })
    expect(await progress()).toMatchObject({ plan, slides: [first, null], slideStatus: ['designing', 'queued'] })
    expect(await writeDraft('c2', 2, { doc: draft, model: 'm' })).toBe(true)
    expect(await progress()).toBe(null)
  })

  it('writes one slide and its status alone, so two writers of different slides both keep their slide', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating', 1)`)
    const [first, second] = draft.slides
    await saveProgress('c2', 1, { ...outlined, slides: [null, null, null], slideStatus: ['queued', 'queued', 'queued'] })
    await Promise.all([
      patchProgress('c2', 1, { slides: { 0: first }, slideStatus: { 0: 'designing' } }),
      patchProgress('c2', 1, { slides: { 2: second }, slideStatus: { 2: 'checking' } }),
    ])
    const progress = await getCarousel(dana, { carouselId: 'c2' }).then((r) => r.ok && r.carousel.progress)
    expect(progress).toMatchObject({ plan, slides: [first, null, second], slideStatus: ['designing', 'queued', 'checking'] })
  })
})

describe("generateCarousel's message", () => {
  const request = (id: string) => JSON.parse(String((rows(`SELECT content FROM carousel_message WHERE conversation_id = 'draft-${id}' AND seq = 0`)[0] as { content: string }).content))[0].content[0].content
  const generate = async (message?: string) => {
    const result = await generateCarousel(dana, { conversionId: 'vc1', ...(message && { message }) })
    if (!result.ok) throw new Error(result.error)
    return result.carousel.id
  }

  it("opens the draft conversation with the creator's message, else the conversion's, else the default request", async () => {
    const asked = await generate('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(request(asked)).toBe('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(started).toEqual([`${asked}-1`])
    expect(await carouselForRun(asked, 1)).toEqual(expect.objectContaining({ brandId: 'b1', durationMs: 48000 }))
    harness.current.sqlite.exec(`UPDATE video_conversion SET message = 'In my style, Bold.' WHERE id = 'vc1'`)
    expect(request(await generate())).toBe('In my style, Bold.')
    harness.current.sqlite.exec(`UPDATE video_conversion SET message = NULL WHERE id = 'vc1'`)
    expect(request(await generate())).toBe('Turn this video into an Instagram carousel.')
  })

  it('keeps the message through a retry', async () => {
    const id = await generate('Make it punchy.')
    await failCarousel(id, 1, 'script_failed', null)
    expect(await generateCarousel(dana, { carouselId: id })).toMatchObject({ ok: true, carousel: { attempt: 2 } })
    expect(request(id)).toBe('Make it punchy.')
    expect(rows(`SELECT count(*) AS n FROM carousel_conversation WHERE carousel_id = '${id}'`)).toEqual([{ n: 1 }])
  })
})

describe('styleReferences', () => {
  const MB = 1024 * 1024
  const ref = (key: string) => ({ key, contentType: 'image/jpeg', reference: { kind: 'image' as const, imageId: key } })
  const style = (keys: string[]) => ({ id: 's', title: 'T', instructions: '', references: keys.map(ref) })

  it('keeps references in order, skipping what is gone from R2 or too big for one image', async () => {
    sizes.set('a', 1000)
    sizes.set('big', 4 * MB)
    sizes.set('c', 2000)
    expect(await styleReferences(style(['a', 'gone', 'big', 'c']))).toEqual([ref('a'), ref('c')])
  })

  it('stops adding references when the request would pass 15 MB', async () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f']
    for (const k of keys) sizes.set(k, 3 * MB)
    expect(await styleReferences(style(keys))).toHaveLength(5)
  })

  it('reads the first 20 references, which one draft request carries', async () => {
    const keys = Array.from({ length: 25 }, (_, i) => `k${i}`)
    for (const k of keys) sizes.set(k, 1000)
    expect(await styleReferences(style(keys))).toEqual(keys.slice(0, 20).map(ref))
  })
})

describe('applyCarouselOps', () => {
  it('applies a batch as the next revision and returns the whole document', async () => {
    const result = await edit(dana, { op: 'doc.setTitle', title: 'Bay week' }, { op: 'slide.move', slideId: 'sl_slide0002', toIndex: 0 })
    expect(result).toMatchObject({ ok: true, revision: 2, doc: { title: 'Bay week', slides: [{ id: 'sl_slide0002' }, { id: 'sl_slide0001' }] } })
    expect(await docOf()).toMatchObject({ revision: 2, doc: { title: 'Bay week' } })
    expect(rows(`SELECT title FROM carousel`)).toEqual([{ title: 'Bay week' }])
  })

  it('applies a retried batch once, even when both requests race', async () => {
    const batch = { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'slide.add', after: null, slide: { ...draft.slides[1], id: 'sl_slide0003' } } as Op] }
    slowBatches()
    const [first, second] = await Promise.all([applyCarouselOps(dana, batch), applyCarouselOps(dana, batch)])
    expect(first).toMatchObject({ ok: true, revision: 2 })
    expect(second).toMatchObject({ ok: true, revision: 2 })
    expect(await applyCarouselOps(dana, batch)).toMatchObject({ ok: true, revision: 2 })
    expect((await docOf()).doc?.slides).toHaveLength(3)
    expect(rows(`SELECT revision FROM carousel_revision`)).toHaveLength(2)
  })

  it('lands a batch made against an older revision on the latest document when edits are disjoint', async () => {
    await edit(dana, { op: 'slide.move', slideId: 'sl_slide0002', toIndex: 0 })
    const stale = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      baseRevision: 1,
      ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'Still here' } }],
    })
    expect(stale).toMatchObject({ ok: true, revision: 3, doc: { slides: [{ id: 'sl_slide0002' }, { id: 'sl_slide0001', layers: [{ text: 'Still here' }] }] } })
  })

  it('rejects a stale save that would overwrite an intervening MCP edit, returning stale_revision and the latest doc', async () => {
    const mcpEdit = await applyCarouselOps({ ...dana, via: 'mcp' }, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'MCP updated headline' } }],
    })
    expect(mcpEdit).toMatchObject({ ok: true, revision: 2 })

    const stale = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      baseRevision: 1,
      ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'Stale editor headline' } }],
    })
    expect(stale).toMatchObject({
      ok: false,
      error: 'stale_revision',
      revision: 2,
      doc: { slides: [{ id: 'sl_slide0001', layers: [{ text: 'MCP updated headline' }] }, {}] },
    })
    // Database was not overwritten.
    expect(await docOf()).toMatchObject({
      revision: 2,
      doc: { slides: [{ id: 'sl_slide0001', layers: [{ text: 'MCP updated headline' }] }, {}] },
    })
  })

  it('still treats a retried batchId as idempotent even when baseRevision is now behind', async () => {
    const batchId = crypto.randomUUID()
    const first = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId,
      baseRevision: 1,
      ops: [{ op: 'doc.setTitle', title: 'Saved once' }],
    })
    expect(first).toMatchObject({ ok: true, revision: 2 })
    const retry = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId,
      baseRevision: 1,
      ops: [{ op: 'doc.setTitle', title: 'Saved once' }],
    })
    expect(retry).toMatchObject({ ok: true, revision: 2, doc: { title: 'Saved once' } })
  })

  it('ignores ownRevisions in the conflict check and rejects stale undoCarousel when baseRevision is behind', async () => {
    const first = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      baseRevision: 1,
      ops: [{ op: 'doc.setTitle', title: 'Tab edit 1' }],
    })
    expect(first).toMatchObject({ ok: true, revision: 2 })
    // Second queued batch from the same tab, still stamped baseRevision 1, lists ownRevisions: [2].
    const second = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      baseRevision: 1,
      ownRevisions: [2],
      ops: [{ op: 'doc.setTitle', title: 'Tab edit 2' }],
    })
    expect(second).toMatchObject({ ok: true, revision: 3, doc: { title: 'Tab edit 2' } })

    // MCP edits to revision 4; a stale editor at revision 3 pressing Undo gets stale_revision instead of undoing MCP.
    await applyCarouselOps({ ...dana, via: 'mcp' }, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      ops: [{ op: 'doc.setTitle', title: 'MCP title' }],
    })
    const staleUndo = await undoCarousel(dana, { carouselId: 'c1', baseRevision: 3 })
    expect(staleUndo).toMatchObject({ ok: false, error: 'stale_revision', revision: 4, doc: { title: 'MCP title' } })
  })

  it('lets two concurrent writers both land, one after the other', async () => {
    slowBatches()
    const [a, b] = await Promise.all([edit(dana, { op: 'doc.setTitle', title: 'Bay week' }), edit(dana, { op: 'doc.setAspect', aspect: '1:1' })])
    expect([a, b].map((r) => r.ok && r.revision).sort()).toEqual([2, 3])
    expect(await docOf()).toMatchObject({ revision: 3, doc: { title: 'Bay week', aspect: '1:1' } })
  })

  it('rejects the whole batch with the index and reason of the first bad op', async () => {
    const result = await edit(dana, { op: 'doc.setTitle', title: 'Lost' }, { op: 'layer.remove', slideId: 'sl_slide0002', layerId: 'ly_missing01' })
    expect(result).toEqual({ ok: false, error: 'invalid_op', index: 1, reason: 'layer_not_found' })
    expect(await docOf()).toEqual({ revision: 1, doc: draft })
  })

  it('accepts a photo layer only with a photo of the conversion, and swaps and zooms its photo', async () => {
    const framed = photoLayer({ photoId: 'ph_frame0003', mediaAspect: 9 / 16 }, '4:5')
    const add = (layer: typeof framed): Op => ({ op: 'layer.add', slideId: 'sl_slide0002', layer })
    expect(await edit(dana, { op: 'doc.setTitle', title: 'x' }, add({ ...framed, photoId: 'ph_other0001' }))).toEqual({ ok: false, error: 'invalid_op', index: 1, reason: 'photo_not_found' })
    const sneaky: Op = { op: 'slide.add', after: null, slide: { id: 'sl_slide0009', layers: [{ ...framed, photoId: 'ph_other0001' }] } }
    expect(await edit(dana, sneaky)).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    // An earlier op that fails on its own is the one reported.
    expect(await edit(dana, { op: 'slide.remove', slideId: 'sl_missing01' }, add({ ...framed, photoId: 'ph_other0001' }))).toMatchObject({ index: 0, reason: 'slide_not_found' })
    expect(await edit(dana, add(framed))).toMatchObject({ ok: true })
    const update = (patch: object): Op => ({ op: 'layer.update', slideId: 'sl_slide0002', layerId: framed.id, patch }) as Op
    expect(await edit(dana, update({ photoId: 'ph_other0001' }))).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    expect(await edit(dana, update({ photoId: 'ph_frame0001' }))).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ photoId: 'ph_frame0001' }] }] } })
    expect(await edit(dana, update({ crop: { zoom: 2, cx: 0.5, cy: 0.5 } }))).toMatchObject({ ok: true })
  })

  it('sanitizes the html layers an op adds, and accepts only photos of the conversion inside them', async () => {
    const card = (html: string) => ({ id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Card', html }) as const
    const shown = '<div style="color:#fff"><img src="photo:ph_frame0003" /></div>'
    const added = await edit(dana, { op: 'layer.add', slideId: 'sl_slide0002', layer: card(`${shown}<script>alert(1)</script><div onclick="x()" style="background:url(https://evil.co)"></div>`) })
    expect(added).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ html: `${shown}<div></div>` }] }] } })
    const [stored] = rows(`SELECT ops FROM carousel_revision WHERE revision = 2`) as { ops: string }[]
    expect(JSON.parse(stored.ops)[0].layer.html).toBe(`${shown}<div></div>`)
    const other = card('<img src="photo:ph_other0001" />')
    expect(await edit(dana, { op: 'layer.add', slideId: 'sl_slide0001', layer: { ...other, id: 'ly_html0002' } })).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    const slide = { id: 'sl_slide0009', layers: [{ ...other, id: 'ly_html0003' }] }
    expect(await edit(dana, { op: 'slide.add', after: null, slide })).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })

    const updated = await edit(dana, {
      op: 'layer.update',
      slideId: 'sl_slide0002',
      layerId: 'ly_html0001',
      patch: { html: '<div style="color:#000;background:url(https://evil.co)" onclick="alert(1)">Edited<script>alert(1)</script></div>' },
    })
    expect(updated).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ html: '<div style="color:#000">Edited</div>' }] }] } })
    const [storedUpdate] = rows(`SELECT ops FROM carousel_revision WHERE revision = 3`) as { ops: string }[]
    expect(JSON.parse(storedUpdate.ops)[0].patch.html).toBe('<div style="color:#000">Edited</div>')
    expect(
      await edit(dana, { op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_html0001', patch: { html: '<img src="photo:ph_other0001" />' } }),
    ).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ html: `${shown}<div></div>` }] }] } })
    expect(await redoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ html: '<div style="color:#000">Edited</div>' }] }] } })
  })

  it('validates pool photos and sanitizes draft markup before saving the revision', async () => {
    const framed = photoLayer({ photoId: 'ph_frame0003', mediaAspect: 1 }, '4:5')
    const html = '<div><img src="photo:ph_frame0003" /><script>x()</script></div>'
    const card = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Card', html } as const
    const add = (layers: CarouselDoc['slides'][number]['layers']): Op => ({ op: 'pool.add', slide: { id: 'sl_draft001', layers } })
    expect(await edit(dana, add([{ ...framed, photoId: 'ph_other0001' }]))).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    expect(await edit(dana, add([{ ...card, html: '<img src="photo:ph_other0001" />' }]))).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    const sanitized = '<div><img src="photo:ph_frame0003" /></div>'
    const result = await edit(dana, add([framed, card]))
    expect(result).toMatchObject({ ok: true, doc: { slides: draft.slides, board: { pool: [{ layers: [framed, { ...card, html: sanitized }] }] } } })
    const [stored] = rows('SELECT ops FROM carousel_revision WHERE revision = 2') as { ops: string }[]
    expect(JSON.parse(stored.ops)).toEqual([add([framed, { ...card, html: sanitized }])])
    const undone = await undoCarousel(dana, { carouselId: 'c1' })
    expect(undone).toMatchObject({ ok: true, doc: draft })
    expect(undone).not.toHaveProperty('doc.board')
  })

  it('replaces a slide as one undoable edit, sanitized, and sanitizing a slide twice changes nothing', async () => {
    const card = (html: string) => ({ id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Card', html }) as const
    const messy = '<div style="color:#fff;background:url(https://evil.co)"><img src="photo:ph_frame0003" /><svg viewBox="0 0 10 10"><linearGradient id="a"><stop offset="0" stop-color="red"/></linearGradient><rect fill="url(#a)" width="4" height="4"/></svg><script>x()</script></div>'
    const op: Op = { op: 'slide.replace', slideId: 'sl_slide0002', slide: { id: 'sl_slide0002', layers: [card(messy)] } }
    const once = sanitizeOp(op)
    expect(sanitizeOp(once)).toEqual(once)
    expect(await edit(dana, op)).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ html: expect.not.stringContaining('evil') }] }] } })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [] }] } })
    const other = card('<img src="photo:ph_other0001" />')
    expect(await edit(dana, { op: 'slide.replace', slideId: 'sl_slide0002', slide: { id: 'sl_slide0002', layers: [other] } })).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
  })

  it('refuses to edit a carousel that is still generating', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating')`)
    expect(await applyCarouselOps(dana, { carouselId: 'c2', batchId: crypto.randomUUID(), ops: [{ op: 'doc.setTitle', title: 'x' }] })).toEqual({ ok: false, error: 'not_draft' })
  })
})

describe('undo and redo', () => {
  it("undoes and redoes the actor's own changes, never another actor's", async () => {
    await edit(dana, { op: 'doc.setTitle', title: 'Bay week' })
    await asEve(() => edit(eve, { op: 'doc.setAspect', aspect: '9:16' }))

    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, revision: 4, doc: { title: 'Week in the Bay', aspect: '9:16' } })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'nothing_to_undo' })
    expect(await redoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, revision: 5, doc: { title: 'Bay week', aspect: '9:16' } })
    expect(await redoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'nothing_to_redo' })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, revision: 6, doc: { title: 'Week in the Bay' } })
    expect(await asEve(() => undoCarousel(eve, { carouselId: 'c1' }))).toMatchObject({ ok: true, revision: 7, doc: { title: 'Week in the Bay', aspect: '4:5' } })
    expect(rows(`SELECT revision, undoes FROM carousel_revision WHERE undoes IS NOT NULL`)).toEqual([
      { revision: 4, undoes: 2 },
      { revision: 5, undoes: 4 },
      { revision: 6, undoes: 5 },
      { revision: 7, undoes: 3 },
    ])
  })

  it('undoes and redoes a change to 16:9', async () => {
    expect(await edit(dana, { op: 'doc.setAspect', aspect: '16:9' })).toMatchObject({ ok: true })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: draft })
    expect(await redoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { ...draft, aspect: '16:9' } })
  })

  it('clears redo when the actor makes a new change', async () => {
    await edit(dana, { op: 'doc.setTitle', title: 'Bay week' })
    await undoCarousel(dana, { carouselId: 'c1' })
    await edit(dana, { op: 'doc.setAspect', aspect: '1:1' })
    expect(await redoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'nothing_to_redo' })
  })

  it("undoes another actor's batch by its revision, once", async () => {
    await asEve(() => edit(eve, { op: 'doc.setAspect', aspect: '9:16' }, { op: 'doc.setTitle', title: 'Agent title' }))
    await edit(dana, { op: 'slide.move', slideId: 'sl_slide0002', toIndex: 0 })
    expect(await undoCarousel(dana, { carouselId: 'c1', revision: 2 })).toMatchObject({
      ok: true,
      revision: 4,
      doc: { title: 'Week in the Bay', aspect: '4:5', slides: [{ id: 'sl_slide0002' }, { id: 'sl_slide0001' }] },
    })
    expect(await undoCarousel(dana, { carouselId: 'c1', revision: 2 })).toEqual({ ok: false, error: 'nothing_to_undo' })
    expect(await asEve(() => undoCarousel(eve, { carouselId: 'c1' }))).toEqual({ ok: false, error: 'nothing_to_undo' })
  })

  it('reports a conflict when the change is gone, and moves past it', async () => {
    await edit(dana, { op: 'doc.setTitle', title: 'Bay week' })
    await edit(dana, { op: 'layer.add', slideId: 'sl_slide0002', layer: defaultTextLayer({ id: 'ly_text0002' }) })
    await asEve(() => edit(eve, { op: 'slide.remove', slideId: 'sl_slide0002' }))
    const before = await docOf()

    expect(await undoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'conflict' })
    expect((await docOf()).doc).toEqual(before.doc)
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { title: 'Week in the Bay', slides: [{ id: 'sl_slide0001' }] } })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'nothing_to_undo' })
  })
})

describe('reads, copies and deletes', () => {
  it('lists revisions newest first, with who made each one', async () => {
    await edit(dana, { op: 'doc.setTitle', title: 'a' }, { op: 'doc.setTitle', title: 'b' })
    await undoCarousel(dana, { carouselId: 'c1' })
    expect(await listCarouselRevisions(dana, { carouselId: 'c1', limit: 2 })).toMatchObject({
      ok: true,
      revisions: [
        { revision: 3, actor: { userId: 'u1', via: 'web', runId: null }, opCount: 2, undoes: 2 },
        { revision: 2, opCount: 2, undoes: null },
      ],
      next: 2,
    })
    expect(await listCarouselRevisions(dana, { carouselId: 'c1', before: 2 })).toMatchObject({ revisions: [{ revision: 1, actor: { via: 'system' }, opCount: 0 }], next: null })
  })

  it('duplicates a draft into a new carousel of the same conversion, listed newest first', async () => {
    const copy = await duplicateCarousel(dana, { carouselId: 'c1' })
    if (!copy.ok) throw new Error(copy.error)
    expect(copy.carousel).toMatchObject({ conversionId: 'vc1', brandId: 'b1', status: 'draft', revision: 1, title: 'Week in the Bay' })
    expect(await getCarousel(dana, { carouselId: copy.carousel.id })).toMatchObject({ ok: true, doc: draft })
    expect(await undoCarousel(dana, { carouselId: copy.carousel.id })).toEqual({ ok: false, error: 'nothing_to_undo' })

    const listed = await listCarousels(dana, { conversionId: 'vc1' })
    expect(listed.ok && listed.carousels.map((c) => c.id)).toEqual([copy.carousel.id, 'c1'])
    expect(listed.ok && listed.carousels[0]).toMatchObject({ cover: { aspect: draft.aspect, slide: draft.slides[0] }, slideCount: draft.slides.length })
    const page = await listCarousels(dana, { limit: 1 })
    expect(page).toMatchObject({ ok: true, carousels: [{ id: copy.carousel.id }] })
    expect(page.ok && (await listCarousels(dana, { limit: 1, before: page.next ?? undefined }))).toMatchObject({ carousels: [{ id: 'c1' }], next: null })
  })

  it('duplicates with a new aspect ratio, title, and idempotent requestId without touching the original or leaking cross-brand ids', async () => {
    const requestId = '11111111-1111-4111-8111-111111111111'
    const first = await duplicateCarousel(dana, { carouselId: 'c1', aspect: '9:16', title: 'Week in the Bay (9:16)', requestId })
    if (!first.ok) throw new Error(first.error)
    expect(first.carousel).toMatchObject({ id: requestId, conversionId: 'vc1', brandId: 'b1', status: 'draft', revision: 1, title: 'Week in the Bay (9:16)' })
    expect(await getCarousel(dana, { carouselId: requestId })).toMatchObject({
      ok: true,
      doc: { ...draft, title: 'Week in the Bay (9:16)', aspect: '9:16' },
    })
    expect(await docOf()).toEqual({ revision: 1, doc: draft })
    expect(await undoCarousel(dana, { carouselId: requestId })).toEqual({ ok: false, error: 'nothing_to_undo' })

    const retry = await duplicateCarousel(dana, { carouselId: 'c1', aspect: '1:1', title: 'Ignored retry', requestId })
    expect(retry).toMatchObject({ ok: true, carousel: { id: requestId, title: 'Week in the Bay (9:16)' } })

    // Another brand passing a colliding requestId must not receive Dana's carousel.
    const eveScratch = await createScratchCarousel(eve, { title: 'Eve board' })
    if (!eveScratch.ok) throw new Error(eveScratch.error)
    expect(await duplicateCarousel(eve, { carouselId: eveScratch.carousel.id, requestId })).toEqual({ ok: false, error: 'not_found' })
  })

  it('duplicates into 16:9 with the same slides', async () => {
    const copy = await duplicateCarousel(dana, { carouselId: 'c1', aspect: '16:9' })
    if (!copy.ok) throw new Error(copy.error)
    expect(await getCarousel(dana, { carouselId: copy.carousel.id })).toMatchObject({ ok: true, doc: { aspect: '16:9', slides: draft.slides } })
  })

  it('deletes a carousel with its revisions and its export files, and nothing else', async () => {
    bucket.add('brands/b1/carousels/c1/exports/e1/01.jpg').add('brands/b1/carousels/c1/exports/e1.zip').add('brands/b1/conversions/vc1/photos/ph_frame0001.jpg')
    await edit(dana, { op: 'doc.setTitle', title: 'a' })
    expect(await deleteCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: true })
    expect(await deleteCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: true })
    expect([...bucket]).toEqual(['brands/b1/conversions/vc1/photos/ph_frame0001.jpg'])
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 0 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_photo`)).toEqual([{ n: 4 }])
  })

  it("hides another brand's carousel from every operation", async () => {
    bucket.add('brands/b1/carousels/c1/exports/e1.zip')
    const carouselId = 'c1'
    expect(await getCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await listCarousels(eve, { conversionId: 'vc1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await listCarousels(eve, {})).toMatchObject({ ok: true, carousels: [] })
    expect(await edit(eve, { op: 'doc.setTitle', title: 'Mine now' })).toEqual({ ok: false, error: 'not_found' })
    expect(await undoCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await redoCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await listCarouselRevisions(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await duplicateCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteCarousel(eve, { carouselId })).toEqual({ ok: true })
    expect(await docOf()).toEqual({ revision: 1, doc: draft })
    expect(bucket.size).toBe(1)
  })
})

describe('planCarousel', () => {
  const day = '2027-01-19'
  const january = { from: '2026-12-27', to: '2027-02-06' }
  const plannedIds = async (planned = january) => {
    const result = await listCarousels(dana, { planned })
    return result.ok && result.carousels.map((c) => [c.id, c.plannedDay])
  }
  const post = (id: string) =>
    harness.current.sqlite.exec(`
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status, finished_at) VALUES ('e-${id}', '${id}', 1, '4:5', 'ready', 1);
      INSERT INTO publish_post (id, brand_id, source, carousel_export_id, caption, created_by_user_id) VALUES ('pp-${id}', 'b1', 'carousel', 'e-${id}', '', 'u1');`)

  it('plans, moves and unplans a carousel, and lists only the days asked for', async () => {
    expect(await planCarousel(dana, { carouselId: 'c1', day })).toMatchObject({ ok: true, carousel: { id: 'c1', plannedDay: day } })
    expect(await plannedIds()).toEqual([['c1', day]])
    expect(await plannedIds({ from: day, to: day })).toEqual([['c1', day]])
    expect(await plannedIds({ from: '2027-01-20', to: '2027-02-06' })).toEqual([])
    await planCarousel(dana, { carouselId: 'c1', day: '2027-01-20' })
    expect(await plannedIds()).toEqual([['c1', '2027-01-20']])
    expect(await planCarousel(dana, { carouselId: 'c1', day: null })).toMatchObject({ ok: true, carousel: { plannedDay: null } })
    expect(await plannedIds()).toEqual([])
  })

  it('gives way to the post, comes back when a scheduled post is cancelled, and refuses a posted carousel', async () => {
    const other = await createScratchCarousel(dana, { requestId: 'other', plannedDay: day })
    expect(other).toMatchObject({ ok: true, carousel: { plannedDay: day } })
    await planCarousel(dana, { carouselId: 'c1', day })
    post('c1')
    expect(await plannedIds()).toEqual([['other', day]])
    expect(await getCarousel(dana, { carouselId: 'c1' })).toMatchObject({ carousel: { plannedDay: null } })
    expect(await planCarousel(dana, { carouselId: 'c1', day: '2027-01-21' })).toEqual({ ok: false, error: 'already_posted' })
    harness.current.sqlite.exec(`DELETE FROM publish_post WHERE id = 'pp-c1'`)
    expect(await getCarousel(dana, { carouselId: 'c1' })).toMatchObject({ carousel: { plannedDay: day } })
  })

  it("refuses another brand's carousel, and does not copy the day to a duplicate", async () => {
    expect(await planCarousel(eve, { carouselId: 'c1', day })).toEqual({ ok: false, error: 'not_found' })
    await planCarousel(dana, { carouselId: 'c1', day })
    expect(await duplicateCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, carousel: { plannedDay: null } })
  })
})

describe('createScratchCarousel', () => {
  it('creates a blank draft carousel with no source video, no starting prompt, and idempotency on requestId', async () => {
    const first = await createScratchCarousel(dana, { requestId: 'scratch-req-1', title: 'My blank board' })
    expect(first).toMatchObject({ ok: true, carousel: { id: 'scratch-req-1', status: 'draft', title: 'My blank board', revision: 1 } })
    if (!first.ok) return

    const second = await createScratchCarousel(dana, { requestId: 'scratch-req-1', title: 'Ignored duplicate' })
    expect(second).toMatchObject({ ok: true, conversionId: first.conversionId, carousel: { id: 'scratch-req-1', title: 'My blank board' } })

    const editor = await getCarouselEditor(dana, { conversionId: first.conversionId, carouselId: first.carousel.id })
    expect(editor).toMatchObject({
      ok: true,
      carousel: { id: 'scratch-req-1', status: 'draft' },
      doc: { v: 1, title: 'My blank board', aspect: '4:5', slides: [{ layers: [] }] },
      messages: [],
      source: { videoUrl: null, transcript: [], sheets: [] },
    })

    const listed = await listConversions(dana, {})
    expect(listed.ok && listed.conversions.some((c) => c.id === first.conversionId && c.post.permalink === '' && c.post.accountId === null)).toBe(true)

    const copy = await duplicateCarousel(dana, { carouselId: first.carousel.id, aspect: '9:16', title: 'My blank board (9:16)' })
    expect(copy).toMatchObject({ ok: true, carousel: { conversionId: first.conversionId, status: 'draft', title: 'My blank board (9:16)', revision: 1 } })
    if (!copy.ok) return
    expect(await getCarouselEditor(dana, { conversionId: first.conversionId, carouselId: copy.carousel.id })).toMatchObject({
      ok: true,
      doc: { v: 1, title: 'My blank board (9:16)', aspect: '9:16', slides: [{ layers: [] }] },
      messages: [],
      source: { videoUrl: null, transcript: [], sheets: [] },
    })
    const carousels = await listCarousels(dana, { conversionId: first.conversionId })
    expect(carousels.ok && carousels.carousels).toHaveLength(2)
    expect(carousels.ok && carousels.carousels.map((c) => [c.id, c.cover?.aspect])).toEqual(
      expect.arrayContaining([
        [copy.carousel.id, '9:16'],
        [first.carousel.id, '4:5'],
      ]),
    )
  })
})
