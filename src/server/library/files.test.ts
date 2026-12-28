import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
/** The container and the models: a video of 20 seconds with sound, unless a test changes it. */
const media = vi.hoisted(() => ({ durationMs: 20_000, calls: [] as string[], describeFails: false }))
vi.mock('#/server/carousel/processor', () => ({
  processorFetch: async (_: string, path: string, body: { startS?: number }) => {
    media.calls.push(path === '/probe' || path === '/frames' ? path : `${path} ${body.startS}`)
    if (path === '/probe') return Response.json({ durationMs: media.durationMs, hasAudio: true, fps: 30 })
    if (path === '/frames') return Response.json({ frames: [{ timeMs: 0, width: 1080, height: 1920, jpeg: 'AQID' }] })
    return new Response(new Uint8Array([4]), { headers: { 'x-tile-width': '270', 'x-tile-height': '480' } })
  },
}))
vi.mock('#/server/carousel/ai', async (original) => {
  const ai = await original<typeof import('#/server/carousel/ai')>()
  return {
    ...ai,
    describeImage: async () => {
      if (media.describeFails) throw new ai.AiFailure('model_failed' as never, 'overloaded')
      return { title: 'Desk tour', nameIsDescriptive: false, description: 'A person at a desk.', tags: [], colors: [], visibleText: '' }
    },
    runModel: async () => ({ answer: { text: 'Hello there', segments: [{ start: 1, end: 2, text: 'Hello there', words: [] }] } }),
    embedTexts: async (texts: string[]) => (embedded.push(...texts), texts.map(() => [0.1])),
  }
})
const embedded = vi.hoisted(() => [] as string[])

const { createScratchCarousel, deleteCarousel } = await import('#/server/carousel/carousels')
const { addSlideComment, addSlideCommentInput, deleteSlideComment, listSlideComments, replyToSlideComments, requestCommentAttachments } = await import('#/server/carousel/comments')
const { deleteBrandAssets, getBrandAsset, listBrandAssets } = await import('./assets')
const files = await import('./files')
const { pruneMediaUploads } = await import('./media-upload')
const { AssetAnalyzeWorkflow } = await import('./analyze-workflow')
const { newId } = await import('#/lib/carousel-doc')
const { uploadPath } = await import('#/lib/uploads')
const { PART_BYTES } = await import('#/server/publish/media')

/** An in-memory stand-in for the parts of the R2 binding that files.ts uses. */
const objects = new Map<string, Uint8Array<ArrayBuffer>>()
const started: string[] = []
const etags = new Map<string, string>()
const pending = new Map<string, Map<number, Uint8Array<ArrayBuffer>>>()
const multipart = (key: string, uploadId: string) => ({
  uploadId,
  uploadPart: async (partNumber: number, body: ReadableStream) => {
    pending.get(uploadId)!.set(partNumber, new Uint8Array(await new Response(body).arrayBuffer()))
    return { partNumber, etag: `${uploadId}-${partNumber}` }
  },
  complete: async (parts: { partNumber: number }[]) => {
    if (!pending.has(uploadId)) throw new Error('The specified multipart upload does not exist. (10024)')
    objects.set(key, new Uint8Array(await new Blob(parts.map((p) => pending.get(uploadId)!.get(p.partNumber)!)).arrayBuffer()))
    pending.delete(uploadId)
  },
  abort: async () => void pending.delete(uploadId),
})
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  AI_GATEWAY_BASE_URL: '',
  ASSET_ANALYZE: { create: async ({ params }: { params: { assetId: string } }) => void started.push(params.assetId) },
  ASSET_INDEX: { upsert: async () => {}, deleteByIds: async () => {} },
  IMAGES: { info: async () => ({ width: 1080, height: 1920 }), input: () => ({ transform: () => ({ output: async () => ({ response: () => new Response(new Uint8Array([0xff, 0xd8, 1])) }) }) }) },
  MEDIA: {
    createMultipartUpload: async (key: string) => {
      const uploadId = crypto.randomUUID()
      pending.set(uploadId, new Map())
      return multipart(key, uploadId)
    },
    resumeMultipartUpload: multipart,
    delete: async (keys: string | string[]) => void [keys].flat().forEach((key) => (objects.delete(key), etags.delete(key))),
    put: async (key: string, body: string | Uint8Array<ArrayBuffer> | ArrayBuffer, options: { customMetadata?: { etag: string } }) =>
      void (options.customMetadata ? etags.set(key, options.customMetadata.etag) : objects.set(key, new Uint8Array(body as ArrayBuffer))),
    list: async ({ prefix }: { prefix: string }) => ({
      objects: [...[...etags].map(([key, etag]) => ({ key, customMetadata: { etag } })), ...[...objects.keys()].map((key) => ({ key }))].filter((o) => o.key.startsWith(prefix)),
      truncated: false,
    }),
    head: async (key: string) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    get: async (key: string) => {
      const data = objects.get(key)
      return data ? { size: data.length, httpMetadata: { contentType: 'image/png' }, body: new Response(data).body, arrayBuffer: async () => data.slice().buffer } : null
    },
  },
})

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const claude = { userId: 'u1', via: 'mcp' as const, client: { name: 'claude-code' } }
const uuid = () => crypto.randomUUID()
let carouselId: string

