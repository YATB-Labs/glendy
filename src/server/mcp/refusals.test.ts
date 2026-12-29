// The tool calls agents got wrong in production (GE-80), replayed through the MCP dispatcher.
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ID, defaultTextLayer } from '#/lib/carousel-doc'
import { migratedDrizzle } from '#/server/db/test-db'
import type { InputIssue } from '#/server/input-issues'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: () => Promise.reject(new Error('Browser Run would not start a browser: 429')) }))

const { executeMcpTool } = await import('./tools')
const { runTool } = await import('#/server/carousel/tools')
const { explained } = await import('#/server/refusals')

const dana = { userId: 'u1' }
const mcpActor = { ...dana, via: 'mcp' } as unknown as Parameters<typeof executeMcpTool>[0]
Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  BILLING_ENABLED: 'false',
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  MEDIA: { put: async () => undefined, get: async () => null },
  CAROUSEL_LIVE: { getByName: () => ({ publish: async () => undefined, closeAll: async () => undefined }) },
})

type Answer = { ok: boolean; error?: string; issues?: InputIssue[]; message?: string; [key: string]: unknown }
const words = ({ issues = [] }: { issues?: readonly InputIssue[] }) => issues.map((i) => `${i.path}: ${i.message}`)
async function call(name: string, args: Record<string, unknown>) {
  const executed = await executeMcpTool(mcpActor, name, args)
  if (executed.kind !== 'result') throw new Error(`unknown tool ${name}`)
  return executed.result as Answer
}
type Layer = { id: string; type: string; width: number; background?: string; color?: string }
type Board = { aspect: string; slides: { id: string; background: string; layers: Layer[] }[]; frames: { id: string; background: string; layers: Layer[] }[]; looseLayers: Layer[]; slots: (string | null)[] }
const read = async (carouselId: string) => (await call('get_carousel', { carouselId })) as unknown as Board
const create = async () => ((await call('create_carousel', { brandId: 'b1' })).carousel as { id: string }).id
const text = (over: object = {}) => defaultTextLayer({ text: 'Salt', id: 'ly_text0001', ...over })

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'u1', 'Dana', 1), ('b2', 'u1', 'Dana two', 2), ('b9', 'u2', 'Eve', 1);
    INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key) VALUES
      ('as_first', 'b1', 'u1', 'photo', 'upload', 'ready', 'a.jpg', 'image/jpeg', 1, 'k1'),
      ('as_second', 'b2', 'u1', 'photo', 'upload', 'ready', 'b.jpg', 'image/jpeg', 1, 'k2');
  `)
})

describe('removing the starter slide', () => {
  it('takes slot.remove on a slide with no layers, and undoes it', async () => {
    const carouselId = await create()
    const { frameIds } = (await call('create_frame', { carouselId, frames: [{ layers: [text()] }] })) as unknown as { frameIds: string[] }
    const starter = (await read(carouselId)).slides[0].id
    const done = await call('update_carousel', { carouselId, ops: [{ op: 'slide.link', slideId: frameIds[0], toIndex: 0, swap: false }, { op: 'slot.remove', index: 1 }] })
    expect(done).toMatchObject({ ok: true })
    expect((await read(carouselId)).slots).toEqual(frameIds)
    expect(await call('undo_carousel', { carouselId })).toMatchObject({ ok: true })
    expect((await read(carouselId)).slots).toEqual([starter])
  })

  it('still removes an empty slot', async () => {
    const carouselId = await create()
    expect(await call('update_carousel', { carouselId, ops: [{ op: 'slot.add' }, { op: 'slot.remove', index: 1 }] })).toMatchObject({ ok: true })
    expect((await read(carouselId)).slots).toHaveLength(1)
  })

  it('keeps a slide that has layers and names the op that removes it', async () => {
    const carouselId = await create()
    const { frameIds } = (await call('create_frame', { carouselId, frames: [{ layers: [text()] }] })) as unknown as { frameIds: string[] }
    await call('update_carousel', { carouselId, ops: [{ op: 'slide.link', slideId: frameIds[0], toIndex: 0, swap: false }] })
    const refused = await call('update_carousel', { carouselId, ops: [{ op: 'slot.remove', index: 0 }] })
    expect(refused).toMatchObject({ ok: false, error: 'invalid_op', index: 0, reason: 'invalid_value' })
    expect(refused.message).toMatch(new RegExp(`${frameIds[0]}.*slide\\.remove.*slide\\.unlink`))
    expect((await read(carouselId)).slots).toHaveLength(2)
  })

  it('explains the last slide and an index past the end', async () => {
    const carouselId = await create()
    const last = await call('update_carousel', { carouselId, ops: [{ op: 'slot.remove', index: 0 }] })
    expect(last).toMatchObject({ error: 'invalid_op', reason: 'last_slide', message: expect.stringContaining('at least one slide') })
    const past = await call('update_carousel', { carouselId, ops: [{ op: 'slot.remove', index: 7 }] })
    expect(past).toMatchObject({ error: 'invalid_op', reason: 'invalid_value', message: expect.stringContaining('from 0 to 0') })
  })
})

describe('loose board elements', () => {
  const ids = async (carouselId: string) => (await read(carouselId)).looseLayers.map((l) => l.id)

  it('takes full replacement layers, as a frame does, in one revision', async () => {
    const carouselId = await create()
    expect(await call('update_frame', { carouselId, frameId: BOARD_ID, layers: [text(), text({ id: 'ly_text0002' })] })).toMatchObject({ ok: true })
    const replaced = await call('update_frame', { carouselId, frameId: BOARD_ID, layers: [text({ id: 'ly_text0002', text: 'New' }), text({ id: 'ly_text0003' })] })
    expect(replaced).toMatchObject({ ok: true })
    expect(await ids(carouselId)).toEqual(['ly_text0002', 'ly_text0003'])
    await call('undo_carousel', { carouselId })
    expect(await ids(carouselId)).toEqual(['ly_text0001', 'ly_text0002'])
  })

  it('clears them, twice', async () => {
    const carouselId = await create()
    await call('update_frame', { carouselId, frameId: BOARD_ID, layers: [text()] })
    for (let i = 0; i < 2; i++) expect(await call('update_frame', { carouselId, frameId: BOARD_ID, layers: [] })).toMatchObject({ ok: true, revision: 3 })
    expect(await ids(carouselId)).toEqual([])
  })

  it("refuses to clear another creator's", async () => {
    const carouselId = await create()
    harness.current.sqlite.exec(`UPDATE brand SET owner_user_id = 'u2'`)
    expect(await call('update_frame', { carouselId, frameId: BOARD_ID, layers: [] })).toMatchObject({ ok: false, error: 'not_found' })
  })

  it('has no background to set', async () => {
    const refused = await call('update_frame', { carouselId: await create(), frameId: BOARD_ID, background: '#ffffff' })
    expect(refused).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'background' }] })
  })
})

describe('values', () => {
  it.each([
    ['create_carousel', { aspect: '3:4' }],
    ['duplicate_carousel', { carouselId: 'c1', aspect: '3:4' }],
    ['update_carousel', { carouselId: 'c1', ops: [{ op: 'doc.setAspect', aspect: '3:4' }] }],
  ])('%s answers a 3:4 aspect with the supported ones and the size to use', async (name, args) => {
    const refused = await call(name, args)
    expect(words(refused)).toEqual([expect.stringMatching(/aspect: .*1:1, 9:16.*WIDTHxHEIGHT.*For 3:4, use 1080x1440/)])
  })

  it('says an unknown op is named in `op`, and lists the ops', async () => {
    const refused = await call('update_carousel', { carouselId: 'c1', ops: [{ type: 'not.an.op', aspect: '4:5' }] })
    expect(words(refused)).toEqual([expect.stringMatching(/"op".*slide\.link.*doc\.setAspect/)])
  })

  it('takes an op named in `type` when that name is one of the tool\'s ops', async () => {
    const carouselId = await create()
    expect(await call('update_carousel', { carouselId, ops: [{ type: 'doc.setAspect', aspect: '4:5' }] })).toMatchObject({ ok: true })
    expect((await read(carouselId)).aspect).toBe('4:5')
  })

  it('refuses px where a fraction goes, and says how to convert', async () => {
    const carouselId = await create()
    const frameId = (await read(carouselId)).slides[0].id
    const photo = { type: 'photo', photoId: 'as_first', x: 0, y: 0, w: 1080, h: 1920, opacity: 1, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }
    const refused = await call('update_frame', { carouselId, frameId, layers: [photo] })
    expect(words(refused)).toEqual([expect.stringMatching(/^layers\.0\.w: .*1080/), expect.stringMatching(/^layers\.0\.h: .*1080/)])
    const patched = await call('update_frame', { carouselId, frameId, ops: [{ op: 'layer.update', slideId: frameId, layerId: 'ly_text0001', patch: { size: 64 } }] })
    expect(words(patched)).toEqual([expect.stringMatching(/^ops\.0\.patch\.size: .*1080/)])
  })
})

describe('an id that finds nothing', () => {
  it.each([
    ['get_transcript', { videoId: 'c1' }, /get_carousel.*not a carouselId/],
    ['get_carousel', { carouselId: 'nope' }, /list_carousels/],
    ['get_style', { styleId: 'nope' }, /list_styles/],
    ['get_export', { exportId: 'nope' }, /export_carousel/],
    ['list_styles', { brandId: 'b9' }, /list_brands/],
  ])('%s names the tool that lists valid ones', async (name, args, hint) => {
    const answer = await call(name, args)
    expect(answer).toMatchObject({ ok: false, error: 'not_found' })
    expect(answer.message).toMatch(hint)
  })

  it('names the photo a frame could not find, not the carousel', async () => {
    const answer = await call('create_frame', {
      carouselId: await create(),
      frames: [{ layers: [{ type: 'photo', photoId: 'as_gone', x: 0, y: 0, w: 1, h: 1, opacity: 1, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }] }],
    })
    expect(answer).toMatchObject({ ok: false, error: 'not_found', photoId: 'as_gone', message: expect.stringContaining('list_uploads') })
    expect(answer.message).not.toContain('list_carousels')
  })

  it('imports an upload named in an html photo: ref, the call that failed in production', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, origin, kind, status, file_name, name, r2_key, content_type, size_bytes, width, height)
      VALUES ('as_upload001', 'b1', 'u1', 'upload', 'photo', 'ready', 'coffee.jpg', 'Coffee', 'uploads/coffee.jpg', 'image/jpeg', 123, 1080, 1350);
    `)
    const prevGet = env.MEDIA.get
    Object.assign(env.MEDIA, { get: async () => ({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) })
    try {
      const carouselId = await create()
      const created = await call('create_frame', {
        carouselId,
        frames: [{ layers: [{ type: 'html', name: 'hook', html: '<div><img src="photo:as_upload001" /></div>', x: 0, y: 0, w: 1, h: 1, opacity: 1 }] }],
      })
      expect(created).toMatchObject({ ok: true })
      const board = await read(carouselId)
      const html = (board.frames[0]?.layers[0] as { html?: string } | undefined)?.html ?? ''
      expect(html).toMatch(/src="photo:ph_[A-Za-z0-9]+"/)
      expect(html).not.toContain('as_upload001')
    } finally {
      Object.assign(env.MEDIA, { get: prevGet })
    }
  })

  it('says the same for a real id of another creator', async () => {
    const [foreign, missing] = [await call('list_styles', { brandId: 'b9' }), await call('list_styles', { brandId: 'nope' })]
    expect(foreign).toEqual(missing)
  })
})

