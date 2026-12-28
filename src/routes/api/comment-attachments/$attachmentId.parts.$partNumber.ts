import { createFileRoute } from '@tanstack/react-router'
import { attachmentPartInput, receiveAttachmentPart } from '#/server/carousel/comment-files'
import { isSameOrigin, verifiedUser } from '#/server/session'

// One part of a comment attachment's upload, as the raw request body. A route, not a server function, so the bytes
// stream straight to R2. The browser sends its session; an agent's URL (request_slide_comment_attachments) is signed instead.
const STATUS = { not_found: 404, bad_part: 400, upload_expired: 410 } as const

export const Route = createFileRoute('/api/comment-attachments/$attachmentId/parts/$partNumber')({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
        const signed = new URL(request.url).searchParams.has('sig')
        // Server functions get CSRF checks from middleware; this route checks the fetch site itself.
        if (!signed && !isSameOrigin(request)) return new Response('Forbidden', { status: 403 })
        const user = signed ? null : await verifiedUser()
        const input = attachmentPartInput.safeParse({ ...params, contentLength: request.headers.get('content-length') })
        if (!input.success || !request.body) return Response.json({ ok: false, error: 'bad_part' }, { status: 400 })
        const result = await receiveAttachmentPart(user && { userId: user.id }, input.data, request.url, request.body)
        return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] })
      },
    },
  },
})
