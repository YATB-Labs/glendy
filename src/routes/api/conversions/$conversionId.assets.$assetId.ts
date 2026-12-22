import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { conversionAssetKey } from '#/server/carousel/conversions'
import { r2FileResponse } from '#/server/r2-file'
import { INERT_FILE } from '#/server/r2-response'
import { verifiedUser } from '#/server/session'

// Streams a conversion's downloaded file from R2 to the signed-in owner. Answers Range requests, so <video> can seek.
export const Route = createFileRoute('/api/conversions/$conversionId/assets/$assetId')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const user = await verifiedUser()
        const asset = user ? await conversionAssetKey({ userId: user.id }, params) : null
        if (!asset?.ok) return new Response('Not found', { status: 404 })
        const headers = new Headers({ ...INERT_FILE, 'content-type': asset.contentType, 'cache-control': 'private, max-age=3600' })
        return (await r2FileResponse(env.MEDIA, asset.key, request.headers.get('range'), headers)) ?? new Response('Not found', { status: 404 })
      },
    },
  },
})
