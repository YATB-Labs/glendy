import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftPlan } from '#/lib/carousel'
import { defaultTextLayer, fullBleedImage, type CarouselDoc, type Op, type Slide } from '#/lib/carousel-doc'
import { boardSql, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const {
  applyCarouselOps,
  copySlideToSlot,
  deleteCarousel,
  duplicateCarousel,
  getBoardCanvas,
  getCarousel,
  listCarouselRevisions,
  listCarousels,
  moveCarousel,
  patchProgress,
  redoCarousel,
  saveProgress,
  stitchCarousel,
  undoCarousel,
  writeDraft,
} = await import('./carousels')
const { styleReferences } = await import('./analysis')
const { retryTurn, sendMessage } = await import('./turns')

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
  TURN: {
    get: async () => ({ terminate: async () => {} }),
    create: async ({ id }: { id: string }) => void started.push(id),
  },
  MEDIA: {
    head: async (key: string) => (sizes.has(key) ? { size: sizes.get(key) } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string[]) => keys.forEach((k) => bucket.delete(k)),
  },
})

const crop = { zoom: 1, cx: 0.5, cy: 0.5 }
const draft: CarouselDoc = {
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })] },
    { id: 'sl_slide0002', layers: [fullBleedImage('ph_frame0002', '4:5', 'ly_photo0002')] },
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
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    ${boardSql('bd2', 'b2', 'p2', 'u2')}
    INSERT INTO photo (id, board_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'bd1', 'b1', 'frame', 1000, 'k1', 1080, 1920),
      ('ph_frame0002', 'bd1', 'b1', 'frame', 2000, 'k2', 1080, 1920),
      ('ph_frame0003', 'bd1', 'b1', 'frame', 3000, 'k3', 1080, 1920),
      ('ph_other0001', 'bd2', 'b2', 'frame', 1000, 'k4', 1080, 1920);
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source, duration_ms)
      VALUES ('v1', 'p1', 'video', 0, 'k/video', 'video/mp4', 9, 'apify', 48000);
    INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, created_at) VALUES ('c1', 'bd1', 'b1', 'u1', 'generating', 1000);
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

  it('saves the slides under the ids the run gave them, and new ones for any another carousel already uses', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating')`)
    const fresh = { id: 'sl_fresh001', layers: [] }
    expect(await writeDraft('c2', 1, { doc: { ...draft, slides: [...draft.slides, fresh] }, model: 'm' })).toBe(true)
    const saved = await getCarousel(dana, { carouselId: 'c2' })
    const ids = saved.ok ? (saved.doc?.slides.map((s) => s.id) ?? []) : []
    expect(ids.slice(0, 2).some((id) => draft.slides.some((s) => s.id === id))).toBe(false)
    expect(ids[2]).toBe('sl_fresh001')
    expect(saved).toMatchObject({ ok: true, doc: { slides: [{ layers: draft.slides[0].layers }, { layers: draft.slides[1].layers }, fresh] } })
  })

  it('ignores a stale attempt', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, attempt) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating', 2)`)
    expect(await writeDraft('c2', 1, { doc: draft, model: 'm' })).toBe(false)
    expect(rows(`SELECT status, revision FROM carousel WHERE id = 'c2'`)).toEqual([{ status: 'generating', revision: 0 }])
  })

  it('writes nothing when the attempt fails while its batch is on the way', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating')`)
    slowBatches()
    const saving = writeDraft('c2', 1, { doc: { ...draft, slides: [{ id: 'sl_fresh001', layers: [] }] }, model: 'm' })
    await new Promise((resolve) => setTimeout(resolve, 1))
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'failed' WHERE id = 'c2'`)
    expect(await saving).toBe(false)
    expect(rows(`SELECT count(*) AS n FROM carousel_revision WHERE carousel_id = 'c2'`)).toEqual([{ n: 0 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_slot WHERE carousel_id = 'c2'`)).toEqual([{ n: 0 }])
  })

  it('saves once when the same attempt writes twice at the same time', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating')`)
    slowBatches()
    const doc = { ...draft, slides: [{ id: 'sl_fresh001', layers: [] }] }
    expect((await Promise.all([writeDraft('c2', 1, { doc, model: 'm' }), writeDraft('c2', 1, { doc, model: 'm' })])).sort()).toEqual([false, true])
    expect(rows(`SELECT count(*) AS n FROM carousel_slide WHERE carousel_id = 'c2'`)).toEqual([{ n: 1 }])
  })

  it('renews a slide id the run repeated', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating')`)
    const twice = { id: 'sl_twice001', layers: [] }
    expect(await writeDraft('c2', 1, { doc: { ...draft, slides: [twice, twice] }, model: 'm' })).toBe(true)
    const ids = rows(`SELECT id FROM carousel_slide WHERE carousel_id = 'c2'`).map((r) => r.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids).toContain('sl_twice001')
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
    { idea: 'Hook', layout: 'big statement', content: ['Hook'], needsPerson: true },
    { idea: 'Two', layout: 'list', content: ['One', 'Two'], needsPerson: false },
  ],
}
const outlined = { aspect: '4:5', plan } as const

