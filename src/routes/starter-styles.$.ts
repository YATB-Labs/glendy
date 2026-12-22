import { createFileRoute } from '@tanstack/react-router'
import { starterSlide } from '#/server/styles/starters'

// The starter styles' slides from R2, at the path the catalog gives them.
export const Route = createFileRoute('/starter-styles/$')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const result = await starterSlide(params._splat ?? '')
        if (!result.ok) return new Response('Not found', { status: 404 })
        return new Response(result.object.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' } })
      },
    },
  },
})
