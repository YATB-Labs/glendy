import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { byteSpan, parseRange } from '#/lib/byte-range'
import { conversionAssetKey } from '#/server/carousel/conversions'
import { verifiedUser } from '#/server/session'

// Streams a conversion's downloaded file from R2 to the signed-in owner. Answers Range requests, so <video> can seek.
export const Route = createFileRoute('/api/conversions/$conversionId/assets/$assetId')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const user = await verifiedUser()
        const asset = user ? await conversionAssetKey({ userId: user.id }, params) : null
        if (!asset?.ok) return new Response('Not found', { status: 404 })
        const headers = new Headers({ 'content-type': asset.contentType, 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes' })
        const range = parseRange(request.headers.get('range'))
        if (range) {
          const head = await env.MEDIA.head(asset.key)
          if (!head) return new Response('Not found', { status: 404 })
          const span = byteSpan(range, head.size)
          if (!span) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${head.size}` } })
          const part = await env.MEDIA.get(asset.key, { range: { offset: span.start, length: span.end - span.start + 1 } })
          if (!part) return new Response('Not found', { status: 404 })
          headers.set('content-range', `bytes ${span.start}-${span.end}/${head.size}`)
          headers.set('content-length', String(span.end - span.start + 1))
          return new Response(part.body, { status: 206, headers })
        }
        const object = await env.MEDIA.get(asset.key)
        if (!object) return new Response('Not found', { status: 404 })
        headers.set('content-length', String(object.size))
        return new Response(object.body, { headers })
      },
    },
  },
})
