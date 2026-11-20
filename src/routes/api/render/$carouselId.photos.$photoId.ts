import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { renderPhotoKey } from '#/server/carousel/render'

// A slide photo for the render route, which Browser Run opens without a session: the render token stands in for it.
export const Route = createFileRoute('/api/render/$carouselId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const query = new URL(request.url).searchParams
        const photo = await renderPhotoKey({ ...params, revision: query.get('revision') ?? undefined, token: query.get('token') ?? '' })
        return streamObject(photo, { 'cache-control': 'private, no-store' })
      },
    },
  },
})
