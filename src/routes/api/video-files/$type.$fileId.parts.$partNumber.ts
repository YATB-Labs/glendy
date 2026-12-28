import { createFileRoute } from '@tanstack/react-router'
import { receiveVideoFilePart } from '#/server/videos/agent-upload'
import { uploadVideoPart, uploadVideoPartInput } from '#/server/videos/files'
import { isSameOrigin, verifiedUser } from '#/server/session'

// One part of an asset's or a draft's upload, as the raw request body. A route, not a server function, so the bytes
// stream straight to R2. The browser sends its session; an agent's URL (request_video_draft_upload) is signed instead.
const STATUS = { forbidden: 403, not_found: 404, bad_part: 400, upload_expired: 410 } as const

export const Route = createFileRoute('/api/video-files/$type/$fileId/parts/$partNumber')({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
        const input = uploadVideoPartInput.safeParse({ ...params, contentLength: request.headers.get('content-length') })
        if (new URL(request.url).searchParams.has('sig')) {
          if (!input.success || !request.body) return Response.json({ ok: false, error: 'bad_part' }, { status: 400 })
          const result = await receiveVideoFilePart(input.data, request.url, request.body)
          return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] })
        }
        // Server functions get CSRF checks from middleware; this route checks the fetch site itself.
        if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser()
        if (!user) return Response.json({ ok: false, error: 'not_found' }, { status: 401 })
        if (!input.success || !request.body) return Response.json({ ok: false, error: 'bad_part' }, { status: 400 })
        const result = await uploadVideoPart({ userId: user.id }, input.data, request.body)
        return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] })
      },
    },
  },
})