const partUrl = (id: string) => `https://glendy.test/api/uploads/${id}/parts/1`
const put = (id: string, bytes: Uint8Array<ArrayBuffer>, { actor = dana as typeof dana | null, partNumber = 1, url = partUrl(id) } = {}) =>
  files.receiveUploadPart(actor, { uploadId: id, partNumber, contentLength: bytes.length }, url, new Response(bytes).body!)
const start = async (fileName: string, contentType: string, sizeBytes: number) => {
  const uploadId = newId('as')
  expect(await files.startUpload(dana, { brandId: 'b1', uploadId, fileName, contentType, sizeBytes })).toMatchObject({ ok: true, uploadId })
  return uploadId
}
const upload = async (fileName = 'photo.png', contentType = 'image/png', words = fileName) => {
  const bytes = new TextEncoder().encode(words)
  const id = await start(fileName, contentType, bytes.length)
  expect(await put(id, bytes)).toMatchObject({ ok: true })
  return id
}
const comment = async (uploadIds: string[], text?: string, commentId = uuid()) => ({ commentId, result: await addSlideComment(dana, { carouselId, commentId, text, uploadIds }) })
const messages = async () => {
  const listed = await listSlideComments(dana, { carouselId })
  if (!listed.ok) throw new Error(listed.error)
  return listed.comments.flatMap((c) => c.messages)
}
const library = async () => {
  const listed = await listBrandAssets(dana, { brandId: 'b1' })
  if (!listed.ok) throw new Error(listed.error)
  return listed.assets
}
const serve = (actor: typeof dana | null, id: string, query = '') => files.serveUpload(actor, { brandId: 'b1', assetId: id }, new Request(`https://glendy.test${uploadPath('b1', id)}${query}`))
const analyze = (assetId: string) =>
  new AssetAnalyzeWorkflow({} as never, {} as never).run({ payload: { assetId, attempt: 1 } } as never, { do: (_: string, ...args: unknown[]) => (args.at(-1) as () => unknown)() } as never)

