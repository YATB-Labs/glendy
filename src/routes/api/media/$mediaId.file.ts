import { createFileRoute } from '@tanstack/react-router'
import { serveSignedMedia } from '#/server/publish/media'

// The signed, hour-long URL that platforms fetch a file from (signedMediaUrl).
export const Route = createFileRoute('/api/media/$mediaId/file')({
  server: {
    handlers: {
      GET: ({ request, params }) => serveSignedMedia(params.mediaId, request),
      HEAD: ({ request, params }) => serveSignedMedia(params.mediaId, request),
    },
  },
})
