// The browser-free adapter for Stripe's webhook (src/routes/api/webhooks/stripe.ts).
// Verifies the signature, refuses live-mode events, and dispatches test-mode billing events.
import { AGENT_CALL_PURCHASE_KIND, applyAgentCallCheckoutEvent } from './agent-calls-checkout'
import { agentCallsEnabled, aiWalletEnabled, billingEnabled, byomEnabled } from './flags'
import { verifiedEvent, type CheckoutSession } from './stripe'
import { applyByomStripeEvent } from './subscription'
import { applyUnlimitedStripeEvent, UNLIMITED_KIND } from './unlimited'
import { applyWalletCheckoutEvent } from './wallet'

const MAX_WEBHOOK_BYTES = 256 * 1024

/** Verifies the signature before parsing, then applies the event. 500 on transient failure so Stripe retries. */
export async function receiveStripeWebhook(request: Request) {
  if (!billingEnabled()) return new Response(null, { status: 404 })
  if (Number(request.headers.get('content-length')) > MAX_WEBHOOK_BYTES) return new Response(null, { status: 413 })
  const raw = await request.text()
  if (raw.length > MAX_WEBHOOK_BYTES) return new Response(null, { status: 413 })
  const event = await verifiedEvent(raw, request.headers.get('stripe-signature'))
  if (!event) return new Response(null, { status: 400 })
  if (event.livemode === true) {
    console.warn('Refused live-mode Stripe webhook event in test-only billing', { eventId: event.id, type: event.type })
    return new Response(null, { status: 400 })
  }
  try {
    if (event.type.startsWith('checkout.session.')) {
      const session = event.data.object as unknown as CheckoutSession
      if (session.metadata?.kind === AGENT_CALL_PURCHASE_KIND) {
        if (agentCallsEnabled()) await applyAgentCallCheckoutEvent(event.type, session)
      } else if (session.metadata?.kind === UNLIMITED_KIND) {
        if (agentCallsEnabled()) await applyUnlimitedStripeEvent(event)
      } else if (session.mode === 'subscription') {
        if (byomEnabled()) await applyByomStripeEvent(event)
      } else if (aiWalletEnabled()) {
        await applyWalletCheckoutEvent(event.type, session)
      }
    } else if (
      event.type.startsWith('customer.subscription.') ||
      event.type === 'invoice.paid' ||
      event.type === 'invoice.payment_failed'
    ) {
      // Each handler ignores subscriptions it does not own (by metadata kind or a stored subscription id).
      if (agentCallsEnabled()) await applyUnlimitedStripeEvent(event)
      if (byomEnabled()) await applyByomStripeEvent(event)
    }
  } catch (error) {
    console.error('Stripe webhook failed', { eventId: event.id, type: event.type, error: String(error) })
    return new Response(null, { status: 500 })
  }
  return new Response(null, { status: 200 })
}
