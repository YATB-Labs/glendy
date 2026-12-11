import { createFileRoute } from '@tanstack/react-router'
import { serveOwnedMedia, serveSignedMedia } from '#/server/publish/media'
import { verifiedUser } from '#/server/session'

// A file: to anyone holding its signed, hour-long URL (signedMediaUrl), which platforms fetch it from; without a
// signature, to the signed-in owner, as the calendar shows it (`?download=1` downloads it).
async function serve({ request, params }: { request: Request; params: { mediaId: string } }) {
  if (new URL(request.url).searchParams.has('sig')) return serveSignedMedia(params.mediaId, request)
  const user = await verifiedUser()
  return serveOwnedMedia(user && { userId: user.id }, params.mediaId, request)
}

export const Route = createFileRoute('/api/media/$mediaId/file')({
  server: { handlers: { GET: serve, HEAD: serve } },
})
