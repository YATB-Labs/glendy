import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
/** What the ffmpeg container answers, by path. */
const container = vi.hoisted(() => ({ answer: (path: string): Response => new Response(path) }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: async (_key: string, path: string) => container.answer(path) }))

const { finalizeMediaUpload, requestMediaUpload } = await import('#/server/library/media-upload')
const { pruneVideoUploads, receiveVideoPart, withUploadedCover } = await import('./agent-upload')
const { completeUpload, PART_BYTES } = await import('./media')
const { DOWNLOAD_PART_BYTES, VideoImportWorkflow } = await import('./import-video')

type Bytes = Uint8Array<ArrayBuffer>
const objects = new Map<string, { bytes: Bytes; customMetadata?: Record<string, string> }>()
const parts = new Map<string, Map<number, Bytes>>()
/** Set to make the next complete() lose its answer after R2 has joined the parts. */
let dropNextComplete = false
const read = async (body: ReadableStream | Bytes | ArrayBuffer | string) => new Uint8Array(await new Response(body).arrayBuffer())
const multipart = (key: string) => ({
  uploadId: key,
  uploadPart: async (partNumber: number, body: ReadableStream | Bytes) => {
    parts.get(key)!.set(partNumber, await read(body))
    return { partNumber, etag: `etag-${partNumber}` }
  },
  abort: async () => void parts.delete(key),
  complete: async (sent: { partNumber: number; etag: string }[]) => {
    const pending = parts.get(key)
    if (!pending || sent.some((p) => p.etag !== `etag-${p.partNumber}`)) throw new Error('NoSuchUpload')
    parts.delete(key)
    objects.set(key, { bytes: new Uint8Array(Buffer.concat(sent.map((p) => pending.get(p.partNumber)!))) })
    if (dropNextComplete) {
      dropNextComplete = false
      throw new Error('network lost')
    }
  },
})
Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  IMAGES: { input: () => ({ transform: () => ({ output: async () => ({ response: () => new Response(new Uint8Array([0xff, 0xd8, 1])) }) }) }) },
  MEDIA: {
    createMultipartUpload: async (key: string) => (parts.set(key, new Map()), multipart(key)),
    resumeMultipartUpload: (key: string) => multipart(key),
    head: async (key: string) => (objects.has(key) ? {} : null),
    get: async (key: string, { range }: { range?: { offset: number; length: number } } = {}) =>
      objects.has(key) ? { arrayBuffer: async () => objects.get(key)!.bytes.slice(range?.offset, range && range.offset + range.length).buffer } : null,
    put: async (key: string, body: ArrayBuffer | string, options?: { customMetadata?: Record<string, string> }) => void objects.set(key, { bytes: await read(body), ...options }),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, o]) => ({ key, customMetadata: o.customMetadata })) }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((key) => objects.delete(key)),
  },
})

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const mp4 = (size: number): Bytes => {
  const file = new Uint8Array(size).map((_, i) => i % 251)
  file.set(new TextEncoder().encode('\0\0\0\x18ftyp'))
  return file
}
const SMALL = mp4(1000)
const readable = (path: string) =>
  path === '/probe'
    ? Response.json({ durationMs: 17_000, width: 1920, height: 1080, hasAudio: true, fps: 30 })
    : Response.json({ frames: [{ timeMs: 100, width: 1080, height: 1920, jpeg: 'AAAA' }] })
const keys = (prefix: string) => [...objects.keys()].filter((key) => key.startsWith(prefix))
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

