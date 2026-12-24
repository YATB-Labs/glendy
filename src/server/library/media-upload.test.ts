import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { imageSize } from '#/lib/styles'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('images never reach the container')) }))

const { finalizeMediaUpload, pruneMediaUploads, receiveMediaUpload, requestMediaUpload, UPLOAD_URL_SECONDS } = await import('./media-upload')
const { listBrandAssets } = await import('./assets')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }

const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
const NOT_AN_IMAGE = new TextEncoder().encode('%PDF-1.7 renamed to photo.jpg')

/** The MEDIA bucket, keyed by object key. */
const objects = new Map<string, Uint8Array>()
const stagedCount = () => [...objects.keys()].filter((key) => key.startsWith('staging/')).length

type Slot = Extract<Extract<Awaited<ReturnType<typeof requestMediaUpload>>, { ok: true }>['uploads'][number], { uploadUrl: string }>
/** Every file here is an image; agent-upload.test.ts covers videos. */
const isImage = (upload: Slot | object): upload is Slot => 'uploadUrl' in upload
/** PUTs bytes to a slot's URL, as curl does: the slot's headers, with content-length from the body. */
const put = (slot: Slot, bytes: Uint8Array, headers: Record<string, string> = {}, now?: Date) =>
  receiveMediaUpload(slot.uploadToken, new Request(slot.uploadUrl, { method: 'PUT', headers: { 'content-type': slot.headers['content-type'], ...headers }, body: bytes as Uint8Array<ArrayBuffer> }), now)

// Cloudflare Images decodes what imageSize can read; a file cut short fails the full decode.
const decodable = async (stream: ReadableStream<Uint8Array>) => {
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  const size = imageSize(bytes, 'image/png')
  if (!size || bytes.byteLength < PNG.byteLength) throw new Error('decode failed')
  return size
}

Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  ASSET_ANALYZE: { create: async () => {} },
  MEDIA: {
    get: async (key: string) => {
      const bytes = objects.get(key)
      return bytes ? { size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer } : null
    },
    put: async (key: string, bytes: Uint8Array) => void objects.set(key, bytes),
    delete: async (keys: string | string[]) => [keys].flat().forEach((key) => objects.delete(key)),
  },
  IMAGES: {
    info: async (stream: ReadableStream<Uint8Array>) => ({ format: 'image/png', fileSize: 1, ...(await decodable(stream)) }),
    input: (stream: ReadableStream<Uint8Array>) => ({
      transform: () => ({
        output: async () => {
          await decodable(stream)
          return { response: () => new Response('jpeg') }
        },
      }),
    }),
  },
})

