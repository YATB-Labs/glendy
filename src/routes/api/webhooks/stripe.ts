import { createFileRoute } from '@tanstack/react-router'
import { receiveStripeWebhook } from '#/server/billing/webhook-route'

// The Stripe webhook endpoint: https://glendy.ai/api/webhooks/stripe. src/server/billing/webhook-route.ts lists the events it
// subscribes to, signed with STRIPE_WEBHOOK_SECRET.
export const Route = createFileRoute('/api/webhooks/stripe')({
  server: { handlers: { POST: ({ request }) => receiveStripeWebhook(request) } },
})
