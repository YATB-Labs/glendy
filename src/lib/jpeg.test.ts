import { describe, expect, it } from 'vitest'
import { jpegSize } from './jpeg'

/** The markers jpegSize reads: SOI, an optional EXIF APP1 with one orientation entry, and a SOF0 of 4032 by 3024. */
function jpeg(orientation: number | null, little = false) {
  const u16 = (n: number) => (little ? [n & 0xff, n >> 8] : [n >> 8, n & 0xff])
  const u32 = (n: number) => (little ? [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24] : [n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff])
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation ?? 1), 0, 0, ...u32(0)]
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
  const app1 = orientation === null ? [] : [0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff, ...exif]
  const sof = [0xff, 0xc0, 0, 17, 8, 3024 >> 8, 3024 & 0xff, 4032 >> 8, 4032 & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]
  return new Uint8Array([0xff, 0xd8, ...app1, ...sof, 0xff, 0xd9])
}

describe('jpegSize', () => {
  it('reads the frame size', () => {
    expect(jpegSize(jpeg(null))).toEqual({ width: 4032, height: 3024 })
    expect(jpegSize(jpeg(1))).toEqual({ width: 4032, height: 3024 })
    expect(jpegSize(jpeg(3))).toEqual({ width: 4032, height: 3024 })
  })

  it('swaps width and height for a phone photo stored a quarter turn from how it shows', () => {
    expect(jpegSize(jpeg(6))).toEqual({ width: 3024, height: 4032 })
    expect(jpegSize(jpeg(8, true))).toEqual({ width: 3024, height: 4032 })
  })

  it('is null for bytes that are not a JPEG', () => {
    expect(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
  })
})
