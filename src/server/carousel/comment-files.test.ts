import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { createScratchCarousel, deleteCarousel } = await import('./carousels')
const { addSlideComment, addSlideCommentInput, deleteSlideComment, listSlideComments, replyToSlideComments } = await import('./comments')
const files = await import('./comment-files')
const { PART_BYTES } = await import('#/server/publish/media')

/** An in-memory stand-in for the parts of the R2 binding that comment-files.ts uses. */
const objects = new Map<string, Uint8Array<ArrayBuffer>>()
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
  IMAGES: { input: () => ({ transform: () => ({ output: async () => ({ response: () => new Response(new Uint8Array([0xff, 0xd8, 1])) }) }) }) },
  MEDIA: {
    createMultipartUpload: async (key: string) => {
      const uploadId = crypto.randomUUID()
      pending.set(uploadId, new Map())
      return multipart(key, uploadId)
    },
    resumeMultipartUpload: multipart,
    delete: async (keys: string | string[]) => void [keys].flat().forEach((key) => (objects.delete(key), etags.delete(key))),
    put: async (key: string, _: string, options: { customMetadata: { etag: string } }) => void etags.set(key, options.customMetadata.etag),
    list: async ({ prefix }: { prefix: string }) => ({
      objects: [...[...etags].map(([key, etag]) => ({ key, customMetadata: { etag } })), ...[...objects.keys()].map((key) => ({ key }))].filter((o) => o.key.startsWith(prefix)),
      truncated: false,
    }),
    head: async (key: string) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    get: async (key: string) => {
      const data = objects.get(key)
      return data ? { size: data.length, httpMetadata: { contentType: 'image/png' }, body: new Response(data).body } : null
    },
  },
})

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const claude = { userId: 'u1', via: 'mcp' as const, client: { name: 'claude-code' } }
const uuid = () => crypto.randomUUID()
let carouselId: string

const partUrl = (id: string) => `https://glendy.test/api/comment-attachments/${id}/parts/1`
const put = (id: string, bytes: Uint8Array<ArrayBuffer>, { actor = dana as typeof dana | null, partNumber = 1, url = partUrl(id) } = {}) =>
  files.receiveAttachmentPart(actor, { attachmentId: id, partNumber, contentLength: bytes.length }, url, new Response(bytes).body!)
const start = async (fileName: string, contentType: string, sizeBytes: number) => {
  const attachmentId = uuid()
  expect(await files.startAttachment(dana, { carouselId, attachmentId, fileName, contentType, sizeBytes })).toMatchObject({ ok: true, attachmentId })
  return attachmentId
}
const upload = async (fileName = 'photo.png', contentType = 'image/png', words = fileName) => {
  const bytes = new TextEncoder().encode(words)
  const id = await start(fileName, contentType, bytes.length)
  expect(await put(id, bytes)).toMatchObject({ ok: true })
  return id
}
const comment = async (attachmentIds: string[], text?: string, commentId = uuid()) => ({ commentId, result: await addSlideComment(dana, { carouselId, commentId, text, attachmentIds }) })
const messages = async () => {
  const listed = await listSlideComments(dana, { carouselId })
  if (!listed.ok) throw new Error(listed.error)
  return listed.comments.flatMap((c) => c.messages)
}
const serve = (actor: typeof dana | null, id: string, query = '') => files.serveAttachment(actor, id, new Request(`https://glendy.test/api/comment-attachments/${id}${query}`))

