import { createFileRoute } from '@tanstack/react-router'
import { streamObject } from '#/server/r2-response'
import { exportZip } from '#/server/carousel/exports'
import { verifiedUser } from '#/server/session'

// Downloads an export's zip to the signed-in owner, named after the carousel.
export const Route = createFileRoute('/api/exports/$exportId/zip')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const file = user ? await exportZip({ userId: user.id }, params) : null
        if (!file?.ok) return new Response('Not found', { status: 404 })
        // An ASCII name for old clients, and the real one, accents and all, for the rest (RFC 6266).
        const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_')
        return streamObject(file, {
          'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
          'cache-control': 'private, max-age=31536000, immutable',
        })
      },
    },
  },
})