beforeEach(() => {
  objects.clear()
  parts.clear()
  container.answer = readable
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'u1', 'Dana', 1), ('b2', 'u2', 'Eve', 1);
  `)
})

async function requested(size: number) {
  const result = await requestMediaUpload(dana, { files: [{ fileName: "/Users/dana/it's a clip.mp4", contentType: 'video/mp4', size }] })
  if (!result.ok || !('partUrl' in result.uploads[0])) throw new Error('no video slot')
  return result.uploads[0]
}
type Slot = Awaited<ReturnType<typeof requested>>
const partOf = (file: Bytes, n: number) => file.slice((n - 1) * PART_BYTES, n * PART_BYTES)
const put = (slot: Slot, n: number, body: Bytes, { url = slot.partUrl, token = slot.uploadToken, now = Date.now() } = {}) =>
  receiveVideoPart(token, String(n), new Request(url.replace('{partNumber}', String(n)), { method: 'PUT', body, headers: { 'content-length': String(body.length) } }), now)
const finalize = async (slot: Slot, actor = dana) => (await finalizeMediaUpload(actor, { uploadTokens: [slot.uploadToken] })).results[0]
async function uploaded(file = SMALL) {
  const slot = await requested(file.length)
  await put(slot, 1, file)
  return slot
}

describe('a video through request_media_upload and finalize_media_upload', () => {
  it('goes up in parts, in any order and repeated, and is ready to post with what ffmpeg read', async () => {
    const file = mp4(PART_BYTES + 10)
    const slot = await requested(file.length)
    expect(slot).toMatchObject({ partCount: 2, partBytes: PART_BYTES })
    expect(slot.uploadCommand).toContain(String.raw`if='/Users/dana/it'\''s a clip.mp4'`)
    expect(await put(slot, 2, partOf(file, 2))).toMatchObject({ ok: true })
    expect(await finalize(slot)).toMatchObject({ ok: false, error: 'not_uploaded', missingParts: [1] })
    expect(await put(slot, 1, partOf(file, 1).reverse())).toMatchObject({ ok: true })
    expect(await put(slot, 1, partOf(file, 1))).toMatchObject({ ok: true })

    const done = await finalize(slot)
    // The size is the frame's: this video is filmed sideways and turned upright by its metadata.
    expect(done).toEqual({ uploadToken: slot.uploadToken, ok: true, mediaId: slot.uploadToken, brandId: 'b1', kind: 'video', sizeBytes: file.length, durationMs: 17_000, width: 1080, height: 1920 })
    expect(Buffer.compare(objects.get(`brands/b1/media/${slot.uploadToken}`)!.bytes, file)).toBe(0)
    expect(keys(`brands/b1/media/${slot.uploadToken}.poster`)).toHaveLength(1)
    expect(keys('staging/')).toEqual([])
    expect(rows('SELECT status, file_name, duration_ms FROM media')).toEqual([{ status: 'ready', file_name: "it's a clip.mp4", duration_ms: 17_000 }])
    expect(await finalize(slot)).toEqual(done)
    expect(await put(slot, 1, partOf(file, 1))).toEqual({ ok: false, error: 'not_found' })
  })

  it('takes a part only at its URL, before it expires, with the exact size of that part', async () => {
    const slot = await requested(SMALL.length)
    const other = await requested(SMALL.length)
    expect(await put(slot, 1, SMALL, { url: slot.partUrl.replace(/sig=[^&]+/, 'sig=AAAA') })).toEqual({ ok: false, error: 'forbidden' })
    expect(await put(slot, 1, SMALL, { token: other.uploadToken })).toEqual({ ok: false, error: 'forbidden' })
    expect(await put(slot, 1, SMALL, { now: new Date(slot.expiresAt).getTime() + 1000 })).toEqual({ ok: false, error: 'forbidden' })
    for (const [n, body] of [[1, SMALL.slice(1)], [2, SMALL], [0, SMALL]] as const) expect(await put(slot, n, body)).toEqual({ ok: false, error: 'bad_part' })
    expect(keys('staging/')).toEqual([])
  })

  it('takes a video up to 1 GiB, and an image still only up to 10 MiB', async () => {
    const file = (contentType: 'video/quicktime' | 'image/png', size: number) => requestMediaUpload(dana, { files: [{ fileName: 'a', contentType, size }] })
    expect(await file('video/quicktime', 1024 ** 3)).toMatchObject({ ok: true, uploads: [{ partCount: 41 }] })
    await expect(file('video/quicktime', 1024 ** 3 + 1)).rejects.toThrow()
    await expect(file('image/png', 10 * 1024 ** 2 + 1)).rejects.toThrow()
  })

  it('takes images and videos in one call', async () => {
    const result = await requestMediaUpload(dana, { files: [{ fileName: 'a.mp4', contentType: 'video/mp4', size: 10 }, { fileName: 'b.png', contentType: 'image/png', size: 10 }] })
    if (!result.ok) throw new Error(result.error)
    expect(result.uploads.map((u) => 'partUrl' in u)).toEqual([true, false])
    expect(result.curlExample).toContain("'b.png'")
  })

  it("is not_found for another user, and leaves the owner's upload alone", async () => {
    const slot = await uploaded()
    expect(await finalize(slot, eve)).toMatchObject({ ok: false, error: 'not_found' })
    expect(await finalize(slot)).toMatchObject({ ok: true })
  })

  it('finishes when R2 joined the parts but the answer was lost, and when two finalizes race', async () => {
    dropNextComplete = true
    expect(await finalize(await uploaded())).toMatchObject({ ok: true })
    const slot = await uploaded()
    expect(await Promise.all([finalize(slot), finalize(slot)])).toMatchObject([{ ok: true }, { ok: true }])
  })

  it('finishes when another finalize joined the parts and removed their etags after the first look', async () => {
    const slot = await uploaded()
    const { list } = env.MEDIA
    env.MEDIA.list = (async (options: R2ListOptions) => {
      env.MEDIA.list = list
      await finalize(slot)
      return list(options)
    }) as typeof list
    expect(await finalize(slot)).toMatchObject({ ok: true, durationMs: 17_000 })
  })

  it("can't be completed the composer's way, which would skip reading its length", async () => {
    const slot = await uploaded()
    expect(await completeUpload(dana, { mediaId: slot.uploadToken, parts: [{ partNumber: 1, etag: 'etag-1' }] })).toEqual({ ok: false, error: 'not_found' })
    expect(rows('SELECT status FROM media')).toEqual([{ status: 'uploading' }])
  })

  it('can be finalized again after the container fails', async () => {
    const slot = await uploaded()
    for (const error of ['internal', 'ffmpeg_killed', 'source_unavailable']) {
      container.answer = () => Response.json({ error }, { status: 500 })
      expect(await finalize(slot)).toMatchObject({ ok: false, error: 'processing_failed' })
    }
    expect(rows('SELECT status FROM media')).toEqual([{ status: 'uploading' }])
    container.answer = readable
    expect(await finalize(slot)).toMatchObject({ ok: true, durationMs: 17_000 })
  })

  it('is invalid_video for a file that is no MP4 or MOV, that ffmpeg cannot read, or that has no picture', async () => {
    const png = new Uint8Array(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
    expect(await finalize(await uploaded(png))).toMatchObject({ ok: false, error: 'invalid_video' })
    const failure = (error: string, status: number) => Response.json({ error, detail: 'x' }, { status })
    for (const answer of [
      () => failure('ffmpeg_failed', 500),
      (path: string) => (path === '/probe' ? readable(path) : failure('no_frame', 422)),
      () => Response.json({ durationMs: 0, hasAudio: false }),
    ]) {
      container.answer = answer
      const slot = await uploaded()
      expect(await finalize(slot)).toMatchObject({ ok: false, error: 'invalid_video' })
      expect(await finalize(slot)).toMatchObject({ ok: false, error: 'invalid_video' })
    }
    expect(rows(`SELECT count(*) AS n FROM media WHERE status = 'ready'`)).toEqual([{ n: 0 }])
  })

  it('is removed after a week unfinished, with its file; a ready one stays', async () => {
    const ready = await uploaded()
    await finalize(ready)
    const broken = await uploaded()
    container.answer = () => Response.json({ error: 'ffmpeg_failed' }, { status: 500 })
    await finalize(broken)
    await pruneVideoUploads(new Date(Date.now() + 6 * 86_400_000))
    expect(rows('SELECT id FROM media')).toHaveLength(2)
    await pruneVideoUploads(new Date(Date.now() + 8 * 86_400_000))
    expect(rows('SELECT id FROM media')).toEqual([{ id: ready.uploadToken }])
    expect(keys(`brands/b1/media/${broken.uploadToken}`)).toEqual([])
    expect(keys(`brands/b1/media/${ready.uploadToken}`)).toHaveLength(2)
  })
})

