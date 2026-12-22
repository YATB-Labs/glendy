import { createFileRoute } from '@tanstack/react-router'
import { postCover } from '#/server/analytics/overview'
import { INERT_FILE } from '#/server/r2-response'
import { verifiedUser } from '#/server/session'

// Streams a post's cover from R2 to the signed-in owner. Covers are never served from the platform's own URLs.
export const Route = createFileRoute('/api/posts/$postId/cover')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const result = user ? await postCover({ userId: user.id }, params.postId) : null
        if (!result?.ok) return new Response('Not found', { status: 404 })
        return new Response(result.object.body, {
          headers: {
            ...INERT_FILE,
            'content-type': result.object.httpMetadata?.contentType ?? 'application/octet-stream',
            'cache-control': 'private, max-age=3600',
          },
        })
      },
    },
  },
})