beforeEach(async () => {
  for (const store of [objects, etags, pending]) store.clear()
  for (const list of [started, embedded, media.calls]) list.length = 0
  Object.assign(media, { durationMs: 20_000, describeFails: false })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    insert into user (id, name, email, email_verified) values ('u1','Dana','d@x.com',1), ('u2','Eve','e@x.com',1);
    insert into brand (id, owner_user_id, name) values ('b1','u1','Dana'), ('b2','u2','Eve');
  `)
  const made = await createScratchCarousel(dana, { brandId: 'b1', requestId: uuid() })
  if (!made.ok) throw new Error(made.error)
  carouselId = made.carousel.id
})

describe('files on a comment', () => {
  it('takes any number of files of any type, in order, and needs no words', async () => {
    const names = Array.from({ length: 120 }, (_, i) => `file-${i}.${['png', 'mov', 'pdf', 'sketch'][i % 4]}`)
    const ids = []
    for (const name of names) ids.push(await upload(name, 'application/octet-stream'))
    expect((await comment(ids)).result).toMatchObject({ ok: true })
    const [message] = await messages()
    expect([message.text, message.attachments.map((a) => a.fileName)]).toEqual(['', names])
    expect(await (await serve(dana, ids[119])).text()).toBe('file-119.sketch')
    expect(addSlideCommentInput.safeParse({ carouselId, commentId: uuid(), text: ' ' }).success).toBe(false)
  })

  it("joins the brand's Uploads as its kind when the comment is sent, and not before", async () => {
    const ids = [await upload('a.png', 'image/png'), await upload('b.mp4', 'video/mp4'), await upload('c.pdf', 'application/pdf'), await upload('d.svg', 'image/svg+xml')]
    expect([await library(), started]).toEqual([[], []])
    await comment(ids)
    const kinds = Object.fromEntries((await library()).map((a) => [a.fileName, [a.kind, a.thumbnailUrl === null]]))
    // An SVG can't go on a slide, so it is no photo.
    expect(kinds).toEqual({ 'a.png': ['photo', false], 'b.mp4': ['video', true], 'c.pdf': ['file', true], 'd.svg': ['file', true] })
    expect(started.sort()).toEqual(ids.sort())
  })

  it('joins a file of several parts, sent in any order and one of them twice', async () => {
    const [first, last] = [new Uint8Array(PART_BYTES).fill(1), new Uint8Array([2, 3])]
    const id = await start('cut.mp4', 'video/mp4', PART_BYTES + 2)
    expect(await put(id, last)).toEqual({ ok: false, error: 'bad_part' })
    await put(id, last, { partNumber: 2 })
    expect((await comment([id])).result).toEqual({ ok: false, error: 'not_uploaded', uploadIds: [id] })
    expect(await messages()).toEqual([])
    await put(id, first)
    await put(id, first)
    expect((await comment([id])).result).toMatchObject({ ok: true })
    const [stored] = [...objects.values()]
    expect([stored.length, stored[0], stored.at(-1)]).toEqual([PART_BYTES + 2, 1, 3])
    expect(etags.size).toBe(0)
  })

  it('attaches once when a send is retried, also when the first try stopped after joining the parts', async () => {
    const id = await upload()
    const { uploadId, r2Key } = harness.current.sqlite.prepare('SELECT upload_id AS uploadId, r2_key AS r2Key FROM brand_asset').get() as { uploadId: string; r2Key: string }
    await multipart(r2Key, uploadId).complete([{ partNumber: 1 }])
    const { commentId, result } = await comment([id], 'Like this')
    expect(result).toEqual({ ok: true, commentId })
    expect((await comment([id], 'Like this', commentId)).result).toEqual({ ok: true, commentId })
    expect((await messages()).map((m) => m.attachments.length)).toEqual([1])
    expect(started).toEqual([id])
  })

  it('takes one upload on many messages, and refuses one that is gone or of another brand, sending nothing', async () => {
    const used = await upload()
    const { commentId } = await comment([used], 'First')
    const reply = (...uploads: string[][]) => replyToSlideComments(claude, { carouselId, replies: uploads.map((uploadIds) => ({ commentId, messageId: uuid(), text: 'x', uploadIds })) })
    const bytes = new TextEncoder().encode('e')
    const theirs = newId('as')
    await files.startUpload(eve, { brandId: 'b2', uploadId: theirs, fileName: 'e.png', contentType: 'image/png', sizeBytes: 1 })
    await put(theirs, bytes, { actor: eve })
    expect(await reply([used, theirs, 'gone'])).toEqual({ ok: false, error: 'upload_not_found', uploadIds: [theirs, 'gone'] })
    expect(await files.startUpload(dana, { brandId: 'b1', uploadId: theirs, fileName: 'e.png', contentType: 'image/png', sizeBytes: 1 })).toEqual({ ok: false, error: 'id_taken' })
    expect(await messages()).toHaveLength(1)
    expect(await reply([used], [used])).toMatchObject({ ok: true })
    expect((await messages()).map((m) => m.attachments.map((a) => a.uploadId))).toEqual([[used], [used], [used]])
    const other = await createScratchCarousel(dana, { brandId: 'b1', requestId: uuid() })
    if (!other.ok) throw new Error(other.error)
    const elsewhere = uuid()
    await addSlideComment(dana, { carouselId: other.carousel.id, commentId: elsewhere, text: 'x' })
    expect((await comment([used], 'x', elsewhere)).result).toEqual({ ok: false, error: 'id_taken' })
    expect(harness.current.sqlite.prepare('SELECT count(*) AS n FROM carousel_comment_attachment').get()).toEqual({ n: 3 })
  })

  it("lets an agent send its own files with a signed URL, and open the creator's", async () => {
    const asked = await upload('sketch.png')
    const { commentId } = await comment([asked], 'Like this')
    const opened = await files.openUpload(claude, { uploadId: asked })
    if (!opened.ok) throw new Error(opened.error)
    expect(opened).toMatchObject({ upload: { kind: 'photo', fileName: 'sketch.png' }, images: [{ mimeType: 'image/jpeg' }] })
    const { search } = new URL(opened.url)
    expect(await (await serve(null, asked, search)).text()).toBe('sketch.png')

    const requested = await requestCommentAttachments(claude, { carouselId, files: [{ fileName: "/tmp/it's done.txt", contentType: 'text/plain', sizeBytes: 4 }] })
    if (!requested.ok) throw new Error(requested.error)
    const [{ uploadId, fileName, partUrl: signed, uploadCommand }] = requested.uploads
    expect([fileName, uploadCommand.includes(`/tmp/it'\\''s done.txt`)]).toEqual(["it's done.txt", true])
    const bytes = new TextEncoder().encode('done')
    expect(await put(uploadId, bytes, { actor: null })).toEqual({ ok: false, error: 'not_found' })
    expect(await put(uploadId, bytes, { actor: null, url: signed.replace('{partNumber}', '1') })).toMatchObject({ ok: true })
    expect(await replyToSlideComments(claude, { carouselId, replies: [{ commentId, messageId: uuid(), uploadIds: [uploadId] }] })).toMatchObject({ ok: true })
    expect((await messages()).map((m) => m.attachments.map((a) => a.fileName))).toEqual([['sketch.png'], ["it's done.txt"]])
    // A file in the library can't be written over.
    expect(await put(uploadId, bytes, { actor: null, url: signed.replace('{partNumber}', '1') })).toEqual({ ok: false, error: 'not_found' })
  })

  it('is closed to anyone else, and never runs in the browser', async () => {
    const id = await upload('page.html', 'text/html', '<script>alert(1)</script>')
    expect((await serve(dana, id)).status).toBe(404)
    await comment([id])
    expect(await files.startUpload(eve, { brandId: 'b1', uploadId: newId('as'), fileName: 'x', contentType: 'text/plain', sizeBytes: 1 })).toEqual({ ok: false, error: 'not_found' })
    expect(await files.openUpload(eve, { uploadId: id })).toEqual({ ok: false, error: 'not_found' })
    for (const actor of [eve, null]) expect((await serve(actor, id)).status).toBe(404)
    expect((await serve(null, id, '?expires=9999999999&sig=nope')).status).toBe(404)
    const own = await serve(dana, id, '?download=1')
    expect([own.headers.get('content-security-policy'), own.headers.get('x-content-type-options'), own.headers.get('content-disposition')]).toEqual([expect.stringContaining('sandbox'), 'nosniff', expect.stringContaining('page.html')])
  })

  it('stays in Uploads when its comment or carousel is deleted, and leaves the comment when it is deleted there', async () => {
    const [first, second] = [await upload('first.png'), await upload('second.png')]
    const { commentId } = await comment([first, second])
    await deleteBrandAssets(dana, { assetIds: [first] })
    expect((await messages())[0].attachments.map((a) => a.fileName)).toEqual(['second.png'])
    await deleteSlideComment(dana, { carouselId, messageId: commentId })
    await comment([second])
    await deleteCarousel(dana, { carouselId })
    expect((await library()).map((a) => a.fileName)).toEqual(['second.png'])
    expect(objects.size).toBe(1)
    expect(harness.current.sqlite.prepare('SELECT count(*) AS n FROM carousel_comment_attachment').get()).toEqual({ n: 0 })
  })

  it('leaves nothing in R2 when it is deleted before it was sent', async () => {
    const id = await upload('unsent.png')
    expect(etags.size).toBe(1)
    await deleteBrandAssets(dana, { assetIds: [id] })
    expect([objects.size, etags.size]).toEqual([0, 0])
  })

  it('is removed after a week when it was never sent', async () => {
    const sent = await upload('sent.png')
    await comment([sent])
    await upload('unsent.png')
    const count = () => (harness.current.sqlite.prepare('SELECT count(*) AS n FROM brand_asset').get() as { n: number }).n
    await pruneMediaUploads(new Date(Date.now() + 6 * 86_400_000))
    expect(count()).toBe(2)
    await pruneMediaUploads(new Date(Date.now() + 8 * 86_400_000))
    expect([count(), (await messages())[0].attachments[0].uploadId, etags.size]).toEqual([1, sent, 0])
  })
})

