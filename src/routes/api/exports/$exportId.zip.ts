import { createFileRoute } from '@tanstack/react-router'
import { attachment, streamObject } from '#/server/r2-response'
import { exportZip, slidesFromQuery } from '#/server/carousel/exports'
import { verifiedUser } from '#/server/session'

// Downloads an export's zip to the signed-in owner, named after the carousel. `?slides=0,2,5` zips only those slides.
export const Route = createFileRoute('/api/exports/$exportId/zip')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const user = await verifiedUser()
        const slides = slidesFromQuery(new URL(request.url).searchParams.get('slides'))
        const file = user ? await exportZip({ userId: user.id }, { exportId: params.exportId, slides }) : null
        if (file && !file.ok && file.error === 'bad_slides') return new Response('Bad slides', { status: 400 })
        if (!file?.ok) return new Response('Not found', { status: 404 })
        return streamObject(file, { 'content-disposition': attachment(file.filename), 'cache-control': 'private, max-age=31536000, immutable' })
      },
    },
  },
})
