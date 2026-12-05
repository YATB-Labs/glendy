import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { sourceStoryboardKey } from '#/server/carousel/boards'
import { verifiedUser } from '#/server/session'

// Streams a board source's storyboard sheet from R2 to the signed-in owner.
export const Route = createFileRoute('/api/boards/$boardId/sources/$sourceId/storyboards/$sheet')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const sheet = user ? await sourceStoryboardKey({ userId: user.id }, params) : null
        return streamObject(sheet, { 'cache-control': 'private, max-age=3600' })
      },
    },
  },
})
