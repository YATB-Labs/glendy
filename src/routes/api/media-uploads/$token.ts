import { createFileRoute } from '@tanstack/react-router'
import { receiveMediaUpload } from '#/server/library/media-upload'

const STATUS = { forbidden: 403, not_found: 404, closed: 409, wrong_content_type: 415, size_mismatch: 400 } as const

// The signed URL request_media_upload hands an agent: it PUTs one local file here with curl. The signature in the query
// string is the only credential, so there is no session check.
export const Route = createFileRoute('/api/media-uploads/$token')({
  server: {
    handlers: {
      PUT: async ({ request, params }) => {
        const result = await receiveMediaUpload(params.token, request)
        return Response.json(result, { status: result.ok ? 200 : STATUS[result.error] })
      },
    },
  },
})