describe('style text over the limit', () => {
  it('names the field, the limit, and the length on create_style and update_style', async () => {
    const created = await call('create_style', { title: 'YATB', instructions: 'Bold.' })
    const styleId = (created.style as { id: string }).id
    const instructions = 'x'.repeat(4001)
    const title = 't'.repeat(61)
    expect(await call('create_style', { instructions })).toMatchObject({
      ok: false,
      error: 'invalid_input',
      issues: [{ path: 'instructions', expected: 'string with length <= 4000', received: expect.stringContaining('xxxx'), message: 'instructions is 4001 characters; the limit is 4000. Shorten instructions to 4000 characters or fewer and call again.' }],
    })
    expect(await call('update_style', { styleId, instructions })).toMatchObject({
      ok: false,
      error: 'invalid_input',
      issues: [{ path: 'instructions', expected: 'string with length <= 4000', message: expect.stringContaining('4001 characters') }],
    })
    expect(await call('update_style', { styleId, title })).toMatchObject({
      ok: false,
      error: 'invalid_input',
      issues: [{ path: 'title', expected: 'string with length <= 60', message: expect.stringContaining('61 characters') }],
    })
    expect(await call('get_style', { styleId })).toMatchObject({ ok: true, style: { title: 'YATB', instructions: 'Bold.' } })
  })

  it('adds the field, limit, length, and a recovery hint to a bare too_long', () => {
    expect(explained({ instructions: 'x'.repeat(4614) }, { ok: false, error: 'too_long' })).toEqual({
      ok: false,
      error: 'too_long',
      path: 'instructions',
      limit: 4000,
      received: 4614,
      message: 'instructions is 4614 characters; the limit is 4000. Shorten instructions to 4000 characters or fewer and call again.',
    })
  })
})