beforeEach(async () => {
  for (const store of [objects, etags, pending]) store.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    insert into user (id, name, email, email_verified) values ('u1','Dana','d@x.com',1), ('u2','Eve','e@x.com',1);
    insert into brand (id, owner_user_id, name) values ('b1','u1','Dana'), ('b2','u2','Eve');
  `)
  const made = await createScratchCarousel(dana, { brandId: 'b1', requestId: uuid() })
  if (!made.ok) throw new Error(made.error)
  carouselId = made.carousel.id
})

describe('attachments on a comment', () => {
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

  it('joins a file of several parts, sent in any order and one of them twice', async () => {
    const [first, last] = [new Uint8Array(PART_BYTES).fill(1), new Uint8Array([2, 3])]
    const id = await start('cut.mp4', 'video/mp4', PART_BYTES + 2)
    expect(await put(id, last)).toEqual({ ok: false, error: 'bad_part' })
    await put(id, last, { partNumber: 2 })
    expect((await comment([id])).result).toEqual({ ok: false, error: 'attachment_not_uploaded', attachmentIds: [id] })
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
    const { uploadId, objectKey } = harness.current.sqlite.prepare('SELECT upload_id AS uploadId, object_key AS objectKey FROM carousel_comment_attachment').get() as { uploadId: string; objectKey: string }
    await multipart(objectKey, uploadId).complete([{ partNumber: 1 }])
    const { commentId, result } = await comment([id], 'Like this')
    expect(result).toEqual({ ok: true, commentId })
    expect((await comment([id], 'Like this', commentId)).result).toEqual({ ok: true, commentId })
    expect((await messages()).map((m) => m.attachments.length)).toEqual([1])
  })

  it('refuses a file that is gone, on another message, on another carousel or named by two replies, and sends nothing', async () => {
    const used = await upload()
    const { commentId } = await comment([used], 'First')
    const free = await upload()
    const reply = (...attachments: string[][]) => replyToSlideComments(claude, { carouselId, replies: attachments.map((attachmentIds) => ({ commentId, messageId: uuid(), text: 'x', attachmentIds })) })
    expect(await reply([free, used, 'gone'])).toEqual({ ok: false, error: 'attachment_not_found', attachmentIds: [used, 'gone'] })
    expect(await reply([free], [free])).toEqual({ ok: false, error: 'attachment_not_found', attachmentIds: [free] })
    const other = await createScratchCarousel(dana, { brandId: 'b1', requestId: uuid() })
    if (!other.ok) throw new Error(other.error)
    expect(await addSlideComment(dana, { carouselId: other.carousel.id, commentId: uuid(), text: 'x', attachmentIds: [free] })).toMatchObject({ error: 'attachment_not_found' })
    expect(await messages()).toHaveLength(1)
    const elsewhere = uuid()
    await addSlideComment(dana, { carouselId: other.carousel.id, commentId: elsewhere, text: 'x' })
    expect((await comment([free], 'x', elsewhere)).result).toEqual({ ok: false, error: 'id_taken' })
    expect(await reply([free])).toMatchObject({ ok: true })
  })

  it("lets an agent send its own files with a signed URL, and open the creator's", async () => {
    const asked = await upload('sketch.png')
    const { commentId } = await comment([asked], 'Like this')
    const opened = await files.getAttachment(claude, { carouselId, attachmentId: asked })
    if (!opened.ok) throw new Error(opened.error)
    expect(opened).toMatchObject({ attachment: { fileName: 'sketch.png', contentType: 'image/png' }, image: { mimeType: 'image/jpeg' } })
    const { search } = new URL(opened.url)
    expect(await (await serve(null, asked, search)).text()).toBe('sketch.png')

    const requested = await files.requestAttachments(claude, { carouselId, files: [{ fileName: "/tmp/it's done.txt", contentType: 'text/plain', sizeBytes: 4 }] })
    if (!requested.ok) throw new Error(requested.error)
    const [{ attachmentId, fileName, partUrl: signed, uploadCommand }] = requested.attachments
    expect([fileName, uploadCommand.includes(`/tmp/it'\\''s done.txt`)]).toEqual(["it's done.txt", true])
    const bytes = new TextEncoder().encode('done')
    expect(await put(attachmentId, bytes, { actor: null })).toEqual({ ok: false, error: 'not_found' })
    expect(await put(attachmentId, bytes, { actor: null, url: signed.replace('{partNumber}', '1') })).toMatchObject({ ok: true })
    expect(await replyToSlideComments(claude, { carouselId, replies: [{ commentId, messageId: uuid(), attachmentIds: [attachmentId] }] })).toMatchObject({ ok: true })
    expect((await messages()).map((m) => m.attachments.map((a) => a.fileName))).toEqual([['sketch.png'], ["it's done.txt"]])
    // A file on a message can't be written over.
    expect(await put(attachmentId, bytes, { actor: null, url: signed.replace('{partNumber}', '1') })).toEqual({ ok: false, error: 'not_found' })
  })

  it('is closed to anyone else, and never runs in the browser', async () => {
    const id = await upload('page.html', 'text/html', '<script>alert(1)</script>')
    await comment([id])
    expect(await files.startAttachment(eve, { carouselId, attachmentId: uuid(), fileName: 'x', sizeBytes: 1 })).toEqual({ ok: false, error: 'not_found' })
    expect(await files.getAttachment(eve, { carouselId, attachmentId: id })).toMatchObject({ ok: false })
    for (const actor of [eve, null]) expect((await serve(actor, id)).status).toBe(404)
    expect((await serve(null, id, '?expires=9999999999&sig=nope')).status).toBe(404)
    const own = await serve(dana, id, '?download=1')
    expect([own.headers.get('content-security-policy'), own.headers.get('x-content-type-options'), own.headers.get('content-disposition')]).toEqual([expect.stringContaining('sandbox'), 'nosniff', expect.stringContaining('page.html')])
  })

  it('deletes the files with their message, with the thread and with the carousel', async () => {
    const { commentId } = await comment([await upload('first.png')])
    const messageId = uuid()
    await replyToSlideComments(dana, { carouselId, replies: [{ commentId, messageId, attachmentIds: [await upload('second.png')] }] })
    await deleteSlideComment(dana, { carouselId, messageId })
    expect(objects.size).toBe(1)
    await replyToSlideComments(dana, { carouselId, replies: [{ commentId, messageId: uuid(), attachmentIds: [await upload('third.png')] }] })
    await deleteSlideComment(dana, { carouselId, messageId: commentId })
    expect(objects.size).toBe(0)
    await comment([await upload('fourth.png')])
    await deleteCarousel(dana, { carouselId })
    expect(objects.size).toBe(0)
    expect(harness.current.sqlite.prepare('SELECT count(*) AS n FROM carousel_comment_attachment').get()).toEqual({ n: 0 })
  })

  it('removes a file that was never sent after a week, and keeps the ones on messages', async () => {
    const sent = await upload('sent.png')
    await comment([sent])
    await upload('unsent.png')
    const count = () => (harness.current.sqlite.prepare('SELECT count(*) AS n FROM carousel_comment_attachment').get() as { n: number }).n
    await files.pruneCommentAttachments(new Date(Date.now() + 6 * 86_400_000))
    expect(count()).toBe(2)
    await files.pruneCommentAttachments(new Date(Date.now() + 8 * 86_400_000))
    expect([count(), (await messages())[0].attachments[0].id, etags.size, pending.size]).toEqual([1, sent, 0, 0])
  })
})
