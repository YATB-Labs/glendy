import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { verifiedUser } from '#/server/session'
import { inspirationSlideKey } from '#/server/styles/inspiration'

// A slide of an inspiration carousel linked to the actor's style. The bytes never change for an asset id.
export const Route = createFileRoute('/api/styles/$styleId/slides/$assetId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const slide = user ? await inspirationSlideKey({ userId: user.id }, params) : null
        return streamObject(slide, { 'cache-control': 'private, max-age=31536000, immutable' })
      },
    },
  },
})
