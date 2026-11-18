import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { conversionPhotoKey } from '#/server/carousel/photos'
import { verifiedUser } from '#/server/session'

// Streams a slide photo from R2 to the signed-in owner. A photo never changes after it is saved, so it caches for a year.
export const Route = createFileRoute('/api/conversions/$conversionId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const photo = user ? await conversionPhotoKey({ userId: user.id }, params) : null
        return streamObject(photo, { 'cache-control': 'private, max-age=31536000, immutable' })
      },
    },
  },
})
