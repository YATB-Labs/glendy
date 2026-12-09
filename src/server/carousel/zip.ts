// A store-only zip (PKWARE APPNOTE 4.3): JPEGs don't compress, so each file goes in as it is, with a local header,
// then a central directory and its end record. No zip64, so it holds under 65,535 files and 4 GiB, far above 20 slides.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** MS-DOS time and date, as zip headers store them. */
const dos = (at: Date) => ({
  time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
  date: ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
})

export function zip(files: { name: string; data: Uint8Array }[], at = new Date()): Uint8Array<ArrayBuffer> {
  const { time, date } = dos(at)
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const { name, data } of files) {
    const path = new TextEncoder().encode(name)
    const crc = crc32(data)
    const local = new Uint8Array(30 + path.length)
    const l = new DataView(local.buffer)
    l.setUint32(0, 0x04034b50, true)
    l.setUint16(4, 20, true) // version needed: 2.0
    l.setUint16(10, time, true)
    l.setUint16(12, date, true)
    l.setUint32(14, crc, true)
    l.setUint32(18, data.length, true)
    l.setUint32(22, data.length, true)
    l.setUint16(26, path.length, true)
    local.set(path, 30)
    const central = new Uint8Array(46 + path.length)
    const c = new DataView(central.buffer)
    c.setUint32(0, 0x02014b50, true)
    c.setUint16(4, 20, true)
    c.setUint16(6, 20, true)
    c.setUint16(12, time, true)
    c.setUint16(14, date, true)
    c.setUint32(16, crc, true)
    c.setUint32(20, data.length, true)
    c.setUint32(24, data.length, true)
    c.setUint16(28, path.length, true)
    c.setUint32(42, offset, true)
    central.set(path, 46)
    locals.push(local, data)
    centrals.push(central)
    offset += local.length + data.length
  }
  const directorySize = centrals.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const e = new DataView(end.buffer)
  e.setUint32(0, 0x06054b50, true)
  e.setUint16(8, files.length, true)
  e.setUint16(10, files.length, true)
  e.setUint32(12, directorySize, true)
  e.setUint32(16, offset, true)
  const out = new Uint8Array(offset + directorySize + end.length)
  let written = 0
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, written)
    written += part.length
  }
  return out
}
