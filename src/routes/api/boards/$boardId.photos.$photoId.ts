import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { boardPhotoKey } from '#/server/carousel/photos'
import { verifiedUser } from '#/server/session'

// Streams a slide photo from R2 to the signed-in owner. A photo never changes after it is saved, so it caches for a year.
export const Route = createFileRoute('/api/boards/$boardId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const photo = user ? await boardPhotoKey({ userId: user.id }, params) : null
        return streamObject(photo, { 'cache-control': 'private, max-age=31536000, immutable' })
      },
    },
  },
})
