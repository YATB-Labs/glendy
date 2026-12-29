import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { MAX_INLINE_UPLOAD_BYTES, sniffImageType, uploadMedia } = await import('./upload-media')
const { validateRemoteUrl } = await import('#/server/remote-file')
const { MAX_BRAND_ASSET_BYTES } = await import('./assets')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }

const bucket = new Map<string, { bytes: Uint8Array; contentType?: string }>()
const started: { id: string; params: unknown }[] = []

// Valid 1x1 PNG (67 bytes)
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const TINY_PNG = new Uint8Array(Buffer.from(TINY_PNG_B64, 'base64'))
const TINY_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const TINY_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
const TINY_GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00])
const TINY_AVIF = new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])

Object.assign(env, {
  BETTER_AUTH_URL: 'https://app.example.test',
  ASSET_ANALYZE: {
    create: async (instance: { id: string; params: unknown }) => void started.push(instance),
  },
  MEDIA: {
    put: async (key: string, bytes: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) =>
      void bucket.set(key, { bytes, contentType: options?.httpMetadata?.contentType }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((key) => bucket.delete(key)),
  },
})

beforeEach(() => {
  bucket.clear()
  started.length = 0
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
  `)
})

describe('sniffImageType', () => {
  it('recognizes JPEG, PNG, WebP, GIF, and AVIF and rejects non-images', () => {
    expect(sniffImageType(TINY_JPEG)).toBe('image/jpeg')
    expect(sniffImageType(TINY_PNG)).toBe('image/png')
    expect(sniffImageType(TINY_WEBP)).toBe('image/webp')
    expect(sniffImageType(TINY_GIF)).toBe('image/gif')
    expect(sniffImageType(TINY_AVIF)).toBe('image/avif')
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull()
    expect(sniffImageType(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]))).toBeNull()
  })
})

describe('validateRemoteUrl (SSRF protection)', () => {
  it('allows public HTTPS URLs and blocks private, loopback, IP-literal, non-HTTPS, and self hosts', () => {
    expect(validateRemoteUrl('https://cdn.example.com/photos/hero.jpg')?.hostname).toBe('cdn.example.com')
    expect(validateRemoteUrl('https://cdn.example.com:443/hero.png')?.hostname).toBe('cdn.example.com')

    const blocked = [
      'http://cdn.example.com/hero.png',
      'file:///etc/passwd',
      'https://127.0.0.1/hero.png',
      'https://10.0.0.1/hero.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://2130706433/hero.png',
      'https://[::1]/hero.png',
      'https://[::ffff:127.0.0.1]/hero.png',
      'https://[fe80::1]/hero.png',
      'https://localhost/hero.png',
      'https://sub.localhost/hero.png',
      'https://service.internal/hero.png',
      'https://printer.local/hero.png',
      'https://router.home.arpa/hero.png',
      'https://intranet/hero.png',
      'https://user:pass@cdn.example.com/hero.png',
      'https://cdn.example.com:8443/hero.png',
      'https://app.example.test/api/brands/b1/assets',
      'https://dev.app.example.test/photo.png',
    ]
    for (const url of blocked) {
      expect(validateRemoteUrl(url), url).toBeNull()
    }
  })
})

describe('uploadMedia (base64 inline)', () => {
  it('uploads raw base64 and data URIs into the brand library, detects dimensions, and queues analysis', async () => {
    const res = await uploadMedia(dana, {
      dataBase64: `data:image/png;base64,${TINY_PNG_B64}`,
      fileName: 'coffee.png',
      name: 'Morning espresso',
    })
    expect(res).toMatchObject({
      ok: true,
      brandId: 'b1',
      name: 'Morning espresso',
      kind: 'photo',
      contentType: 'image/png',
      sizeBytes: TINY_PNG.byteLength,
      width: 1,
      height: 1,
      analysis: 'queued',
    })
    if (!res.ok) throw new Error(res.error)
    expect(res.uploadId).toMatch(/^as_[0-9a-f]{12}$/)
    expect(bucket.get(`brands/b1/library/${res.uploadId}`)?.bytes).toEqual(TINY_PNG)
    expect(started).toEqual([{ id: `${res.uploadId}-1`, params: { assetId: res.uploadId, attempt: 1 } }])
  })

  it('rejects missing/both sources, bad base64, mismatched mime, SVG/video, oversized payloads, and foreign brands', async () => {
    expect(await uploadMedia(dana, {})).toEqual({ ok: false, error: 'invalid_source' })
    expect(await uploadMedia(dana, { dataBase64: TINY_PNG_B64, sourceUrl: 'https://cdn.example.com/a.png' })).toEqual({
      ok: false,
      error: 'invalid_source',
    })
    expect(await uploadMedia(eve, { brandId: 'b1', dataBase64: TINY_PNG_B64 })).toEqual({ ok: false, error: 'not_found' })
    expect(await uploadMedia(dana, { dataBase64: '!!!not-base64!!!' })).toEqual({ ok: false, error: 'invalid_base64' })
    expect(await uploadMedia(dana, { dataBase64: TINY_PNG_B64, contentType: 'video/mp4' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await uploadMedia(dana, { dataBase64: TINY_PNG_B64, contentType: 'image/svg+xml' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await uploadMedia(dana, { dataBase64: TINY_PNG_B64, contentType: 'image/jpeg' })).toEqual({ ok: false, error: 'invalid_image' })
    expect(await uploadMedia(dana, { dataBase64: Buffer.from('not an image at all').toString('base64') })).toEqual({
      ok: false,
      error: 'invalid_image',
    })

    const tooBig = Buffer.alloc(MAX_INLINE_UPLOAD_BYTES + 1).toString('base64')
    expect(await uploadMedia(dana, { dataBase64: tooBig })).toEqual({ ok: false, error: 'too_large' })
    expect(bucket.size).toBe(0)
  })
})

describe('uploadMedia (remote HTTPS sourceUrl)', () => {
  it('fetches a public HTTPS image, follows valid HTTPS redirects, derives fileName, and stores it', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url === 'https://cdn.example.com/short') {
        return new Response(null, { status: 302, headers: { location: 'https://images.example.com/files/latte%20art.png' } })
      }
      return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
    }) as typeof fetch

    const res = await uploadMedia(dana, { sourceUrl: 'https://cdn.example.com/short' }, { fetchImpl })
    expect(res).toMatchObject({ ok: true, brandId: 'b1', name: 'latte art', contentType: 'image/png', width: 1, height: 1, analysis: 'queued' })
    expect(calls).toEqual(['https://cdn.example.com/short', 'https://images.example.com/files/latte%20art.png'])
  })

  it('checks brand ownership before fetching and blocks SSRF redirects, redirect loops, and oversized streams', async () => {
    const neverFetch = vi.fn() as unknown as typeof fetch
    expect(await uploadMedia(eve, { brandId: 'b1', sourceUrl: 'https://cdn.example.com/a.png' }, { fetchImpl: neverFetch })).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(neverFetch).not.toHaveBeenCalled()

    const ssrfRedirect = (async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret.png' } })) as unknown as typeof fetch
    expect(await uploadMedia(dana, { sourceUrl: 'https://cdn.example.com/a.png' }, { fetchImpl: ssrfRedirect })).toEqual({
      ok: false,
      error: 'blocked_url',
    })

    const tooManyRedirects = (async () =>
      new Response(null, { status: 302, headers: { location: 'https://cdn.example.com/next' } })) as unknown as typeof fetch
    expect(await uploadMedia(dana, { sourceUrl: 'https://cdn.example.com/start' }, { fetchImpl: tooManyRedirects })).toEqual({
      ok: false,
      error: 'fetch_failed',
    })

    const refused = (async () => new Response('Forbidden', { status: 403 })) as unknown as typeof fetch
    expect(await uploadMedia(dana, { sourceUrl: 'https://photos.example.com/a/download' }, { fetchImpl: refused })).toEqual({ ok: false, error: 'fetch_failed', status: 403 })

    // Stream without Content-Length that exceeds MAX_BRAND_ASSET_BYTES
    const oversizedStream = (async () => {
      const chunk = new Uint8Array(2 * 1024 * 1024)
      let sent = 0
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent > MAX_BRAND_ASSET_BYTES) {
            controller.close()
            return
          }
          sent += chunk.byteLength
          controller.enqueue(chunk)
        },
      })
      return new Response(body, { status: 200, headers: { 'content-type': 'image/png' } })
    }) as unknown as typeof fetch
    expect(await uploadMedia(dana, { sourceUrl: 'https://cdn.example.com/huge.png' }, { fetchImpl: oversizedStream })).toEqual({
      ok: false,
      error: 'too_large',
    })
  })
})
