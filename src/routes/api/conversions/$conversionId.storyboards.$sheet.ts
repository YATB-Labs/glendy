import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { conversionStoryboardKey } from '#/server/carousel/conversions'
import { verifiedUser } from '#/server/session'

// Streams a conversion's storyboard sheet from R2 to the signed-in owner.
export const Route = createFileRoute('/api/conversions/$conversionId/storyboards/$sheet')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const sheet = user ? await conversionStoryboardKey({ userId: user.id }, params) : null
        return streamObject(sheet, { 'cache-control': 'private, max-age=3600' })
      },
    },
  },
})
