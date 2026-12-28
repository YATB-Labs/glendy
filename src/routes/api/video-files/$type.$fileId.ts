import { createFileRoute } from '@tanstack/react-router'
import { REVIEW_KEY_HEADER } from '#/lib/videos'
import { serveVideoFile, videoFileInput } from '#/server/videos/files'
import { reviewKeyActor } from '#/server/videos/review'
import { verifiedUser } from '#/server/session'

// A video's asset or draft: to its signed-in owner, to a review key for its video, or to anyone holding its signed, hour-long URL (getVideoFileUrl).
export const Route = createFileRoute('/api/video-files/$type/$fileId')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const ref = videoFileInput.safeParse(params)
        if (!ref.success) return new Response('Not found', { status: 404 })
        const user = await verifiedUser()
        const reader = (await reviewKeyActor(request.headers.get(REVIEW_KEY_HEADER))) ?? (user && { userId: user.id })
        return serveVideoFile(reader, ref.data, request)
      },
    },
  },
})
