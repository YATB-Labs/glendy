import { createFileRoute } from '@tanstack/react-router'
import { siteAsset } from '#/server/site/assets'

// Public files of the marketing site from R2, at /site/<key under site/>. A key's bytes never change: a new photo gets a new key.
export const Route = createFileRoute('/site/$')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const result = await siteAsset(params._splat ?? '')
        if (!result.ok) return new Response('Not found', { status: 404 })
        return new Response(result.object.body, {
          headers: { 'content-type': result.object.httpMetadata?.contentType ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' },
        })
      },
    },
  },
})
