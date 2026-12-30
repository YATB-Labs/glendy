import { createFileRoute } from '@tanstack/react-router'
import { REVIEW_KEY_HEADER } from '#/lib/videos'
import { POSTER_MAX_BYTES } from '#/server/publish/media'
import { isSameOrigin, verifiedUser } from '#/server/session'
import { saveDraftPoster, serveDraftPoster } from '#/server/videos/files'
import { reviewKeyActor } from '#/server/videos/review'
import { serveSharedDraft } from '#/server/videos/share'

// A draft's poster frame: PUT by the browser that uploads the draft, GET by its owner, a review key for its video, a signed URL, or whoever its video's `?link=` lets in.
export const Route = createFileRoute('/api/video-files/draft/$draftId/poster')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const link = new URL(request.url).searchParams.get('link')
        const user = await verifiedUser({ fresh: link !== null })
        if (link) return serveSharedDraft(user && { userId: user.id }, link, params.draftId, request, 'poster')
        const reader = (await reviewKeyActor(request.headers.get(REVIEW_KEY_HEADER))) ?? (user && { userId: user.id })
        return serveDraftPoster(reader, params.draftId, request)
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
