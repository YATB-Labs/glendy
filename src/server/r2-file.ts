import { byteSpan, parseRange } from '#/lib/byte-range'

/**
 * A file from R2 as a response, or null when the key does not exist. Answers a Range request with 206, so <video> can
 * seek. `headers` are the caller's (cache-control, content-type); the object's stored content type fills a missing one.
 */
export async function r2FileResponse(bucket: R2Bucket, key: string, rangeHeader: string | null, headers: Headers): Promise<Response | null> {
  headers.set('accept-ranges', 'bytes')
  const range = parseRange(rangeHeader)
  if (range) {
    const head = await bucket.head(key)
    if (!head) return null
    const span = byteSpan(range, head.size)
    if (!span) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${head.size}` } })
    const part = await bucket.get(key, { range: { offset: span.start, length: span.end - span.start + 1 } })
    if (!part) return null
    if (!headers.has('content-type')) headers.set('content-type', part.httpMetadata?.contentType ?? 'application/octet-stream')
    headers.set('content-range', `bytes ${span.start}-${span.end}/${head.size}`)
    headers.set('content-length', String(span.end - span.start + 1))
    return new Response(part.body, { status: 206, headers })
  }
  const object = await bucket.get(key)
  if (!object) return null
  if (!headers.has('content-type')) headers.set('content-type', object.httpMetadata?.contentType ?? 'application/octet-stream')
  headers.set('content-length', String(object.size))
  return new Response(object.body, { headers })
}
