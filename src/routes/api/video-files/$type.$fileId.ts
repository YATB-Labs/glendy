import { createFileRoute } from '@tanstack/react-router'
import { REVIEW_KEY_HEADER } from '#/lib/videos'
import { serveCommentFile } from '#/server/videos/comments'
import { serveVideoFile, videoFileInput } from '#/server/videos/files'
import { reviewKeyActor } from '#/server/videos/review'
import { serveSharedDraft } from '#/server/videos/share'
import { verifiedUser } from '#/server/session'

// A video's asset or draft: to its signed-in owner, to a review key for its video, or to anyone holding its signed, hour-long URL (getVideoFileUrl).
// Also an upload attached to a review comment, to the first two. With `?link=`, a draft goes to whoever that link lets in.
export const Route = createFileRoute('/api/video-files/$type/$fileId')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const ref = videoFileInput.safeParse(params)
        if (!ref.success && params.type !== 'attachment') return new Response('Not found', { status: 404 })
        const link = new URL(request.url).searchParams.get('link')
        const user = await verifiedUser({ fresh: link !== null })
        if (link && ref.data?.type === 'draft') return serveSharedDraft(user && { userId: user.id }, link, ref.data.fileId, request)
        const reader = (await reviewKeyActor(request.headers.get(REVIEW_KEY_HEADER))) ?? (user && { userId: user.id })
        return ref.success ? serveVideoFile(reader, ref.data, request) : serveCommentFile(reader, params.fileId, request)
      },
    },
  },
})