describe('progress', () => {
  it('shows how far a draft has come, for this attempt only, and clears when the draft saves', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, attempt) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating', 2)`)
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
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, attempt) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating', 1)`)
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

describe("a message's turn", () => {
  const request = (turnId: string) =>
    JSON.parse(String((rows(`SELECT content FROM chat_message m JOIN glendy_turn t ON t.trigger_message_id = m.id WHERE t.id = '${turnId}'`)[0] as { content: string }).content))[0].content[0].content
  const send = async (text?: string) => {
    const result = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID(), ...(text && { text }) })
    if (!result.ok) throw new Error(result.error)
    return result.turn
  }
  const finish = (turnId: string) => rows(`UPDATE glendy_turn SET status = 'done' WHERE id = '${turnId}'`)

  it("starts with the creator's message, else the default request, and makes no carousel before Glendy answers", async () => {
    const before = rows(`SELECT count(*) AS n FROM carousel`)
    const asked = await send('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(request(asked.id)).toBe('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(started).toEqual([`${asked.id}-1`])
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual(before)
    finish(asked.id)
    expect(request((await send()).id)).toBe('Turn this video into an Instagram carousel.')
    expect(rows(`SELECT seq FROM chat_message ORDER BY seq`)).toEqual([{ seq: 0 }, { seq: 1 }])
  })

  it('keeps the message through a retry', async () => {
    const turn = await send('Make it punchy.')
    rows(`UPDATE glendy_turn SET status = 'failed' WHERE id = '${turn.id}'`)
    expect(await retryTurn(dana, { boardId: 'bd1', turnId: turn.id })).toMatchObject({ ok: true, turn: { attempt: 2 } })
    expect(request(turn.id)).toBe('Make it punchy.')
    expect(rows(`SELECT count(*) AS n FROM chat_message`)).toEqual([{ n: 1 }])
  })
})

