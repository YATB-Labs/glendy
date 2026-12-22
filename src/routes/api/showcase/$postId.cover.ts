import { createFileRoute } from '@tanstack/react-router'
import { INERT_FILE } from '#/server/r2-response'
import { showcaseCover } from '#/server/showcase/posts'

// Streams a showcase post's cover from R2 to anyone: the landing page is public. Every other post is a 404.
export const Route = createFileRoute('/api/showcase/$postId/cover')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const result = await showcaseCover(params.postId)
        if (!result.ok) return new Response('Not found', { status: 404 })
        return new Response(result.object.body, {
          headers: {
            ...INERT_FILE,
            'content-type': result.object.httpMetadata?.contentType ?? 'application/octet-stream',
            'cache-control': 'public, max-age=86400',
          },
        })
      },
    },
  },
})