describe('a video at a public URL, through videoUrls', () => {
  /** What each instance of the import Workflow gave; absent while it runs. */
  const outputs = new Map<string, unknown>()
  let runs: Promise<unknown>[] = []
  /** How often a step ran before it gave up or passed. */
  let attempts = 0
  const step = {
    do: async (_name: string, _config: unknown, fn: () => Promise<unknown>) => {
      for (attempts = 1; ; attempts++) {
        try {
          return await fn()
        } catch (error) {
          if (attempts === 3) throw error
        }
      }
    },
  }
  const start = (id: string, payload: unknown) => new VideoImportWorkflow(undefined as never, undefined as never).run({ payload } as never, step as never).then((output) => outputs.set(id, output))
  let host: (url: string) => Response | Promise<Response>

  beforeEach(() => {
    outputs.clear()
    runs = []
    env.VIDEO_IMPORT = {
      createBatch: async (batch: { id: string; params: unknown }[]) => void runs.push(...batch.map(({ id, params }) => start(id, params))),
      get: async (id: string) => ({ status: async () => (outputs.has(id) ? { status: 'complete', output: outputs.get(id) } : { status: 'running' }) }),
    } as never
    vi.stubGlobal('fetch', async (url: string) => host(url))
    return () => void vi.unstubAllGlobals()
  })

  const LINK = 'https://cdn.example.com/clips/my%20reel.mp4'
  const request = async (...videoUrls: string[]) => {
    const result = await requestMediaUpload(dana, { videoUrls })
    if (!result.ok) throw new Error(result.error)
    return result.uploads as { sourceUrl: string; uploadToken: string }[]
  }
  const imported = async (url = LINK) => {
    const [{ uploadToken }] = await request(url)
    await Promise.all(runs)
    return { uploadToken, result: (await finalizeMediaUpload(dana, { uploadTokens: [uploadToken] })).results[0] }
  }

  it('is downloaded in parts and ready to post, through a redirect and with no stated length', async () => {
    const file = mp4(2 * DOWNLOAD_PART_BYTES + 10)
    host = (url) => (url === LINK ? new Response(null, { status: 302, headers: { location: 'https://files.example.com/a' } }) : new Response(file, { headers: { 'content-type': 'application/octet-stream' } }))
    const { uploadToken, result } = await imported()
    expect(result).toEqual({ uploadToken, ok: true, mediaId: uploadToken, brandId: 'b1', kind: 'video', sizeBytes: file.length, durationMs: 17_000, width: 1080, height: 1920 })
    expect(Buffer.compare(objects.get(`brands/b1/media/${uploadToken}`)!.bytes, file)).toBe(0)
    expect(rows('SELECT status, file_name, content_type, size_bytes FROM media')).toEqual([{ status: 'ready', file_name: 'my reel.mp4', content_type: 'video/mp4', size_bytes: file.length }])
    expect((await finalizeMediaUpload(dana, { uploadTokens: [uploadToken] })).results[0]).toEqual(result)
    expect((await finalizeMediaUpload(eve, { uploadTokens: [uploadToken] })).results[0]).toMatchObject({ error: 'not_found' })
  })

  it('takes a MOV, and a file that ends exactly at a part', async () => {
    const mov = mp4(DOWNLOAD_PART_BYTES)
    mov.set(new TextEncoder().encode('qt  '), 8)
    host = () => new Response(mov)
    expect((await imported()).result).toMatchObject({ ok: true, sizeBytes: DOWNLOAD_PART_BYTES })
    expect(rows('SELECT content_type FROM media')).toEqual([{ content_type: 'video/quicktime' }])
  })

  it('is in_progress while it downloads, and ready on a later call', async () => {
    let send: (response: Response) => void = () => {}
    host = () => new Promise((resolve) => (send = resolve))
    const [{ uploadToken }] = await request(LINK)
    vi.useFakeTimers()
    try {
      const waiting = finalizeMediaUpload(dana, { uploadTokens: [uploadToken] })
      await vi.advanceTimersByTimeAsync(21_000)
      expect((await waiting).results[0]).toEqual({ uploadToken, ok: false, error: 'in_progress' })
    } finally {
      vi.useRealTimers()
    }
    expect(await completeUpload(dana, { mediaId: uploadToken, parts: [{ partNumber: 1, etag: 'x' }] })).toEqual({ ok: false, error: 'not_found' })
    send(new Response(SMALL))
    await Promise.all(runs)
    expect((await finalizeMediaUpload(dana, { uploadTokens: [uploadToken] })).results[0]).toMatchObject({ ok: true })
  })

  it('refuses a link that is not public HTTPS before it stores anything, and one that redirects there', async () => {
    for (const url of ['http://cdn.example.com/a.mp4', 'https://127.0.0.1/a.mp4', 'https://glendy.test/a.mp4', 'nope']) {
      expect(await requestMediaUpload(dana, { videoUrls: [LINK, url] })).toEqual({ ok: false, error: 'blocked_url', url })
    }
    expect(await requestMediaUpload(dana, {})).toEqual({ ok: false, error: 'invalid_source' })
    expect(rows('SELECT id FROM media')).toEqual([])
    host = () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest' } })
    expect((await imported()).result).toMatchObject({ ok: false, error: 'blocked_url' })
  })

  it('keeps the link as given, and takes at most 20 an hour that never became ready', async () => {
    host = () => new Response('gone', { status: 404 })
    const link = 'https://CDN.example.com/my reel.mp4'
    for (let i = 0; i < 4; i++) expect((await request(link, link, link, link, link)).map((u) => u.sourceUrl)).toEqual(Array(5).fill(link))
    await Promise.all(runs)
    expect(await requestMediaUpload(dana, { videoUrls: [link], files: [{ fileName: 'a.mp4', contentType: 'video/mp4', size: 10 }] })).toEqual({ ok: false, error: 'rate_limited' })
    expect(rows('SELECT count(*) AS n FROM media')).toEqual([{ n: 20 }])
    harness.current.sqlite.exec(`UPDATE media SET created_at = created_at - 3600001`)
    expect(await request(link)).toHaveLength(1)
  })

  it('says why a download failed, tries again only when that may help, and leaves no file', async () => {
    const huge = { headers: { 'content-length': String(1024 ** 3 + 1) } }
    const cut = () => {
      let sent = false
      return new Response(new ReadableStream({ type: 'bytes', pull: (c) => (sent ? c.error(new Error('Network connection lost.')) : ((sent = true), c.enqueue(mp4(DOWNLOAD_PART_BYTES)))) }))
    }
    const cases: [() => Response, string, number][] = [
      [() => new Response('gone', { status: 404 }), 'fetch_failed', 1],
      [() => new Response('busy', { status: 503 }), 'fetch_failed', 3],
      [() => { throw new Error('no such host') }, 'fetch_failed', 3],
      [cut, 'fetch_failed', 3],
      [() => new Response(SMALL, huge), 'too_large', 1],
      [() => new Response('<!doctype html><title>Watch</title>'), 'invalid_video', 1],
      [() => new Response(null), 'invalid_video', 1],
    ]
    for (const [answer, error, tries] of cases) {
      host = answer
      expect((await imported()).result).toMatchObject({ ok: false, error })
      expect(attempts, error).toBe(tries)
    }
    expect(keys('brands/')).toEqual([])
    expect(parts.size).toBe(0)
  })
})

