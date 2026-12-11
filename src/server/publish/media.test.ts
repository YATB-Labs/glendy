import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { PART_BYTES, completeUpload, savePoster, serveOwnedMedia, serveOwnedPoster, serveSignedMedia, signedMediaUrl, startUpload, uploadPart } = await import('./media')

/** An in-memory stand-in for the parts of the R2 binding that media.ts uses. */
type Bytes = Uint8Array<ArrayBuffer>
const objects = new Map<string, Bytes>()
const pending = new Map<string, Map<number, Bytes>>()
const bytes = async (body: ReadableStream) => new Uint8Array(await new Response(body).arrayBuffer())
const multipart = (key: string) => ({
  uploadId: key,
  uploadPart: async (partNumber: number, body: ReadableStream) => {
    pending.get(key)!.set(partNumber, await bytes(body))
    return { partNumber, etag: `etag-${partNumber}` }
  },
  complete: async (parts: Array<{ partNumber: number }>) => {
    const chunks = parts.map((p) => pending.get(key)!.get(p.partNumber)!)
    const joined = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
    chunks.reduce((at, c) => (joined.set(c, at), at + c.length), 0)
    objects.set(key, joined)
    return { key, size: joined.length }
  },
})
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  MEDIA: {
    createMultipartUpload: async (key: string) => (pending.set(key, new Map()), multipart(key)),
    resumeMultipartUpload: (key: string) => multipart(key),
    delete: async (key: string) => objects.delete(key),
    put: async (key: string, body: ArrayBuffer) => void objects.set(key, new Uint8Array(body)),
    get: async (key: string, options: { range?: Headers }) => {
      const data = objects.get(key)
      if (!data) return null
      const match = /bytes=(\d+)-(\d+)/.exec(options.range?.get('range') ?? '')
      const range = match ? { offset: Number(match[1]), length: Number(match[2]) - Number(match[1]) + 1 } : undefined
      const slice = range ? data.slice(range.offset, range.offset + range.length) : data
      return {
        size: data.length,
        httpEtag: '"e"',
        range,
        body: new Response(slice).body!,
        writeHttpMetadata: (h: Headers) => h.set('content-type', 'video/mp4'),
      }
    },
  },
})

const dana = { userId: 'u1' }
const stream = (data: Bytes) => new Response(data).body!

