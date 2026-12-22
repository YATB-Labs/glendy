import { createFileRoute } from '@tanstack/react-router'
import { receiveVideoPart } from '#/server/publish/agent-upload'
import { uploadPart, uploadPartInput } from '#/server/publish/media'
import { verifiedUser } from '#/server/session'

// One part of a media upload, as the raw request body. A route, not a server function, so the bytes stream
// straight to R2. The composer sends its session; an agent's URL (request_media_upload) is signed instead.
const STATUS = { forbidden: 403, not_found: 404, bad_part: 400 } as const

export const Route = createFileRoute('/api/media/$mediaId/parts/$partNumber')({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
        if (new URL(request.url).searchParams.has('sig')) {
          const result = await receiveVideoPart(params.mediaId, params.partNumber, request)
          return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] })
        }
        // Server functions get CSRF checks from middleware; this route checks the fetch site itself.
        const site = request.headers.get('sec-fetch-site')
        if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser()
        if (!user) return Response.json({ ok: false, error: 'not_found' }, { status: 401 })
        const input = uploadPartInput.safeParse({ ...params, contentLength: request.headers.get('content-length') })
        if (!input.success || !request.body) return Response.json({ ok: false, error: 'bad_part' }, { status: 400 })
        const result = await uploadPart({ userId: user.id }, input.data, request.body)
        return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] })
      },
    },
  },
})