beforeEach(() => {
  objects.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'u1', 'Dana', 1), ('b2', 'u2', 'Eve', 1), ('b3', 'u1', 'Dana two', 2);
  `)
})

const png = (overrides: Record<string, unknown> = {}) => ({ fileName: '/Users/dana/Desktop/hero.png', contentType: 'image/png' as const, size: PNG.byteLength, ...overrides })

async function requested(actor = dana, files = [png()], brandId?: string) {
  const result = await requestMediaUpload(actor, { brandId, files })
  if (!result.ok) throw new Error(result.error)
  return { ...result, uploads: result.uploads.filter(isImage) }
}

describe('requestMediaUpload', () => {
  it('mints one signed Glendy PUT URL per file, with the headers to send and the curl command for the first', async () => {
    const now = new Date('2026-12-17T10:00:00Z')
    const result = await requestMediaUpload(dana, { brandId: 'b3', files: [png(), png({ fileName: 'b.png', name: 'Second' })] }, now)
    if (!result.ok) throw new Error(result.error)
    expect(result.brandId).toBe('b3')
    expect(result.uploads).toHaveLength(2)
    const [first] = result.uploads.filter(isImage)
    const url = new URL(first.uploadUrl)
    expect(url.origin + url.pathname).toBe(`https://glendy.test/api/media-uploads/${first.uploadToken}`)
    expect(url.searchParams.get('expires')).toBe(String(now.getTime() / 1000 + UPLOAD_URL_SECONDS))
    expect(first).toMatchObject({ method: 'PUT', headers: { 'content-type': 'image/png', 'content-length': String(PNG.byteLength) }, expiresAt: '2026-12-17T10:15:00.000Z' })
    expect(result.curlExample).toBe(
      `curl -sS -f -X PUT -H 'content-type: image/png' -H 'content-length: ${PNG.byteLength}' --upload-file '/Users/dana/Desktop/hero.png' '${first.uploadUrl}'`,
    )
  })

  it('takes the full 20 files in one call', async () => {
    const files = Array.from({ length: 20 }, (_, i) => png({ fileName: `${i}.png` }))
    expect((await requested(dana, files)).uploads.map((u) => u.fileName)).toEqual(files.map((f) => f.fileName))
  })

  it("refuses a brand the user doesn't own and uses the first brand when none is named", async () => {
    expect(await requestMediaUpload(eve, { brandId: 'b1', files: [png()] })).toEqual({ ok: false, error: 'not_found' })
    expect((await requested()).brandId).toBe('b1')
  })

  it('rejects types other than JPEG, PNG, WebP, GIF and AVIF, and files over 10 MiB', async () => {
    await expect(requestMediaUpload(dana, { files: [png({ contentType: 'image/svg+xml' })] })).rejects.toThrow()
    await expect(requestMediaUpload(dana, { files: [png({ contentType: 'application/pdf' })] })).rejects.toThrow()
    await expect(requestMediaUpload(dana, { files: [png({ size: 10 * 1024 * 1024 + 1 })] })).rejects.toThrow()
  })

  it('is rate limited per user', async () => {
    const keys: string[] = []
    Object.assign(env, { MEDIA_UPLOAD_LIMITER: { limit: async ({ key }: { key: string }) => ({ success: !keys.includes(key) && Boolean(keys.push(key)) }) } })
    try {
      expect((await requestMediaUpload(dana, { files: [png()] })).ok).toBe(true)
      expect(await requestMediaUpload(dana, { files: [png()] })).toEqual({ ok: false, error: 'rate_limited' })
      expect((await requestMediaUpload(eve, { files: [png()] })).ok).toBe(true)
    } finally {
      Object.assign(env, { MEDIA_UPLOAD_LIMITER: undefined })
    }
  })
})

describe('receiveMediaUpload', () => {
  it('stores the file under staging/ and lets a retried PUT replace it', async () => {
    const { uploads } = await requested()
    expect(await put(uploads[0], PNG.slice().reverse())).toEqual({ ok: true })
    expect(await put(uploads[0], PNG)).toEqual({ ok: true })
    expect(objects.get(`staging/b1/${uploads[0].uploadToken}`)).toEqual(PNG)
  })

  it('takes only the declared type and exact size, with a valid signature, before it expires', async () => {
    const { uploads } = await requested()
    const [slot] = uploads
    expect(await put(slot, PNG, { 'content-type': 'image/jpeg' })).toEqual({ ok: false, error: 'wrong_content_type' })
    expect(await put(slot, PNG.slice(0, -1))).toEqual({ ok: false, error: 'size_mismatch' })
    expect(await put(slot, new Uint8Array([...PNG, 0]))).toEqual({ ok: false, error: 'size_mismatch' })
    const forged = new URL(slot.uploadUrl)
    forged.searchParams.set('sig', 'AAAA')
    expect(await put({ ...slot, uploadUrl: forged.toString() }, PNG)).toEqual({ ok: false, error: 'forbidden' })
    expect(await put({ ...slot, uploadToken: 'as_other' }, PNG)).toEqual({ ok: false, error: 'forbidden' })
    expect(await put(slot, PNG, {}, new Date(Date.now() + (UPLOAD_URL_SECONDS + 1) * 1000))).toEqual({ ok: false, error: 'forbidden' })
    expect(stagedCount()).toBe(0)
  })

  it('refuses a PUT once the upload is finalized, so nothing replaces a checked file', async () => {
    const { uploads } = await requested()
    await put(uploads[0], PNG)
    await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] })
    expect(await put(uploads[0], PNG)).toEqual({ ok: false, error: 'closed' })
    expect(stagedCount()).toBe(0)
  })
})

