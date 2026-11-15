import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { conversionStoryboardKey } from '#/server/carousel/conversions'
import { verifiedUser } from '#/server/session'

// Streams a conversion's storyboard sheet from R2 to the signed-in owner.
export const Route = createFileRoute('/api/conversions/$conversionId/storyboards/$sheet')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const sheet = user ? await conversionStoryboardKey({ userId: user.id }, params) : null
        const object = sheet?.ok ? await env.MEDIA.get(sheet.key) : null
        if (!sheet?.ok || !object) return new Response('Not found', { status: 404 })
        return new Response(object.body, { headers: { 'content-type': sheet.contentType, 'cache-control': 'private, max-age=3600' } })
      },
    },
  },
})
