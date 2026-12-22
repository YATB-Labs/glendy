import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '#/i18n/locales/en'
import { createI18n } from '#/i18n/translate'
import { MAX_IMAGE_BYTES, fileRefusalCopy, imageSize, refusal } from './styles'

const { t } = createI18n('en', en)

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)))
const le16 = (n: number) => [n & 0xff, n >> 8]
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, n >> 16]
const be32 = (n: number) => [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]

const png = (w: number, h: number) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', be32(w), be32(h), [8, 6, 0, 0, 0])
const jpeg = (w: number, h: number) =>
  bytes([0xff, 0xd8], [0xff, 0xe0, 0, 16], 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xc0, 0, 17, 8], [h >> 8, h & 0xff, w >> 8, w & 0xff], [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
const riff = (chunk: string, body: number[]) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [body.length, 0, 0, 0], body)
const vp8 = (w: number, h: number) => riff('VP8 ', [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0, 0, 0])
const vp8l = (w: number, h: number) => {
  const bits = (w - 1) | ((h - 1) << 14)
  return riff('VP8L', [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff, 0, 0, 0, 0])
}
const vp8x = (w: number, h: number) => riff('VP8X', [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)])

describe('imageSize', () => {
  it.each([
    ['image/png', png(1080, 1350)],
    ['image/jpeg', jpeg(1080, 1350)],
    ['image/webp', vp8(1080, 1350)],
    ['image/webp', vp8l(1080, 1350)],
    ['image/webp', vp8x(1080, 1350)],
  ])('reads width and height from a %s header', (type, header) => {
    expect(imageSize(header, type)).toEqual({ width: 1080, height: 1350 })
  })

  it('reads real files: the brand PNG and the smallest lossy and lossless WebPs', () => {
    expect(imageSize(readFileSync('public/brand/glendy-1024.png'), 'image/png')).toEqual({ width: 1024, height: 1024 })
    const lossy = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
    const lossless = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')
    expect(imageSize(lossy, 'image/webp')).toEqual({ width: 1, height: 1 })
    expect(imageSize(lossless, 'image/webp')).toEqual({ width: 1, height: 1 })
  })

  it('refuses garbage, truncated headers, a zero size, and bytes that are another type than declared', () => {
    expect(imageSize(bytes('hello, not an image at all, sorry'), 'image/png')).toBeNull()
    expect(imageSize(png(10, 10).slice(0, 20), 'image/png')).toBeNull()
    expect(imageSize(vp8(10, 10).slice(0, 26), 'image/webp')).toBeNull()
    expect(imageSize(png(0, 10), 'image/png')).toBeNull()
    expect(imageSize(png(10, 10), 'image/jpeg')).toBeNull()
    expect(imageSize(jpeg(10, 10), 'image/gif')).toBeNull()
  })
})

describe('refusal', () => {
  it('refuses other types first, then empty or oversized files', () => {
    expect(refusal({ type: 'image/png', size: MAX_IMAGE_BYTES })).toBeNull()
    expect(refusal({ type: 'image/gif', size: 10 })).toBe('unsupported_type')
    expect(refusal({ type: 'image/heic', size: MAX_IMAGE_BYTES + 1 })).toBe('unsupported_type')
    expect(refusal({ type: 'image/webp', size: MAX_IMAGE_BYTES + 1 })).toBe('too_large')
    expect(refusal({ type: 'image/jpeg', size: 0 })).toBe('too_large')
  })

  it('writes one alert line per file in the design copy', () => {
    expect(fileRefusalCopy(t, { name: 'whole-deck.png', size: 14 * 1024 * 1024 }, 'too_large')).toBe('whole-deck.png is 14 MB. The limit is 10 MB a slide.')
    expect(fileRefusalCopy(t, { name: 'IMG_2210.HEIC', size: 1 }, 'unsupported_type')).toBe(
      'IMG_2210.HEIC: glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again.',
    )
  })
})
