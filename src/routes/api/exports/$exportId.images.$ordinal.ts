import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { exportImage } from '#/server/carousel/exports'
import { verifiedUser } from '#/server/session'

// Streams one exported slide (ordinal 0 is the first) to the signed-in owner. An export never changes, so it caches.
export const Route = createFileRoute('/api/exports/$exportId/images/$ordinal')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const file = user ? await exportImage({ userId: user.id }, params) : null
        const object = file?.ok ? await env.MEDIA.get(file.key) : null
        if (!file?.ok || !object) return new Response('Not found', { status: 404 })
        return new Response(object.body, { headers: { 'content-type': file.contentType, 'cache-control': 'private, max-age=31536000, immutable' } })
      },
    },
  },
})
