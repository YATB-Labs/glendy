import { createFileRoute } from '@tanstack/react-router'
import { attachment, streamObject } from '#/server/r2-response'
import { exportZip, slidesFromQuery } from '#/server/carousel/exports'
import { authenticateMcpRequest } from '#/server/mcp/http'
import { verifiedUser } from '#/server/session'

// Downloads an export's zip to the signed-in owner (cookie session or MCP Bearer token), named after the carousel.
// `?slides=0,2,5` zips only those slides.
export const Route = createFileRoute('/api/exports/$exportId/zip')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const user = await verifiedUser()
        const mcpActor = user ? null : await authenticateMcpRequest(request)
        const userId = user?.id ?? mcpActor?.userId
        const slides = slidesFromQuery(new URL(request.url).searchParams.get('slides'))
        const file = userId ? await exportZip({ userId }, { exportId: params.exportId, slides }) : null
        if (file && !file.ok && file.error === 'bad_slides') return new Response('Bad slides', { status: 400 })
        if (!file?.ok) return new Response('Not found', { status: 404 })
        return streamObject(file, { 'content-disposition': attachment(file.filename), 'cache-control': 'private, max-age=31536000, immutable' })
      },
    },
  },
})
