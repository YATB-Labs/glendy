// The browser-free adapter for Stripe's webhook (src/routes/api/webhooks/stripe.ts): the signed POST, handed to
// applyCheckoutEvent once its signature checks out.
import { applyCheckoutEvent } from './carousels'
import { verifiedEvent } from './stripe'

const MAX_WEBHOOK_BYTES = 256 * 1024

/** Verifies the signature before it parses, then applies the event. 500 when that fails, so Stripe delivers it again. */
export async function receiveStripeWebhook(request: Request) {
  if (Number(request.headers.get('content-length')) > MAX_WEBHOOK_BYTES) return new Response(null, { status: 413 })
  const raw = await request.text()
  if (raw.length > MAX_WEBHOOK_BYTES) return new Response(null, { status: 413 })
  const event = await verifiedEvent(raw, request.headers.get('stripe-signature'))
  if (!event) return new Response(null, { status: 400 })
  try {
    await applyCheckoutEvent(event.type, event.data.object)
  } catch (error) {
    console.error('Stripe webhook failed', { eventId: event.id, type: event.type, error: String(error) })
    return new Response(null, { status: 500 })
  }
  return new Response(null, { status: 200 })
}