it('says an id that is not a photo id is not one, and where the images of a style are', async () => {
  const answer = await call('get_photo', { photoId: '3f0c2d1e-0000-4000-8000-000000000000' })
  expect(answer).toMatchObject({ ok: false, error: 'bad_format', message: expect.stringMatching(/list_uploads.*get_style/) })
})

it('tells the agent to try a failed render again', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const answer = await call('get_frame', { carouselId: await create(), slide: 1 })
  expect(answer).toMatchObject({ ok: false, error: 'render_failed', message: expect.stringContaining('again') })
  const batch = await call('get_frame', { carouselId: await create(), frames: [{ slide: 1 }, { slide: 9 }] })
  expect(batch).toMatchObject({ ok: false, frames: [{ error: 'render_failed', message: expect.stringContaining('again') }, { error: expect.any(String) }] })
  log.mockRestore()
})

it('explains the same way through runTool', async () => {
  expect(await runTool(dana, 'get_transcript', { videoId: 'c1' })).toMatchObject({ error: 'not_found', message: expect.stringContaining('not a carouselId') })
  expect(await runTool(dana, 'update_carousel', { carouselId: 'c1', ops: [{ op: 'doc.setAspect', aspect: '3:4' }] })).toMatchObject({ issues: [{ message: expect.stringContaining('For 3:4, use 1080x1440') }] })
})

