import { createFileRoute } from '@tanstack/react-router'
import { brandAssetFile } from '#/server/library/assets'
import { streamObject } from '#/server/r2-response'
import { verifiedUser } from '#/server/session'

// Streams a library picture, or with `size=small` its small copy once there is one, to the brand's owner, a removed one included, so a carousel that shows it still renders.
// An asset's bytes never change, so it caches for a year.
export const Route = createFileRoute('/api/brands/$brandId/assets/$assetId/file')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        const small = new URL(request.url).searchParams.get('size') === 'small'
        const file = user ? await brandAssetFile({ userId: user.id }, { ...params, small }) : null
        return streamObject(file, { 'cache-control': 'private, max-age=31536000, immutable' })
      },
    },
  },
})
