import { createFileRoute } from '@tanstack/react-router'
import { serveVideoFile, videoFileInput } from '#/server/videos/files'
import { verifiedUser } from '#/server/session'

// A video's asset or draft: to its signed-in owner, or to anyone holding its signed, hour-long URL (getVideoFileUrl).
export const Route = createFileRoute('/api/video-files/$type/$fileId')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const ref = videoFileInput.safeParse(params)
        if (!ref.success) return new Response('Not found', { status: 404 })
        const user = await verifiedUser()
        return serveVideoFile(user && { userId: user.id }, ref.data, request)
      },
    },
  },
})