describe('finalizeMediaUpload', () => {
  it("moves the uploaded file into the brand's library with its size, and returns the same uploadId again", async () => {
    const { uploads } = await requested(dana, [png({ name: 'Hero shot' })])
    await put(uploads[0], PNG)
    const first = await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] })
    expect(first.results[0]).toMatchObject({ ok: true, brandId: 'b1', uploadId: uploads[0].uploadToken })
    const uploadId = uploads[0].uploadToken
    expect(harness.current.sqlite.prepare('SELECT file_name, name, content_type, width, height FROM brand_asset WHERE id = ?').get(uploadId)).toEqual({
      file_name: 'hero.png',
      name: 'Hero shot',
      content_type: 'image/png',
      width: 1,
      height: 1,
    })
    expect(objects.get(`brands/b1/library/${uploadId}`)).toEqual(PNG)
    expect(stagedCount()).toBe(0)
    expect(await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] })).toEqual(first)
    expect(harness.current.sqlite.prepare("SELECT status, count(*) AS n FROM brand_asset GROUP BY status").all()).toEqual([{ status: 'ready', n: 1 }])
  })

  it("keeps an upload out of the brand's library until it is finalized", async () => {
    const { uploads } = await requested()
    const listed = async () => ((await listBrandAssets(dana, { brandId: 'b1' })) as { assets: { id: string }[] }).assets.map((a) => a.id)
    expect(await listed()).toEqual([])
    await put(uploads[0], PNG)
    await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] })
    expect(await listed()).toEqual([uploads[0].uploadToken])
  })

  it('lists a finalized upload by when it was finalized, not when its URL was requested', async () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000)
    const first = await requestMediaUpload(dana, { files: [png()] }, at(0))
    const second = await requestMediaUpload(dana, { files: [png({ fileName: 'later.png' })] }, at(1))
    if (!first.ok || !second.ok) throw new Error('request failed')
    const [a, b] = [...first.uploads, ...second.uploads].filter(isImage)
    for (const u of [a, b]) await put(u, PNG)
    await finalizeMediaUpload(dana, { uploadTokens: [b.uploadToken] }, at(2))
    await finalizeMediaUpload(dana, { uploadTokens: [a.uploadToken] }, at(3))
    const { assets } = (await listBrandAssets(dana, { brandId: 'b1' })) as { assets: { id: string }[] }
    expect(assets.map((x) => x.id)).toEqual([a.uploadToken, b.uploadToken])
  })

  it('gives each file its own result, so one bad file does not fail the batch', async () => {
    const { uploads } = await requested(dana, [png(), png({ fileName: 'fake.jpg', contentType: 'image/jpeg', size: NOT_AN_IMAGE.byteLength }), png({ fileName: 'never.png' })])
    await put(uploads[0], PNG)
    await put(uploads[1], NOT_AN_IMAGE)
    const { results } = await finalizeMediaUpload(dana, { uploadTokens: [...uploads.map((u) => u.uploadToken), 'mu_unknown'] })
    expect(results.map((r) => (r.ok ? 'ok' : r.error))).toEqual(['ok', 'invalid_image', 'not_uploaded', 'not_found'])
  })

  it('finalizes several files at once, at most four, and keeps the results in token order', async () => {
    const { uploads } = await requested(dana, Array.from({ length: 7 }, (_, i) => png({ fileName: `${i}.png` })))
    for (const u of uploads) await put(u, PNG)
    const get = env.MEDIA.get
    let open = 0
    let most = 0
    Object.assign(env.MEDIA, {
      get: async (key: string) => {
        most = Math.max(most, ++open)
        await new Promise((resolve) => setTimeout(resolve, 5))
        open--
        return get(key)
      },
    })
    try {
      const { results } = await finalizeMediaUpload(dana, { uploadTokens: uploads.map((u) => u.uploadToken) })
      expect(results.map((r) => r.ok && 'uploadId' in r && r.uploadId)).toEqual(uploads.map((u) => u.uploadToken))
    } finally {
      Object.assign(env.MEDIA, { get })
    }
    expect(most).toBe(4)
  })

  it('rejects a non-image renamed to .jpg, a corrupt image and a type other than the one declared, for good', async () => {
    const files = [
      png({ fileName: 'renamed.jpg', contentType: 'image/jpeg', size: NOT_AN_IMAGE.byteLength }),
      png({ fileName: 'cut.png', size: 40 }),
      png({ fileName: 'liar.jpg', contentType: 'image/jpeg' }),
    ]
    const { uploads } = await requested(dana, files)
    await put(uploads[0], NOT_AN_IMAGE)
    await put(uploads[1], PNG.slice(0, 40))
    await put(uploads[2], PNG)
    const tokens = uploads.map((u) => u.uploadToken)
    const errors = async () => (await finalizeMediaUpload(dana, { uploadTokens: tokens })).results.map((r) => (r.ok ? 'ok' : r.error))
    expect(await errors()).toEqual(['invalid_image', 'invalid_image', 'invalid_image'])
    expect(stagedCount()).toBe(0)
    expect(await errors()).toEqual(['invalid_image', 'invalid_image', 'invalid_image'])
    expect(harness.current.sqlite.prepare("SELECT status, error_code, count(*) AS n FROM brand_asset GROUP BY status, error_code").all()).toEqual([
      { status: 'failed', error_code: 'invalid_image', n: 3 },
    ])
  })

  it("is not_found for another user's token, so a token never lands in another brand", async () => {
    const { uploads } = await requested(dana)
    await put(uploads[0], PNG)
    expect((await finalizeMediaUpload(eve, { uploadTokens: [uploads[0].uploadToken] })).results).toEqual([{ uploadToken: uploads[0].uploadToken, ok: false, error: 'not_found' }])
    expect(stagedCount()).toBe(1)
    expect((await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] })).results[0]).toMatchObject({ ok: true, brandId: 'b1' })
  })

  it('says expired once the URL lapsed with nothing uploaded', async () => {
    const { uploads } = await requested()
    const later = new Date(Date.now() + (UPLOAD_URL_SECONDS + 1) * 1000)
    expect((await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] }, later)).results[0]).toMatchObject({ ok: false, error: 'expired' })
  })

  it('answers in_progress while another finalize holds the token', async () => {
    const { uploads } = await requested()
    await put(uploads[0], PNG)
    harness.current.sqlite.prepare("UPDATE brand_asset SET status = 'processing', updated_at = ?").run(Date.now())
    expect((await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken] })).results[0]).toMatchObject({ ok: false, error: 'in_progress' })
  })
})

describe('pruneMediaUploads', () => {
  it('removes unfinished and rejected uploads older than a week, and leaves finished ones', async () => {
    const { uploads } = await requested(dana, [png(), png(), png({ contentType: 'image/jpeg' })])
    await put(uploads[0], PNG)
    await put(uploads[2], PNG)
    await finalizeMediaUpload(dana, { uploadTokens: [uploads[0].uploadToken, uploads[2].uploadToken] })
    const statuses = () => harness.current.sqlite.prepare('SELECT status FROM brand_asset ORDER BY status').all()
    expect(statuses()).toEqual([{ status: 'failed' }, { status: 'ready' }, { status: 'uploading' }])
    await pruneMediaUploads(new Date(Date.now() + 6 * 86_400_000))
    expect(statuses()).toHaveLength(3)
    await pruneMediaUploads(new Date(Date.now() + 8 * 86_400_000))
    expect(statuses()).toEqual([{ status: 'ready' }])
  })
})
