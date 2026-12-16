import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { renderPhotoKey } from '#/server/carousel/render'

// A slide photo for the render route, which Browser Run opens without a session: the render token stands in for it.
export const Route = createFileRoute('/api/render/$carouselId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const query = new URL(request.url).searchParams
        const get = (name: string) => query.get(name) ?? undefined
        const photo = await renderPhotoKey({ ...params, revision: get('revision'), frame: get('frame'), take: get('take'), attempt: get('attempt'), slide: get('slide'), sheet: get('sheet') as '1' | undefined, token: query.get('token') ?? '' })
        return streamObject(photo, { 'cache-control': 'private, no-store' })
      },
    },
  },
})