describe('a video in the library', () => {
  const sent = async () => {
    const id = await upload('IMG_1.MOV', 'video/quicktime')
    await comment([id])
    return id
  }

  it('gets a poster, a name, a transcript and a storyboard, which the creator and the agent both read', async () => {
    const id = await sent()
    expect(await files.openUpload(claude, { uploadId: id })).toMatchObject({ upload: { processing: true, transcript: null }, images: [] })
    expect(await analyze(id)).toEqual({ status: 'ready' })
    expect(media.calls).toEqual(['/probe', '/frames', '/audio 0', '/storyboard 0', '/storyboard 16'])
    const read = await getBrandAsset(dana, { brandId: 'b1', assetId: id })
    expect(read).toMatchObject({ asset: { name: 'Desk tour', durationMs: 20_000, width: 1080, height: 1920, analysis: 'ready', transcript: [{ startMs: 1000, text: 'Hello there' }] } })
    if (!read.ok) return
    expect([read.asset.thumbnailUrl, read.asset.storyboard]).toEqual([uploadPath('b1', id, true), [0, 1].map((n) => `${uploadPath('b1', id)}?sheet=${n}`)])
    expect((await serve(dana, id, '?sheet=1')).headers.get('content-type')).toBe('image/jpeg')
    expect((await serve(dana, id, '?sheet=2')).status).toBe(404)
    const opened = await files.openUpload(claude, { uploadId: id, fromSheet: 1 })
    expect(opened).toMatchObject({ upload: { processing: false, transcript: { lines: [{ text: 'Hello there' }] }, storyboard: { sheetCount: 2, shown: [{ sheet: 1, startMs: 16_000, frameCount: 4 }] } } })
    expect(await files.openUpload(claude, { uploadId: id, fromSheet: 2 })).toMatchObject({ upload: { storyboard: { sheetCount: 2, shown: [] } }, images: [] })
    expect(embedded).toEqual([expect.stringContaining('Said in the video: Hello there')])

    await deleteBrandAssets(dana, { assetIds: [id] })
    expect(objects.size).toBe(0)
  })

  it('keeps its transcript and storyboard when it could not be described', async () => {
    const id = await sent()
    media.describeFails = true
    expect(await analyze(id)).toEqual({ status: 'failed' })
    expect(await getBrandAsset(dana, { brandId: 'b1', assetId: id })).toMatchObject({ asset: { name: 'IMG_1', transcript: [{}], storyboard: [expect.any(String), expect.any(String)] } })
  })

  it('has neither when it is longer than 30 minutes, and any other file is found by its name', async () => {
    const id = await sent()
    media.durationMs = 31 * 60_000
    expect(await analyze(id)).toEqual({ status: 'ready' })
    expect(media.calls).toEqual(['/probe', '/frames'])
    const pdf = await upload('Brief.pdf', 'application/pdf')
    await comment([pdf])
    media.calls.length = 0
    expect(await analyze(pdf)).toEqual({ status: 'ready' })
    expect([media.calls, embedded.at(-1)]).toEqual([[], 'Brief'])
  })
})
