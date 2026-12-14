import { createFileRoute } from '@tanstack/react-router'
import { receiveStripeWebhook } from '#/server/billing/webhook-route'

// The Stripe webhook endpoint: https://glendy.ai/api/webhooks/stripe, with the checkout.session.completed,
// async_payment_succeeded, async_payment_failed and expired events, signed with STRIPE_WEBHOOK_SECRET.
export const Route = createFileRoute('/api/webhooks/stripe')({
  server: { handlers: { POST: ({ request }) => receiveStripeWebhook(request) } },
})
