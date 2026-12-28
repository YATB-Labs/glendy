import { createFileRoute } from '@tanstack/react-router'
import { serveAttachment } from '#/server/carousel/comment-files'
import { verifiedUser } from '#/server/session'

// A file on a carousel comment: to its signed-in owner, or to anyone holding its signed, hour-long URL (get_slide_comment_attachment).
export const Route = createFileRoute('/api/comment-attachments/$attachmentId')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        return serveAttachment(user && { userId: user.id }, params.attachmentId, request)
      },
    },
  },
})