beforeEach(() => {
  objects.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
  `)
})

async function uploaded(size: number) {
  const file = new Uint8Array(size)
  for (let i = 0; i < size; i++) file[i] = i % 251
  const opened = await startUpload(dana, {
    brandId: 'b1', fileName: 'a.mp4', contentType: 'video/mp4', sizeBytes: size, durationMs: 1000, width: 1080, height: 1920,
  })
  if (!opened.ok) throw new Error(opened.error)
  const parts = []
  for (let n = 1; n <= opened.partCount; n++) {
    const chunk = file.slice((n - 1) * PART_BYTES, n * PART_BYTES)
    const sent = await uploadPart(dana, { mediaId: opened.mediaId, partNumber: n, contentLength: chunk.length }, stream(chunk))
    if (!sent.ok) throw new Error(sent.error)
    parts.push(sent.part)
  }
  return { file, mediaId: opened.mediaId, done: await completeUpload(dana, { mediaId: opened.mediaId, parts }) }
}

describe('media upload', () => {
  it('joins the parts of a file larger than one part into the stored file', async () => {
    const { file, done } = await uploaded(PART_BYTES + 10)
    expect(done).toMatchObject({ ok: true, media: { status: 'ready', sizeBytes: PART_BYTES + 10 } })
    expect(Buffer.from([...objects.values()][0]).equals(file)).toBe(true)
  })

  it('refuses a part of the wrong size, a part number past the end, and another user', async () => {
    const opened = await startUpload(dana, {
      brandId: 'b1', fileName: 'a.mp4', contentType: 'video/mp4', sizeBytes: 100, durationMs: null, width: null, height: null,
    })
    if (!opened.ok) throw new Error()
    const send = (actor: typeof dana, partNumber: number, length: number) =>
      uploadPart(actor, { mediaId: opened.mediaId, partNumber, contentLength: length }, stream(new Uint8Array(length)))
    expect(await send(dana, 1, 99)).toEqual({ ok: false, error: 'bad_part' })
    expect(await send(dana, 2, 100)).toEqual({ ok: false, error: 'bad_part' })
    expect(await send({ userId: 'u2' }, 1, 100)).toEqual({ ok: false, error: 'not_found' })
    expect(await completeUpload(dana, { mediaId: opened.mediaId, parts: [{ partNumber: 2, etag: 'x' }] })).toEqual({ ok: false, error: 'bad_part' })
  })

  it("refuses another user's brand", async () => {
    expect(
      await startUpload({ userId: 'u2' }, { brandId: 'b1', fileName: 'a.mp4', contentType: 'video/mp4', sizeBytes: 1, durationMs: null, width: null, height: null }),
    ).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('signed media URLs', () => {
  const get = (url: string, headers: Record<string, string> = {}, now?: number) =>
    serveSignedMedia(new URL(url).pathname.split('/')[3], new Request(url, { headers }), now)

  it('serves the file, and a byte range of it', async () => {
    const { file, mediaId } = await uploaded(1000)
    const url = await signedMediaUrl(mediaId)
    expect(url).toMatch(/^https:\/\/glendy\.test\/api\/media\/[\w-]+\/file\?expires=\d+&sig=/)
    const whole = await get(url)
    expect([whole.status, whole.headers.get('content-type'), whole.headers.get('content-length')]).toEqual([200, 'video/mp4', '1000'])
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(file)
    const part = await get(url, { range: 'bytes=10-19' })
    expect([part.status, part.headers.get('content-range'), part.headers.get('content-length')]).toEqual([206, 'bytes 10-19/1000', '10'])
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(file.slice(10, 20))
  })

  it('refuses an expired URL, a changed signature, and a signature moved to another file', async () => {
    const { mediaId } = await uploaded(10)
    const { mediaId: other } = await uploaded(10)
    const url = await signedMediaUrl(mediaId)
    expect((await get(url, {}, Date.now() + 2 * 60 * 60_000)).status).toBe(404)
    // Change the first character for real: a fixed replacement is a no-op when the signature already starts with it.
    expect((await get(url.replace(/sig=(.)/, (_, c) => `sig=${c === 'A' ? 'B' : 'A'}`))).status).toBe(404)
    expect((await get(url.replace(mediaId, other))).status).toBe(404)
  })
})

describe("the owner's media route", () => {
  const get = (actor: { userId: string } | null, mediaId: string, query = '', headers: Record<string, string> = {}) =>
    serveOwnedMedia(actor, mediaId, new Request(`https://glendy.test/api/media/${mediaId}/file${query}`, { headers }))

  it('serves the file and a byte range of it to its owner, and as a download when asked', async () => {
    const { file, mediaId } = await uploaded(1000)
    const whole = await get(dana, mediaId)
    expect([whole.status, whole.headers.get('cache-control'), whole.headers.get('content-disposition')]).toEqual([200, 'private, max-age=31536000, immutable', null])
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(file)
    const part = await get(dana, mediaId, '', { range: 'bytes=10-19' })
    expect([part.status, part.headers.get('content-range')]).toEqual([206, 'bytes 10-19/1000'])
    expect((await get(dana, mediaId, '?download=1')).headers.get('content-disposition')).toMatch(/^attachment; filename="/)
  })

  it('is a 404 for anyone else, and without a session', async () => {
    const { mediaId } = await uploaded(10)
    expect((await get({ userId: 'u2' }, mediaId)).status).toBe(404)
    expect((await get(null, mediaId)).status).toBe(404)
  })
})

describe("a video's poster", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3]).buffer
  const get = (actor: { userId: string } | null, mediaId: string) => serveOwnedPoster(actor, mediaId, new Request(`https://glendy.test/api/media/${mediaId}/poster`))

  it('saves a JPEG for its owner, which reads it back, and is a 404 before one is saved', async () => {
    const { mediaId } = await uploaded(10)
    expect((await get(dana, mediaId)).status).toBe(404)
    expect(await savePoster(dana, mediaId, jpeg)).toEqual({ ok: true })
    const served = await get(dana, mediaId)
    expect([served.status, [...new Uint8Array(await served.arrayBuffer())]]).toEqual([200, [0xff, 0xd8, 1, 2, 3]])
  })

  it('refuses anything but a JPEG, and anyone but the owner', async () => {
    const { mediaId } = await uploaded(10)
    expect(await savePoster(dana, mediaId, new Uint8Array([0x89, 0x50]).buffer)).toEqual({ ok: false, error: 'bad_poster' })
    expect(await savePoster({ userId: 'u2' }, mediaId, jpeg)).toEqual({ ok: false, error: 'not_found' })
    await savePoster(dana, mediaId, jpeg)
    expect((await get({ userId: 'u2' }, mediaId)).status).toBe(404)
  })
})
