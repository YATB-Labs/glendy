import { createFileRoute } from '@tanstack/react-router'
import { attachment, streamObject } from '#/server/r2-response'
import { exportImage } from '#/server/carousel/exports'
import { verifiedUser } from '#/server/session'

// Streams one exported slide (ordinal 0 is the first) to the signed-in owner; `?download=1` sends it as `<title>-NN.jpg`.
// An export never changes, so it caches.
export const Route = createFileRoute('/api/exports/$exportId/images/$ordinal')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const user = await verifiedUser()
        const file = user ? await exportImage({ userId: user.id }, params) : null
        const download = new URL(request.url).searchParams.get('download') === '1' && file?.ok
        return streamObject(file, { 'cache-control': 'private, max-age=31536000, immutable', ...(download ? { 'content-disposition': attachment(file.filename) } : {}) })
      },
    },
  },
})