describe('styleReferences', () => {
  const MB = 1024 * 1024
  const ref = (key: string) => ({ key, contentType: 'image/jpeg' })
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

  it('lands a batch made against an older revision on the latest document', async () => {
    await edit(dana, { op: 'slide.move', slideId: 'sl_slide0002', toIndex: 0 })
    const stale = await applyCarouselOps(dana, {
      carouselId: 'c1',
      batchId: crypto.randomUUID(),
      baseRevision: 1,
      ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'Still here' } }],
    })
    expect(stale).toMatchObject({ ok: true, revision: 3, doc: { slides: [{ id: 'sl_slide0002' }, { id: 'sl_slide0001', layers: [{ text: 'Still here' }] }] } })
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

  it('accepts only photos of the board, in image layers and patches', async () => {
    const setPhoto = (photoId: string): Op => ({ op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_photo0002', patch: { photoId } })
    expect(await edit(dana, { op: 'doc.setTitle', title: 'x' }, setPhoto('ph_other0001'))).toEqual({ ok: false, error: 'invalid_op', index: 1, reason: 'photo_not_found' })
    const sneaky: Op = { op: 'slide.add', after: null, slide: { id: 'sl_slide0009', layers: [fullBleedImage('ph_other0001', '4:5')] } }
    expect(await edit(dana, sneaky)).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    expect(await edit(dana, { op: 'layer.add', slideId: 'sl_slide0001', layer: fullBleedImage('ph_other0001', '4:5') })).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    // An earlier op that fails on its own is the one reported.
    expect(await edit(dana, { op: 'slide.remove', slideId: 'sl_missing01' }, setPhoto('ph_other0001'))).toMatchObject({ index: 0, reason: 'slide_not_found' })
    expect(await edit(dana, setPhoto('ph_frame0003'))).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ photoId: 'ph_frame0003', crop }] }] } })
  })

  it('sanitizes the html layers an op adds, and accepts only photos of the board inside them', async () => {
    const card = (html: string) => ({ id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Card', html }) as const
    const shown = '<div style="color:#fff"><img src="photo:ph_frame0003" /></div>'
    const added = await edit(dana, { op: 'layer.add', slideId: 'sl_slide0002', layer: card(`${shown}<script>alert(1)</script><div onclick="x()" style="background:url(https://evil.co)"></div>`) })
    expect(added).toMatchObject({ ok: true, doc: { slides: [{}, { layers: [{ type: 'image' }, { html: `${shown}<div></div>` }] }] } })
    const [stored] = rows(`SELECT ops FROM carousel_revision WHERE revision = 2`) as { ops: string }[]
    expect(JSON.parse(stored.ops)[0].layer.html).toBe(`${shown}<div></div>`)
    const other = card('<img src="photo:ph_other0001" />')
    expect(await edit(dana, { op: 'layer.add', slideId: 'sl_slide0001', layer: { ...other, id: 'ly_html0002' } })).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
    const slide = { id: 'sl_slide0009', layers: [fullBleedImage('ph_frame0001', '4:5'), { ...other, id: 'ly_html0003' }] }
    expect(await edit(dana, { op: 'slide.add', after: null, slide })).toMatchObject({ ok: false, index: 0, reason: 'photo_not_found' })
  })

  it('stores each slide as a row, and a move rewrites only the moved slide\'s slot', async () => {
    await edit(dana, { op: 'slide.add', after: 'sl_slide0002', slide: { id: 'sl_slide0003', layers: [] } })
    const slots = () => rows(`SELECT s.id AS slide, t.position FROM carousel_slot t JOIN carousel_slide s ON s.slot_id = t.id AND s.carousel_id = t.carousel_id ORDER BY t.position`)
    const before = slots()
    expect(before.map((r) => r.slide)).toEqual(['sl_slide0001', 'sl_slide0002', 'sl_slide0003'])
    await edit(dana, { op: 'slide.move', slideId: 'sl_slide0003', toIndex: 0 })
    const after = slots()
    expect(after.map((r) => r.slide)).toEqual(['sl_slide0003', 'sl_slide0001', 'sl_slide0002'])
    expect(after.filter((r) => before.find((b) => b.slide === r.slide)?.position !== r.position)).toEqual([{ slide: 'sl_slide0003', position: 0 }])
  })

  it('brings a removed slide back as rows on undo', async () => {
    await edit(dana, { op: 'slide.remove', slideId: 'sl_slide0002' })
    expect(rows(`SELECT id FROM carousel_slide`)).toEqual([{ id: 'sl_slide0001' }])
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: draft })
    expect(rows(`SELECT count(*) AS n FROM carousel_slot`)).toEqual([{ n: 2 }])
  })

  it("refuses a new slide under another carousel's slide id: slide ids are global", async () => {
    const copy = await duplicateCarousel(dana, { carouselId: 'c1' })
    const theirs = copy.ok && (await getCarousel(dana, { carouselId: copy.carousel.id }))
    const id = theirs && theirs.ok ? theirs.doc?.slides[0].id : undefined
    if (!id) throw new Error('no copy')
    expect(await edit(dana, { op: 'doc.setTitle', title: 'x' }, { op: 'slide.add', after: null, slide: { id, layers: [] } })).toEqual({ ok: false, error: 'invalid_op', index: 1, reason: 'id_taken' })
  })

  it('refuses one of two carousels adding the same new slide id at once', async () => {
    const copy = await duplicateCarousel(dana, { carouselId: 'c1' })
    if (!copy.ok) throw new Error(copy.error)
    slowBatches()
    const add = (carouselId: string) =>
      applyCarouselOps(dana, { carouselId, batchId: crypto.randomUUID(), ops: [{ op: 'slide.add', after: null, slide: { id: 'sl_shared01', layers: [] } }] })
    const results = await Promise.all([add('c1'), add(copy.carousel.id)])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'invalid_op', index: 0, reason: 'id_taken' }])
  })

  it("reports a conflict when undo would bring back a slide whose id another carousel has since taken", async () => {
    await edit(dana, { op: 'slide.remove', slideId: 'sl_slide0002' })
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating')`)
    expect(await writeDraft('c2', 1, { doc: { ...draft, slides: [{ id: 'sl_slide0002', layers: [] }] }, model: 'm' })).toBe(true)
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'conflict' })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'nothing_to_undo' })
  })

  it('refuses to edit a carousel that is still generating', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating')`)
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

  it('duplicates a draft into a new carousel on the same board, listed newest first', async () => {
    const copy = await duplicateCarousel(dana, { carouselId: 'c1' })
    if (!copy.ok) throw new Error(copy.error)
    expect(copy.carousel).toMatchObject({ boardId: 'bd1', brandId: 'b1', status: 'draft', revision: 1, title: 'Week in the Bay' })
    // The same slides under new ids: slide ids are global.
    const copied = await getCarousel(dana, { carouselId: copy.carousel.id })
    const slides = copied.ok ? (copied.doc?.slides ?? []) : []
    expect(copied).toMatchObject({ ok: true, doc: { ...draft, slides: draft.slides.map(({ layers }) => ({ layers })) } })
    expect(slides.filter((s, i) => s.id !== draft.slides[i].id)).toHaveLength(draft.slides.length)
    expect(await undoCarousel(dana, { carouselId: copy.carousel.id })).toEqual({ ok: false, error: 'nothing_to_undo' })

    const listed = await listCarousels(dana, { boardId: 'bd1' })
    expect(listed.ok && listed.carousels.map((c) => c.id)).toEqual([copy.carousel.id, 'c1'])
    expect(listed.ok && listed.carousels[0]).toMatchObject({ cover: { aspect: draft.aspect, slide: slides[0] }, slideCount: draft.slides.length })
    const page = await listCarousels(dana, { limit: 1 })
    expect(page).toMatchObject({ ok: true, carousels: [{ id: copy.carousel.id }] })
    expect(page.ok && (await listCarousels(dana, { limit: 1, before: page.next ?? undefined }))).toMatchObject({ carousels: [{ id: 'c1' }], next: null })
  })

  it('deletes a carousel with its revisions and its export files, and nothing else', async () => {
    bucket.add('brands/b1/boards/bd1/carousels/c1/exports/e1/01.jpg').add('brands/b1/boards/bd1/carousels/c1/exports/e1.zip').add('brands/b1/boards/bd1/photos/ph_frame0001.jpg')
    await edit(dana, { op: 'doc.setTitle', title: 'a' })
    expect(await deleteCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: true })
    expect(await deleteCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: true })
    expect([...bucket]).toEqual(['brands/b1/boards/bd1/photos/ph_frame0001.jpg'])
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 0 }])
    expect(rows(`SELECT count(*) AS n FROM photo`)).toEqual([{ n: 4 }])
  })

  it("hides another brand's carousel from every operation", async () => {
    bucket.add('brands/b1/boards/bd1/carousels/c1/exports/e1.zip')
    const carouselId = 'c1'
    expect(await getCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await listCarousels(eve, { boardId: 'bd1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await listCarousels(eve, {})).toMatchObject({ ok: true, carousels: [] })
    expect(await edit(eve, { op: 'doc.setTitle', title: 'Mine now' })).toEqual({ ok: false, error: 'not_found' })
    expect(await undoCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await redoCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await listCarouselRevisions(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await duplicateCarousel(eve, { carouselId })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteCarousel(eve, { carouselId })).toEqual({ ok: true })
    expect(await getBoardCanvas(eve, { boardId: 'bd1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await moveCarousel(eve, { carouselId, x: 1, y: 2 })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT board_x, board_y FROM carousel`)).toEqual([{ board_x: null, board_y: null }])
    expect(await docOf()).toEqual({ revision: 1, doc: draft })
    expect(bucket.size).toBe(1)
  })
})

describe('alternates', () => {
  const copy = { id: 'sl_altern001', layers: [defaultTextLayer({ id: 'ly_text0009', text: 'Other hook' })] }
  const slideRows = () => rows(`SELECT s.id, s.slot_id = (SELECT slot_id FROM carousel_slide WHERE id = 'sl_slide0001') AS same_slot, s.selected FROM carousel_slide s ORDER BY s.id`)

  it('saves an alternate as an unselected slide in its slot, selects it, and undoes back', async () => {
    expect(await edit(dana, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: copy })).toMatchObject({ ok: true, revision: 2 })
    expect(slideRows()).toEqual([
      { id: 'sl_altern001', same_slot: 1, selected: 0 },
      { id: 'sl_slide0001', same_slot: 1, selected: 1 },
      { id: 'sl_slide0002', same_slot: 0, selected: 1 },
    ])
    expect(await docOf()).toEqual({ revision: 2, doc: { ...draft, alternates: { sl_slide0001: [copy] } } })

    await edit(dana, { op: 'slide.select', slideId: 'sl_altern001' })
    expect(await docOf()).toEqual({ revision: 3, doc: { ...draft, slides: [copy, draft.slides[1]], alternates: { sl_altern001: [draft.slides[0]] } } })
    expect(rows(`SELECT id FROM carousel_slide WHERE selected = 1 ORDER BY id`)).toEqual([{ id: 'sl_altern001' }, { id: 'sl_slide0002' }])
    expect(await listCarousels(dana, { boardId: 'bd1' })).toMatchObject({ carousels: [{ cover: { slide: copy }, slideCount: 2 }] })

    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { ...draft, alternates: { sl_slide0001: [copy] } } })
    expect(await getBoardCanvas(dana, { boardId: 'bd1' })).toMatchObject({ carousels: [{ slides: draft.slides, alternates: { sl_slide0001: [copy] } }] })
  })

  it('selects the newest alternate when the selected slide is deleted, and undoes back', async () => {
    const newer = { id: 'sl_altern002', layers: [] }
    await edit(dana, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: copy }, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: newer })
    await edit(dana, { op: 'slide.remove', slideId: 'sl_slide0001' })
    expect(await docOf()).toEqual({ revision: 3, doc: { ...draft, slides: [newer, draft.slides[1]], alternates: { sl_altern002: [copy] } } })
    expect(rows(`SELECT count(*) AS n FROM carousel_slot`)).toEqual([{ n: 2 }])
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true })
    expect(await docOf()).toEqual({ revision: 4, doc: { ...draft, alternates: { sl_slide0001: [copy, newer] } } })
  })

  it('moves a selected slide to a new slot in the batch that selects the alternate left in its old slot', async () => {
    await edit(dana, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: copy })
    const readded = { id: 'sl_slide0001', layers: [] }
    expect(await edit(dana, { op: 'slide.remove', slideId: 'sl_slide0001' }, { op: 'slide.add', after: 'sl_slide0002', slide: readded })).toMatchObject({ ok: true })
    expect(await docOf()).toEqual({ revision: 3, doc: { ...draft, slides: [copy, draft.slides[1], readded] } })
  })

  it('duplicates a carousel with its alternates under new ids', async () => {
    await edit(dana, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: copy })
    const dup = await duplicateCarousel(dana, { carouselId: 'c1' })
    const theirs = dup.ok ? await getCarousel(dana, { carouselId: dup.carousel.id }) : null
    const doc = theirs?.ok ? theirs.doc : null
    if (!doc?.alternates) throw new Error('no alternates in the copy')
    const [[key, [alternate]]] = Object.entries(doc.alternates)
    expect(key).toBe(doc.slides[0].id)
    expect([key, alternate.id]).not.toContain('sl_slide0001')
    expect(alternate.id).not.toBe(copy.id)
    expect(alternate.layers).toEqual(copy.layers)
  })
})

