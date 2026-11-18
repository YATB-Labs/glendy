import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { conversionPhotoKey } from '#/server/carousel/photos'
import { verifiedUser } from '#/server/session'

// Streams a slide photo from R2 to the signed-in owner. A photo never changes after it is saved, so it caches for a year.
export const Route = createFileRoute('/api/conversions/$conversionId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const photo = user ? await conversionPhotoKey({ userId: user.id }, params) : null
        const object = photo?.ok ? await env.MEDIA.get(photo.key) : null
        if (!photo?.ok || !object) return new Response('Not found', { status: 404 })
        return new Response(object.body, { headers: { 'content-type': photo.contentType, 'cache-control': 'private, max-age=31536000, immutable' } })
      },
    },
  },
})
