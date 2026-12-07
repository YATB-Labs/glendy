/**
 * A JPEG's pixel size as it displays, from its start-of-frame marker, or null when the bytes aren't a JPEG. A phone
 * photo stored sideways with an EXIF orientation of 5 to 8 displays turned a quarter, so its width and height swap, as
 * browsers draw it.
 */
export function jpegSize(jpeg: Uint8Array): { width: number; height: number } | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null
  let turned = false
  for (let at = 2; at + 9 < jpeg.length; ) {
    if (jpeg[at] !== 0xff) return null
    const marker = jpeg[at + 1]
    const length = (jpeg[at + 2] << 8) | jpeg[at + 3]
    // APP1 holds EXIF, which comes before the frame.
    if (marker === 0xe1) turned = quarterTurned(jpeg, at + 4, at + 2 + length) || turned
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (jpeg[at + 5] << 8) | jpeg[at + 6]
      const width = (jpeg[at + 7] << 8) | jpeg[at + 8]
      return turned ? { width: height, height: width } : { width, height }
    }
    at += 2 + length
  }
  return null
}

/** Whether an APP1 segment's EXIF orientation (tag 0x0112 of IFD0) is 5 to 8: stored a quarter turn from how it shows. */
function quarterTurned(jpeg: Uint8Array, start: number, end: number): boolean {
  // "Exif\0\0", then a TIFF header.
  if (end - start < 14 || String.fromCharCode(...jpeg.subarray(start, start + 4)) !== 'Exif') return false
  const tiff = start + 6
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, Math.min(jpeg.byteLength, end))
  const little = jpeg[tiff] === 0x49
  const u16 = (at: number) => view.getUint16(at, little)
  const ifd = tiff + view.getUint32(tiff + 4, little)
  if (ifd + 2 > end) return false
  for (let i = 0, entry = ifd + 2; i < u16(ifd) && entry + 12 <= end; i++, entry += 12) {
    if (u16(entry) === 0x0112) return u16(entry + 8) >= 5 && u16(entry + 8) <= 8
  }
  return false
}
