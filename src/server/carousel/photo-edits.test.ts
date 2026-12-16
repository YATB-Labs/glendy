import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultTextLayer, type CarouselDoc, type PhotoLayer } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
// The image model is faked at the ai module's boundary. `during` runs while the model "works".
const fake = vi.hoisted(() => ({ inputs: [] as Uint8Array[], answer: 'jpeg' as 'jpeg' | 'fail' | 'not_jpeg', during: async () => {} }))
vi.mock('./ai', async (original) => {
  const ai = await original<typeof import('./ai')>()
  const runRemove = async (jpeg: Uint8Array) => {
    fake.inputs.push(jpeg)
    await fake.during()
    if (fake.answer === 'fail') throw new ai.AiFailure('edit_failed', 'the image model timed out')
    if (fake.answer === 'not_jpeg') return new Uint8Array([1, 2, 3])
    return jpegOf(1024, 1536)
  }
  return {
    ...ai,
    removeCaptions: runRemove,
    removeCaptionsWithMeta: async (jpeg: Uint8Array) => ({ bytes: await runRemove(jpeg), gatewayLogId: null }),
  }
})

/** The start of a JPEG, as far as its start-of-frame marker. */
const jpegOf = vi.hoisted(() => (width: number, height: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, ...new Array(14).fill(0)]))

const { applyCarouselOps, getCarousel, redoCarousel, undoCarousel, writeDraft } = await import('./carousels')
const { cancelPhotoEdit, getPhotoEdit, getPhotoVersions, removeCaptions } = await import('./photo-edits')
const { PhotoEditWorkflow } = await import('./photo-edit-workflow')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const runs: string[] = []
const terminated: string[] = []
const bucket = new Map<string, Uint8Array>()
Object.assign(env, {
  PHOTO_EDIT: {
    create: async ({ id }: { id: string }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { arrayBuffer: async () => bucket.get(key)?.slice().buffer } : null),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/** Runs the Workflow inline. A step that throws runs again, up to 3 retries, after `beforeRetry`. */
function runWorkflow(editId: string, beforeRetry = () => {}) {
  const step = {
    do: async (_name: string, ...args: unknown[]) => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await (args.at(-1) as () => Promise<unknown>)()
        } catch (error) {
          if (attempt === 3 || args.length === 1) throw error
          beforeRetry()
        }
      }
    },
  }
  return new PhotoEditWorkflow({} as never, {} as never).run({ payload: { editId, attempt: 1 } } as never, step as never)
}

const crop = { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 }
const framed = (n: number): PhotoLayer => ({ id: `ly_photo00${n}`, type: 'photo', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, photoId: `ph_frame000${n}`, crop })
const draft: CarouselDoc = {
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [framed(1), defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })] },
    { id: 'sl_slide0002', layers: [framed(2)] },
    { id: 'sl_slide0003', layers: [] },
  ],
}
const ORIGINAL = new Uint8Array([0xff, 0xd8, 1])

async function started(n = 1) {
  const result = await removeCaptions(dana, { carouselId: 'c1', slideId: `sl_slide000${n}`, layerId: `ly_photo00${n}` })
  if (!result.ok) throw new Error(result.error)
  return result.edit
}

const slidePhoto = async (slide = 0) => {
  const result = await getCarousel(dana, { carouselId: 'c1' })
  if (!result.ok) throw new Error(result.error)
  const layer = result.doc?.slides[slide].layers[0]
  return layer?.type === 'photo' ? layer : null
}

