import { createFileRoute } from '@tanstack/react-router'
import { POSTER_MAX_BYTES, savePoster, serveOwnedPoster } from '#/server/publish/media'
import { verifiedUser } from '#/server/session'

// A video's poster frame: PUT by the browser that uploaded the video, GET by its owner for thumbnails.
export const Route = createFileRoute('/api/media/$mediaId/poster')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        return serveOwnedPoster(user && { userId: user.id }, params.mediaId, request)
      },
      PUT: async ({ request, params }) => {
        // Server functions get CSRF checks from middleware; this route checks the fetch site itself.
        const site = request.headers.get('sec-fetch-site')
        if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser()
        if (!user) return Response.json({ ok: false, error: 'not_found' }, { status: 401 })
        if (Number(request.headers.get('content-length') ?? Infinity) > POSTER_MAX_BYTES) return Response.json({ ok: false, error: 'bad_poster' }, { status: 413 })
        const result = await savePoster({ userId: user.id }, params.mediaId, await request.arrayBuffer())
        return Response.json(result, { status: result.ok ? 200 : result.error === 'not_found' ? 404 : 400 })
      },
    },
  },
})
