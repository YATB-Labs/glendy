import { createFileRoute } from '@tanstack/react-router'
import { serveUpload } from '#/server/library/files'
import { verifiedUser } from '#/server/session'

// Streams an upload, its small copy or an image of its storyboard: to the brand's signed-in owner, or to anyone holding
// its signed, hour-long URL (get_upload_file).
export const Route = createFileRoute('/api/brands/$brandId/assets/$assetId/file')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        return serveUpload(user && { userId: user.id }, params, request)
      },
    },
  },
})