describe('withUploadedCover', () => {
  beforeEach(() => {
    harness.current.sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key) VALUES
        ('as_1', 'b1', 'u1', 'photo', 'upload', 'ready', 'cover.png', 'image/png', 4, 'brands/b1/library/as_1'),
        ('as_2', 'b2', 'u2', 'photo', 'upload', 'ready', 'eve.png', 'image/png', 4, 'brands/b2/library/as_2');
    `)
    for (const key of ['brands/b1/library/as_1', 'brands/b2/library/as_2']) objects.set(key, { bytes: new Uint8Array(4) })
  })
  const cover = (mediaId: string) => ({ cover: { kind: 'image', mediaId }, trial: { shareIfGood: true } })

  it('copies the picture into a ready JPEG of the brand, once', async () => {
    expect(await withUploadedCover(dana, 'b1', cover('as_1'))).toEqual(cover('cover-as_1'))
    expect(await withUploadedCover(dana, 'b1', cover('as_1'))).toEqual(cover('cover-as_1'))
    expect(rows('SELECT id, brand_id, kind, status, content_type, size_bytes FROM media')).toEqual([{ id: 'cover-as_1', brand_id: 'b1', kind: 'image', status: 'ready', content_type: 'image/jpeg', size_bytes: 3 }])
    expect(keys('brands/b1/media/')).toEqual(['brands/b1/media/cover-as_1'])
  })

  it("leaves another brand's picture, a media id, a frame and no cover as they are", async () => {
    for (const settings of [cover('as_2'), cover('m1'), { cover: { kind: 'frame', ms: 10 } }, {}]) expect(await withUploadedCover(dana, 'b1', settings)).toEqual(settings)
    expect(rows('SELECT id FROM media')).toEqual([])
  })
})
