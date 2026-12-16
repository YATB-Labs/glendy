import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FALLBACK_IMAGE_MAX_EDGE,
  FALLBACK_IMAGE_QUALITY,
  MAX_OUTPUT_IMAGE_BYTES,
  MAX_SOURCE_IMAGE_BYTES,
  PRIMARY_IMAGE_MAX_EDGE,
  PRIMARY_IMAGE_QUALITY,
  readImageForModel,
} from './images'

type StoredObj = { bytes: Uint8Array<ArrayBuffer>; size?: number; contentType?: string }

const bucket = new Map<string, StoredObj>()
const getCalls: string[] = []
const transformCalls: { transform: Record<string, unknown>; output: Record<string, unknown> }[] = []
let nextOutputs: (Uint8Array<ArrayBuffer> | Error)[] = []

function makeR2Object(obj: StoredObj) {
  return {
    size: obj.size ?? obj.bytes.byteLength,
    httpMetadata: obj.contentType ? { contentType: obj.contentType } : {},
    body: new Blob([obj.bytes]).stream(),
    arrayBuffer: async () => obj.bytes.buffer.slice(obj.bytes.byteOffset, obj.bytes.byteOffset + obj.bytes.byteLength),
  }
}

beforeEach(() => {
  bucket.clear()
  getCalls.length = 0
  transformCalls.length = 0
  nextOutputs = []

  Object.assign(env, {
    MEDIA: {
      get: vi.fn(async (key: string) => {
        getCalls.push(key)
        const obj = bucket.get(key)
        return obj ? makeR2Object(obj) : null
      }),
    },
    IMAGES: {
      input: (stream: ReadableStream<Uint8Array>) => ({
        transform: (transform: Record<string, unknown>) => ({
          output: async (output: Record<string, unknown>) => {
            transformCalls.push({ transform, output })
            const inputBytes = new Uint8Array(await new Response(stream).arrayBuffer())
            const scripted = nextOutputs.shift()
            if (scripted instanceof Error) throw scripted
            const out = scripted ?? new Uint8Array([...inputBytes].reverse())
            return { response: () => new Response(out) }
          },
        }),
      }),
    },
  })
})

describe('readImageForModel', () => {
  it('reads from R2 and transforms to JPEG with primary bounds', async () => {
    bucket.set('k/photo.png', { bytes: new Uint8Array([10, 20, 30]), contentType: 'image/png' })
    const res = await readImageForModel({ key: 'k/photo.png', contentType: 'image/png' })
    expect(res).toEqual({ ok: true, image: { bytes: new Uint8Array([30, 20, 10]), mimeType: 'image/jpeg' } })
    expect(transformCalls).toEqual([
      {
        transform: { width: PRIMARY_IMAGE_MAX_EDGE, height: PRIMARY_IMAGE_MAX_EDGE, fit: 'scale-down' },
        output: { format: 'image/jpeg', quality: PRIMARY_IMAGE_QUALITY, background: 'white', anim: false },
      },
    ])
  })

  it('falls back to fallbackKey when primary key is missing', async () => {
    bucket.set('k/orig.jpg', { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/jpeg' })
    const res = await readImageForModel({ key: 'k/orig.jpg.small.webp', fallbackKey: 'k/orig.jpg', contentType: 'image/webp' })
    expect(res.ok).toBe(true)
    expect(getCalls).toEqual(['k/orig.jpg.small.webp', 'k/orig.jpg'])
  })

  it('returns not_found when R2 has no object', async () => {
    const res = await readImageForModel({ key: 'k/missing.jpg', contentType: 'image/jpeg' })
    expect(res).toEqual({ ok: false, error: 'not_found' })
  })

  it('rejects non-image and SVG content types before touching R2', async () => {
    expect(await readImageForModel({ key: 'k/video.mp4', contentType: 'video/mp4' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(await readImageForModel({ key: 'k/icon.svg', contentType: 'image/svg+xml' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(getCalls).toEqual([])
  })

  it('rejects non-image R2 httpMetadata content type', async () => {
    bucket.set('k/doc.bin', { bytes: new Uint8Array([1, 2]), contentType: 'application/pdf' })
    expect(await readImageForModel({ key: 'k/doc.bin' })).toEqual({ ok: false, error: 'unsupported_type' })
    expect(transformCalls).toEqual([])
  })

  it('rejects oversized source objects before invoking IMAGES', async () => {
    bucket.set('k/huge.png', { bytes: new Uint8Array([1]), size: MAX_SOURCE_IMAGE_BYTES + 1, contentType: 'image/png' })
    expect(await readImageForModel({ key: 'k/huge.png', contentType: 'image/png' })).toEqual({ ok: false, error: 'too_large' })
    expect(transformCalls).toEqual([])
  })

  it('retries once with tighter bounds when first output exceeds MAX_OUTPUT_IMAGE_BYTES', async () => {
    bucket.set('k/dense.png', { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' })
    nextOutputs = [new Uint8Array(MAX_OUTPUT_IMAGE_BYTES + 1), new Uint8Array([9, 8, 7])]

    const res = await readImageForModel({ key: 'k/dense.png', contentType: 'image/png' })
    expect(res).toEqual({ ok: true, image: { bytes: new Uint8Array([9, 8, 7]), mimeType: 'image/jpeg' } })
    expect(getCalls).toEqual(['k/dense.png', 'k/dense.png'])
    expect(transformCalls).toHaveLength(2)
    expect(transformCalls[1]).toEqual({
      transform: { width: FALLBACK_IMAGE_MAX_EDGE, height: FALLBACK_IMAGE_MAX_EDGE, fit: 'scale-down' },
      output: { format: 'image/jpeg', quality: FALLBACK_IMAGE_QUALITY, background: 'white', anim: false },
    })
  })

  it('returns too_large if the fallback pass still exceeds MAX_OUTPUT_IMAGE_BYTES', async () => {
    bucket.set('k/dense.png', { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' })
    nextOutputs = [new Uint8Array(MAX_OUTPUT_IMAGE_BYTES + 1), new Uint8Array(MAX_OUTPUT_IMAGE_BYTES + 10)]

    expect(await readImageForModel({ key: 'k/dense.png', contentType: 'image/png' })).toEqual({ ok: false, error: 'too_large' })
  })

  it('maps ImagesError 9412 to unsupported_type and other binding errors to image_processing_failed', async () => {
    bucket.set('k/corrupt.jpg', { bytes: new Uint8Array([0, 1, 2]), contentType: 'image/jpeg' })
    nextOutputs = [Object.assign(new Error('not an image'), { code: 9412 })]
    expect(await readImageForModel({ key: 'k/corrupt.jpg', contentType: 'image/jpeg' })).toEqual({ ok: false, error: 'unsupported_type' })

    nextOutputs = [new Error('transient images error')]
    expect(await readImageForModel({ key: 'k/corrupt.jpg', contentType: 'image/jpeg' })).toEqual({ ok: false, error: 'image_processing_failed' })
  })
})