describe('a conversionId passed as carouselId', () => {
  const created = async () => {
    const answer = await call('create_carousel', { brandId: 'b1' })
    return { carouselId: (answer.carousel as { id: string }).id, conversionId: answer.conversionId as string }
  }

  it('reads the one carousel of that conversion', async () => {
    const { carouselId, conversionId } = await created()
    const board = (await call('get_carousel', { carouselId: conversionId })) as unknown as Board & { ok: boolean; url?: string }
    expect(board).toMatchObject({ ok: true })
    expect(String(board.url)).toContain(carouselId)
    expect(await call('list_carousel_revisions', { carouselId: conversionId, limit: 100 })).toMatchObject({ ok: true })
    expect(await call('list_carousels', { carouselId: conversionId, limit: 60 })).toMatchObject({ ok: true })
    const frames = await call('get_frame', { carouselId: conversionId, frames: [{ slide: 1 }] })
    expect(frames.error).not.toBe('not_found')
    expect(frames.error).not.toBe('conversion_id')
    const slideId = board.slides[0]?.id
    expect(slideId).toBeTruthy()
    const commentId = '11111111-1111-4111-8111-111111111111'
    expect(await call('add_slide_comment', { carouselId, commentId, slideId, x: 0.5, y: 0.5, text: 'Make it bigger' })).toMatchObject({ ok: true })
    expect(await call('list_slide_comments', { carouselId: conversionId })).toMatchObject({ ok: true, comments: [{ id: commentId }] })
  })

  it('names the conversion and lists its carousels when there is more than one', async () => {
    const { carouselId, conversionId } = await created()
    const copy = await call('duplicate_carousel', { carouselId })
    const copyId = (copy.carousel as { id: string }).id
    const refused = await call('get_carousel', { carouselId: conversionId })
    expect(refused).toMatchObject({ ok: false, error: 'conversion_id', conversionId })
    expect(refused.carouselIds).toEqual(expect.arrayContaining([carouselId, copyId]))
    expect(refused.message).toMatch(/conversionId/)
    expect(refused.message).toContain(carouselId)
    expect(refused.message).toContain(copyId)
    expect(refused.message).not.toMatch(/Nothing in this account has that id/)
    const frames = await call('get_frame', { carouselId: conversionId, frames: [{ slide: 1 }] })
    expect(frames).toMatchObject({ ok: false, error: 'conversion_id', conversionId })
    expect(frames.message).not.toMatch(/slide/)
  })

  it('still hides another account and an unknown id', async () => {
    const { conversionId } = await created()
    harness.current.sqlite.exec(`UPDATE brand SET owner_user_id = 'u2' WHERE id = 'b1'`)
    expect(await call('get_carousel', { carouselId: conversionId })).toMatchObject({ ok: false, error: 'not_found' })
    expect(await call('get_carousel', { carouselId: 'nope' })).toMatchObject({ ok: false, error: 'not_found', message: expect.stringMatching(/list_carousels/) })
  })
})

describe('an upload that is not finished', () => {
  it('tells create_frame and update_frame to finalize, or to wait while it processes', async () => {
    const carouselId = await create()
    const { frameIds } = (await call('create_frame', { carouselId, frames: [{ layers: [text()] }] })) as unknown as { frameIds: string[] }
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key) VALUES
        ('as_uploading1', 'b1', 'u1', 'photo', 'upload', 'uploading', 'a.jpg', 'image/jpeg', 1, 'k-up'),
        ('as_processing1', 'b1', 'u1', 'photo', 'upload', 'processing', 'b.jpg', 'image/jpeg', 1, 'k-pr');
    `)
    const photo = (photoId: string) => ({ type: 'photo', photoId, x: 0, y: 0, w: 1, h: 1, opacity: 1, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
    const uploading = await call('create_frame', { carouselId, frames: [{ layers: [photo('as_uploading1')] }] })
    expect(uploading).toMatchObject({ ok: false, error: 'not_ready', photoId: 'as_uploading1' })
    expect(uploading.message).toMatch(/finalize_media_upload/)
    expect(uploading.message).toContain('as_uploading1')
    const waiting = await call('update_frame', { carouselId, frameId: frameIds[0], layers: [photo('as_processing1')] })
    expect(waiting).toMatchObject({ ok: false, error: 'not_ready', photoId: 'as_processing1' })
    expect(waiting.message).toMatch(/wait|process/i)
  })
})
