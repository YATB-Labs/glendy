// HTTP Range requests for files served from R2, so <video> can seek.

export type ByteRange = { offset: number; length?: number } | { suffix: number }

/** The single byte range a Range header asks for, or null for no header, a malformed one, or several ranges. */
export function parseRange(header: string | null): ByteRange | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!match || (!match[1] && !match[2])) return null
  if (!match[1]) return { suffix: Number(match[2]) }
  const offset = Number(match[1])
  if (!match[2]) return { offset }
  const end = Number(match[2])
  return end < offset ? null : { offset, length: end - offset + 1 }
}

/** The first and last byte served for a range of a `size`-byte file, or null when none of it exists. */
export function byteSpan(range: ByteRange, size: number): { start: number; end: number } | null {
  if ('suffix' in range) return range.suffix > 0 && size > 0 ? { start: Math.max(size - range.suffix, 0), end: size - 1 } : null
  if (range.offset >= size) return null
  return { start: range.offset, end: range.length === undefined ? size - 1 : Math.min(range.offset + range.length, size) - 1 }
}
