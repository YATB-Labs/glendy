import { createFileRoute } from '@tanstack/react-router'
import { receiveInstagramWebhook, verifyInstagramWebhook } from '#/server/replies/webhook-route'

// The Instagram webhook callback set in the Meta app: https://glendy.ai/api/webhooks/instagram, fields comments,
// messages and messaging_postbacks (docs/app-review/meta.md).
export const Route = createFileRoute('/api/webhooks/instagram')({
  server: {
    handlers: {
      GET: ({ request }) => verifyInstagramWebhook(request),
      POST: ({ request }) => receiveInstagramWebhook(request),
    },
  },
})
