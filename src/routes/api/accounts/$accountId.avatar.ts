import { createFileRoute } from '@tanstack/react-router'
import { accountAvatar } from '#/server/social/accounts'
import { INERT_FILE } from '#/server/r2-response'
import { verifiedUser } from '#/server/session'

// Streams an account's profile picture from R2 to the signed-in owner. Avatars are never served from platform CDN URLs.
export const Route = createFileRoute('/api/accounts/$accountId/avatar')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        const result = user ? await accountAvatar({ userId: user.id }, params.accountId) : null
        if (!result?.ok) return new Response('Not found', { status: 404 })
        const etag = result.object.httpEtag
        const headers: Record<string, string> = {
          ...INERT_FILE,
          'content-type': result.object.httpMetadata?.contentType ?? 'application/octet-stream',
          'cache-control': 'private, max-age=86400',
          ...(etag ? { etag } : {}),
        }
        if (etag && request.headers.get('if-none-match') === etag) {
          await result.object.body.cancel()
          return new Response(null, { status: 304, headers })
        }
        return new Response(result.object.body, { headers })
      },
    },
  },
})