describe('the board canvas', () => {
  it('shows every carousel oldest first with the slides the creator sees, and none while one is drafting', async () => {
    harness.current.sqlite.exec(`INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, created_at) VALUES ('c2', 'bd1', 'b1', 'u1', 'generating', 2000)`)
    expect(await getBoardCanvas(dana, { boardId: 'bd1' })).toEqual({
      ok: true,
      brandId: 'b1',
      carousels: [
        { id: 'c1', title: draft.title, status: 'draft', aspect: draft.aspect, x: null, y: null, slides: draft.slides, alternates: {} },
        { id: 'c2', title: '', status: 'generating', aspect: '4:5', x: null, y: null, slides: [], alternates: {} },
      ],
    })
  })

  it('puts a carousel where the creator drops it, again and again, without a revision', async () => {
    expect(await moveCarousel(dana, { carouselId: 'c1', x: -40.5, y: 300 })).toEqual({ ok: true })
    expect(await moveCarousel(dana, { carouselId: 'c1', x: -40.5, y: 300 })).toEqual({ ok: true })
    expect(await getBoardCanvas(dana, { boardId: 'bd1' })).toMatchObject({ carousels: [{ id: 'c1', x: -40.5, y: 300 }] })
    expect(await docOf()).toEqual({ revision: 1, doc: draft })
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 1 }])
    expect(await moveCarousel(dana, { carouselId: 'nope', x: 0, y: 0 })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('stitching', () => {
  const square: CarouselDoc = { v: 1, title: 'Square', aspect: '1:1', slides: [{ id: 'sl_square001', layers: [] }] }
  const other: CarouselDoc = {
    v: 1,
    title: 'Other',
    aspect: '4:5',
    slides: [
      { id: 'sl_other0001', layers: [defaultTextLayer({ id: 'ly_text0101', text: 'Other one' })] },
      { id: 'sl_other0002', layers: [fullBleedImage('ph_frame0003', '4:5', 'ly_photo0102')] },
    ],
    alternates: { sl_other0001: [{ id: 'sl_otheralt1', layers: [defaultTextLayer({ id: 'ly_text0103', text: 'Other alt' })] }] },
  }
  const eves: CarouselDoc = { v: 1, title: 'Eve', aspect: '4:5', slides: [{ id: 'sl_eveslide1', layers: [] }] }

  beforeEach(async () => {
    harness.current.sqlite.exec(`
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, created_at) VALUES
        ('c2', 'bd1', 'b1', 'u1', 'generating', 2000),
        ('c3', 'bd1', 'b1', 'u1', 'generating', 3000),
        ('e1', 'bd2', 'b2', 'u2', 'generating', 1000);
    `)
    for (const [id, doc] of [['c2', other], ['c3', square], ['e1', eves]] as const) expect(await writeDraft(id, 1, { doc, model: 'm' })).toBe(true)
  })

  const docOfCarousel = async (carouselId: string) => {
    const result = await getCarousel(dana, { carouselId })
    if (!result.ok || !result.doc) throw new Error(`no doc for ${carouselId}`)
    return { ...result, doc: result.doc }
  }
  const idsOf = (doc: CarouselDoc) => [...doc.slides, ...Object.values(doc.alternates ?? {}).flat()].flatMap((s) => [s.id, ...s.layers.map((l) => l.id)])
  const count = (sql: string) => Number((rows(sql)[0] as { n: number }).n)
  /** The slide's layers under the ids `like` has: what a copy holds besides its new ids. */
  const renamed = (slide: Slide, like: Slide) => ({ id: like.id, layers: slide.layers.map((l, k) => ({ ...l, id: like.layers[k].id })) })

  it('makes a new draft on the board from picked slides, in the order picked, under new slide and layer ids', async () => {
    const carouselId = crypto.randomUUID()
    expect(await stitchCarousel(dana, { carouselId, boardId: 'bd1', slideIds: ['sl_other0002', 'sl_slide0001', 'sl_otheralt1'] })).toEqual({ ok: true, carouselId })
    const made = await docOfCarousel(carouselId)
    expect(made.carousel).toMatchObject({ boardId: 'bd1', brandId: 'b1', status: 'draft', revision: 1, title: 'Stitched carousel' })
    // An alternate comes alone, without the slot it was in.
    const picked = [other.slides[1], draft.slides[0], other.alternates!.sl_other0001[0]]
    expect(made.doc).toEqual({ v: 1, title: 'Stitched carousel', aspect: '4:5', slides: picked.map((s, i) => renamed(s, made.doc.slides[i])) })
    const before = new Set([...idsOf(draft), ...idsOf(other)])
    expect(idsOf(made.doc).filter((id) => before.has(id))).toEqual([])
    expect(await undoCarousel(dana, { carouselId })).toEqual({ ok: false, error: 'nothing_to_undo' })
    // The sources are untouched, and the canvas places the new carousel like any other: last, with no spot.
    expect((await docOfCarousel('c2')).doc).toEqual(other)
    const canvas = await getBoardCanvas(dana, { boardId: 'bd1' })
    expect(canvas.ok && canvas.carousels.at(-1)).toMatchObject({ id: carouselId, x: null, y: null, slides: made.doc.slides })
  })

  it('makes one carousel for a retried or doubled request', async () => {
    const carouselId = crypto.randomUUID()
    const input = { carouselId, boardId: 'bd1', slideIds: ['sl_slide0001'] }
    slowBatches()
    expect(await Promise.all([stitchCarousel(dana, input), stitchCarousel(dana, input)])).toEqual([
      { ok: true, carouselId },
      { ok: true, carouselId },
    ])
    expect(await stitchCarousel(dana, input)).toEqual({ ok: true, carouselId })
    expect(count(`SELECT count(*) AS n FROM carousel WHERE id = '${carouselId}'`)).toBe(1)
    expect(count(`SELECT count(*) AS n FROM carousel_slide WHERE carousel_id = '${carouselId}'`)).toBe(1)
    // Eve can't take the id for her own board.
    expect(await stitchCarousel(eve, { ...input, boardId: 'bd2', slideIds: ['sl_eveslide1'] })).toEqual({ ok: false, error: 'id_taken' })
    // Nor can Dana name a carousel the stitch didn't make.
    expect(await stitchCarousel(dana, { ...input, carouselId: 'c1' })).toEqual({ ok: false, error: 'id_taken' })
  })

  it('refuses mixed shapes, slides from another board, and more slides than a carousel holds', async () => {
    const stitch = (slideIds: string[], boardId = 'bd1') => stitchCarousel(dana, { carouselId: crypto.randomUUID(), boardId, slideIds })
    expect(await stitch(['sl_slide0001', 'sl_square001'])).toEqual({ ok: false, error: 'aspect_mismatch' })
    expect(await stitch(['sl_slide0001', 'sl_eveslide1'])).toEqual({ ok: false, error: 'not_found' })
    expect(await stitch(['sl_eveslide1'], 'bd2')).toEqual({ ok: false, error: 'not_found' })
    expect(await stitch(Array.from({ length: 21 }, () => 'sl_slide0001'))).toEqual({ ok: false, error: 'too_many_slides' })
    expect((await stitch(Array.from({ length: 20 }, () => 'sl_slide0001'))).ok).toBe(true)
    expect(count(`SELECT count(*) AS n FROM carousel WHERE board_id = 'bd1'`)).toBe(4)
  })

  it('copies a slide into another slot as an unselected alternate, as one revision that Undo takes back', async () => {
    const input = { fromSlideId: 'sl_other0001', toSlideId: 'sl_slide0002', batchId: crypto.randomUUID() }
    expect(await copySlideToSlot(dana, input)).toMatchObject({ ok: true, revision: 2 })
    // A retry copies once.
    expect(await copySlideToSlot(dana, input)).toMatchObject({ ok: true, revision: 2 })
    const { doc } = await docOfCarousel('c1')
    const [copy] = doc.alternates?.sl_slide0002 ?? []
    expect(doc).toEqual({ ...draft, alternates: { sl_slide0002: [renamed(other.slides[0], copy)] } })
    expect(idsOf({ ...draft, slides: [copy] }).filter((id) => idsOf(other).includes(id))).toEqual([])
    expect(rows(`SELECT ops FROM carousel_revision WHERE carousel_id = 'c1' AND revision = 2`).map((r) => JSON.parse((r as { ops: string }).ops)[0].op)).toEqual([
      'slide.addAlternate',
    ])
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: draft })
  })

  it("copies into another slot of the slide's own carousel, from an alternate or onto one, but not into its own slot", async () => {
    const copy = (fromSlideId: string, toSlideId: string) => copySlideToSlot(dana, { fromSlideId, toSlideId, batchId: crypto.randomUUID() })
    expect(await copy('sl_other0002', 'sl_other0002')).toEqual({ ok: false, error: 'same_slot' })
    expect(await copy('sl_otheralt1', 'sl_other0001')).toEqual({ ok: false, error: 'same_slot' })
    expect(await copy('sl_other0001', 'sl_otheralt1')).toEqual({ ok: false, error: 'same_slot' })
    // Dropped on an alternate, it goes in that alternate's slot.
    expect(await copy('sl_other0002', 'sl_otheralt1')).toMatchObject({ ok: true })
    expect((await docOfCarousel('c2')).doc.alternates?.sl_other0001).toHaveLength(2)
  })

  it('refuses mixed shapes, another board, a missing slide, and a full slot', async () => {
    const copy = (fromSlideId: string, toSlideId: string) => copySlideToSlot(dana, { fromSlideId, toSlideId, batchId: crypto.randomUUID() })
    expect(await copy('sl_square001', 'sl_slide0001')).toEqual({ ok: false, error: 'aspect_mismatch' })
    expect(await copy('sl_eveslide1', 'sl_slide0001')).toEqual({ ok: false, error: 'not_found' })
    expect(await copy('sl_slide0001', 'sl_eveslide1')).toEqual({ ok: false, error: 'not_found' })
    expect(await copy('sl_missing01', 'sl_slide0001')).toEqual({ ok: false, error: 'not_found' })
    // Dana's carousel on another board of hers.
    harness.current.sqlite.exec(`
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd3', 'b1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, created_at) VALUES ('c4', 'bd3', 'b1', 'u1', 'generating', 4000);
    `)
    expect(await writeDraft('c4', 1, { doc: { ...eves, slides: [{ id: 'sl_board300', layers: [] }] }, model: 'm' })).toBe(true)
    expect(await copy('sl_board300', 'sl_slide0001')).toEqual({ ok: false, error: 'not_found' })
    for (let i = 0; i < 10; i++) expect((await copy('sl_other0001', 'sl_slide0001')).ok).toBe(true)
    expect(await copy('sl_other0001', 'sl_slide0001')).toEqual({ ok: false, error: 'invalid_op', index: 0, reason: 'too_many_slides' })
  })
})
