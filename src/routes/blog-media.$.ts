import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { r2FileResponse } from '#/server/r2-file'

// The blog's images and videos from their own R2 bucket, at /blog-media/<key>. A key's bytes never change: a new file gets a new key.
export const Route = createFileRoute('/blog-media/$')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const headers = new Headers({ 'cache-control': 'public, max-age=31536000, immutable' })
        return (await r2FileResponse(env.BLOG_MEDIA, params._splat ?? '', request.headers.get('range'), headers)) ?? new Response('Not found', { status: 404 })
      },
    },
  },
})