beforeEach(async () => {
  Object.assign(fake, { inputs: [], answer: 'jpeg', during: async () => {} })
  runs.length = 0
  terminated.length = 0
  bucket.clear()
  bucket.set('brands/b1/conversions/vc1/photos/ph_frame0001.jpg', ORIGINAL)
  bucket.set('brands/b1/conversions/vc1/photos/ph_frame0002.jpg', ORIGINAL)
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES
      ('ph_frame0001', 'vc1', 'b1', 'frame', 1000, 'brands/b1/conversions/vc1/photos/ph_frame0001.jpg', 1080, 1920),
      ('ph_frame0002', 'vc1', 'b1', 'frame', 2000, 'brands/b1/conversions/vc1/photos/ph_frame0002.jpg', 1080, 1920);
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating');
  `)
  await writeDraft('c1', 1, { doc: draft, model: 'claude-sonnet-5-5' })
})

describe('removeCaptions and the PHOTO_EDIT Workflow', () => {
  it("puts the clean photo on the slide as Glendy's revision, off the creator's undo stack but undoable by its number", async () => {
    const edit = await started()
    expect(edit).toMatchObject({ slideId: 'sl_slide0001', layerId: 'ly_photo001', sourcePhotoId: 'ph_frame0001', status: 'working', resultPhotoId: null, applied: false })
    expect(runs).toEqual([`${edit.id}-1`])

    expect(await runWorkflow(edit.id)).toEqual({ status: 'ready' })
    expect(fake.inputs).toEqual([ORIGINAL])
    const done = await getPhotoEdit(dana, { editId: edit.id })
    expect(done).toMatchObject({ ok: true, edit: { status: 'ready', applied: true, errorCode: null } })
    const resultId = done.ok ? done.edit.resultPhotoId : null
    expect(await slidePhoto()).toEqual({ ...framed(1), photoId: resultId })
    expect(rows(`SELECT origin, time_ms, from_photo_id, edit, width, height, r2_key FROM carousel_photo WHERE id = '${resultId}'`)).toEqual([
      { origin: 'edit', time_ms: 1000, from_photo_id: 'ph_frame0001', edit: 'remove_captions', width: 1024, height: 1536, r2_key: `brands/b1/conversions/vc1/photos/${resultId}.jpg` },
    ])
    expect(bucket.get(`brands/b1/conversions/vc1/photos/${resultId}.jpg`)).toEqual(jpegOf(1024, 1536))
    expect(rows(`SELECT revision, actor_via, actor_user_id FROM carousel_revision ORDER BY revision`)).toEqual([
      { revision: 1, actor_via: 'system', actor_user_id: 'u1' },
      { revision: 2, actor_via: 'system', actor_user_id: 'u1' },
    ])
    expect(await getPhotoVersions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toMatchObject({
      ok: true,
      original: { photoId: 'ph_frame0001', timeMs: 1000 },
      noCaptions: { photoId: resultId, timeMs: 1000 },
      edit: { id: edit.id, status: 'ready' },
    })

    expect(await undoCarousel(dana, { carouselId: 'c1' })).toEqual({ ok: false, error: 'nothing_to_undo' })
    expect(await undoCarousel(dana, { carouselId: 'c1', revision: 2 })).toMatchObject({ ok: true, revision: 3 })
    expect((await slidePhoto())?.photoId).toBe('ph_frame0001')
  })

  it("keeps the creator's redo when the edit lands, and undo still undoes the creator's own last change", async () => {
    const edit = await started()
    await applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'doc.setTitle', title: 'Bay week' }] })
    await applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'doc.setTitle', title: 'Bay weekend' }] })
    await undoCarousel(dana, { carouselId: 'c1' })
    await runWorkflow(edit.id)
    expect(await redoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { title: 'Bay weekend' } })
    expect(await undoCarousel(dana, { carouselId: 'c1' })).toMatchObject({ ok: true, doc: { title: 'Bay week' } })
    expect((await slidePhoto())?.photoId).not.toBe('ph_frame0001')
  })

  it('asks the model once when saving its answer fails and the step retries', async () => {
    harness.current.sqlite.exec(`CREATE TRIGGER d1_down BEFORE INSERT ON carousel_photo BEGIN SELECT RAISE(ABORT, 'D1 is down'); END`)
    const edit = await started()
    expect(await runWorkflow(edit.id, () => harness.current.sqlite.exec(`DROP TRIGGER IF EXISTS d1_down`))).toEqual({ status: 'ready' })
    expect(fake.inputs).toEqual([ORIGINAL])
    const done = await getPhotoEdit(dana, { editId: edit.id })
    expect(done).toMatchObject({ ok: true, edit: { status: 'ready', applied: true } })
    expect(bucket.get(`brands/b1/conversions/vc1/photos/${done.ok ? done.edit.resultPhotoId : ''}.jpg`)).toEqual(jpegOf(1024, 1536))
  })

  it('leaves no file behind when the conversion is deleted while the model works', async () => {
    const edit = await started()
    fake.during = async () => void harness.current.sqlite.exec(`DELETE FROM video_conversion`)
    expect(await runWorkflow(edit.id)).toEqual({ status: 'failed', errorCode: 'edit_failed' })
    expect([...bucket.keys()].filter((k) => k.includes(edit.id.replaceAll('-', '')))).toEqual([])
  })

  it('edits the original frame again when asked on the No captions photo', async () => {
    const first = await started()
    await runWorkflow(first.id)
    const again = await started()
    expect(again.sourcePhotoId).not.toBe('ph_frame0001')
    await runWorkflow(again.id)
    expect(fake.inputs).toEqual([ORIGINAL, ORIGINAL])
    expect(rows(`SELECT from_photo_id FROM carousel_photo WHERE origin = 'edit'`)).toEqual([{ from_photo_id: 'ph_frame0001' }, { from_photo_id: 'ph_frame0001' }])
    expect(await getPhotoEdit(dana, { editId: again.id })).toMatchObject({ ok: true, edit: { status: 'ready', applied: true } })
  })

  it('keeps the clean photo off the layer when the layer shows another photo meanwhile', async () => {
    const edit = await started()
    await applyCarouselOps(dana, { carouselId: 'c1', batchId: crypto.randomUUID(), ops: [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_photo001', patch: { photoId: 'ph_frame0002' } }] })
    expect(await runWorkflow(edit.id)).toEqual({ status: 'ready' })
    expect(await getPhotoEdit(dana, { editId: edit.id })).toMatchObject({ ok: true, edit: { status: 'ready', applied: false } })
    expect((await slidePhoto())?.photoId).toBe('ph_frame0002')
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 2 }])
    // The new photo shows as it is, and the panel offers Remove captions again.
    expect(await getPhotoVersions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toEqual({
      ok: true,
      photoId: 'ph_frame0002',
      original: { photoId: 'ph_frame0002', timeMs: 2000 },
      noCaptions: null,
      edit: null,
    })
  })

  it('fails with edit_failed and leaves the photo unchanged when the model fails or answers with something else', async () => {
    fake.answer = 'fail'
    const edit = await started()
    expect(await runWorkflow(edit.id)).toEqual({ status: 'failed', errorCode: 'edit_failed' })
    expect(await getPhotoEdit(dana, { editId: edit.id })).toMatchObject({ ok: true, edit: { status: 'failed', errorCode: 'edit_failed', resultPhotoId: null, applied: false } })
    expect((await slidePhoto())?.photoId).toBe('ph_frame0001')

    // Try again is a new edit.
    fake.answer = 'not_jpeg'
    const retry = await started()
    expect(retry.id).not.toBe(edit.id)
    expect(await runWorkflow(retry.id)).toEqual({ status: 'failed', errorCode: 'edit_failed' })
    expect(rows(`SELECT count(*) AS n FROM carousel_photo WHERE origin = 'edit'`)).toEqual([{ n: 0 }])
    expect(await getPhotoVersions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toMatchObject({ noCaptions: null, edit: { id: retry.id, status: 'failed' } })
  })

  it('cancels a working edit, which never applies, and refuses to cancel a finished one', async () => {
    const edit = await started()
    expect(await cancelPhotoEdit(dana, { editId: edit.id })).toMatchObject({ ok: true, edit: { status: 'cancelled' } })
    expect(terminated).toEqual([`${edit.id}-1`])
    expect(await runWorkflow(edit.id)).toEqual({ status: 'skipped' })
    expect(await cancelPhotoEdit(dana, { editId: edit.id })).toMatchObject({ ok: true, edit: { status: 'cancelled' } })
    const finished = await started(2)
    await runWorkflow(finished.id)
    expect(await cancelPhotoEdit(dana, { editId: finished.id })).toEqual({ ok: false, error: 'already_finished' })

    // Cancelled while the model works: the answer is thrown away.
    const late = await started()
    fake.during = async () => void (await cancelPhotoEdit(dana, { editId: late.id }))
    expect(await runWorkflow(late.id)).toEqual({ status: 'cancelled' })
    expect((await slidePhoto())?.photoId).toBe('ph_frame0001')
    expect(rows(`SELECT from_photo_id FROM carousel_photo WHERE origin = 'edit'`)).toEqual([{ from_photo_id: 'ph_frame0002' }])
    expect([...bucket.keys()].filter((k) => k.includes(late.id.replaceAll('-', '')))).toEqual([])
  })

  it('runs one edit per photo layer at a time: asking again returns the working one', async () => {
    const [a, b] = await Promise.all([started(), started()])
    expect(b.id).toBe(a.id)
    expect(runs).toEqual([`${a.id}-1`])
    expect((await started(2)).id).not.toBe(a.id)
    expect(rows(`SELECT count(*) AS n FROM photo_edit`)).toEqual([{ n: 2 }])
  })

  it('refuses someone else’s carousel and edit, a missing slide or layer, a layer that is not a photo, and a carousel still generating', async () => {
    const edit = await started()
    expect(await removeCaptions(eve, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeCaptions(dana, { carouselId: 'c1', slideId: 'sl_missing01', layerId: 'ly_photo001' })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeCaptions(dana, { carouselId: 'c1', slideId: 'sl_slide0003', layerId: 'ly_photo001' })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeCaptions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_text0001' })).toEqual({ ok: false, error: 'not_found' })
    expect(await getPhotoVersions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_text0001' })).toEqual({ ok: false, error: 'not_found' })
    expect(await getPhotoEdit(eve, { editId: edit.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await cancelPhotoEdit(eve, { editId: edit.id })).toEqual({ ok: false, error: 'not_found' })
    expect(await getPhotoVersions(eve, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c2', 'vc1', 'b1', 'u1', 'generating')`)
    expect(await removeCaptions(dana, { carouselId: 'c2', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toEqual({ ok: false, error: 'not_draft' })
    expect(await getPhotoEdit(dana, { editId: edit.id })).toMatchObject({ ok: true, edit: { status: 'working' } })
  })
})
