import { createFileRoute } from '@tanstack/react-router'
import { POSTER_MAX_BYTES } from '#/server/publish/media'
import { isSameOrigin, verifiedUser } from '#/server/session'
import { saveDraftPoster, serveDraftPoster } from '#/server/videos/files'

// A draft's poster frame: PUT by the browser that uploads the draft, GET by its owner or a signed URL.
export const Route = createFileRoute('/api/video-files/draft/$draftId/poster')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        return serveDraftPoster(user && { userId: user.id }, params.draftId, request)
      },
      PUT: async ({ request, params }) => {
        // Server functions get CSRF checks from middleware; this route checks the fetch site itself.
        if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser()
        if (!user) return Response.json({ ok: false, error: 'not_found' }, { status: 401 })
        if (Number(request.headers.get('content-length') ?? Infinity) > POSTER_MAX_BYTES) return Response.json({ ok: false, error: 'bad_poster' }, { status: 413 })
        const result = await saveDraftPoster({ userId: user.id }, params.draftId, await request.arrayBuffer())
        return Response.json(result, { status: result.ok ? 200 : result.error === 'not_found' ? 404 : 400 })
      },
    },
  },
})
