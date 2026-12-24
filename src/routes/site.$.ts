import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { r2FileResponse } from '#/server/r2-file'

// Public files of the marketing site from R2, at /site/<key under site/>, so nothing else in the bucket is reachable. A key's bytes never change: a new photo gets a new key.
export const Route = createFileRoute('/site/$')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const headers = new Headers({ 'cache-control': 'public, max-age=31536000, immutable' })
        return (await r2FileResponse(env.MEDIA, `site/${params._splat ?? ''}`, request.headers.get('range'), headers)) ?? new Response('Not found', { status: 404 })
      },
    },
  },
})
