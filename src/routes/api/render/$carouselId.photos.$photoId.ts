import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { renderPhotoKey } from '#/server/carousel/exports'

// A slide photo for the render route, which Browser Run opens without a session: the render token stands in for it.
export const Route = createFileRoute('/api/render/$carouselId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const query = new URL(request.url).searchParams
        const photo = await renderPhotoKey({ ...params, revision: query.get('revision') ?? '', token: query.get('token') ?? '' })
        const object = photo.ok ? await env.MEDIA.get(photo.key) : null
        if (!photo.ok || !object) return new Response('Not found', { status: 404 })
        return new Response(object.body, { headers: { 'content-type': photo.contentType, 'cache-control': 'private, no-store' } })
      },
    },
  },
})
