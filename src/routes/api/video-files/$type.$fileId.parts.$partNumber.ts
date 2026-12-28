import { createFileRoute } from '@tanstack/react-router'
import { uploadVideoPart, uploadVideoPartInput } from '#/server/videos/files'
import { isSameOrigin, verifiedUser } from '#/server/session'

// One part of an asset's or a draft's upload, as the raw request body. A route, not a server function, so the bytes
// stream straight to R2.
export const Route = createFileRoute('/api/video-files/$type/$fileId/parts/$partNumber')({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
        // Server functions get CSRF checks from middleware; this route checks the fetch site itself.
        if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser()
        if (!user) return Response.json({ ok: false, error: 'not_found' }, { status: 401 })
        const input = uploadVideoPartInput.safeParse({ ...params, contentLength: request.headers.get('content-length') })
        if (!input.success || !request.body) return Response.json({ ok: false, error: 'bad_part' }, { status: 400 })
        const result = await uploadVideoPart({ userId: user.id }, input.data, request.body)
        return Response.json(result, { status: result.ok ? 200 : result.error === 'not_found' ? 404 : 400 })
      },
    },
  },
})
