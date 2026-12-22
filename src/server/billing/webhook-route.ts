// The browser-free adapter for Stripe's webhook (src/routes/api/webhooks/stripe.ts).
// Verifies the signature, requires the event's livemode to match STRIPE_SECRET_KEY's mode, and dispatches billing events.
//
// Events the endpoint must subscribe to in Stripe (one endpoint per mode, each with its own signing secret):
//   Launch call plan (BILLING_ENABLED, BYOM_ENABLED off):
//     checkout.session.completed, checkout.session.async_payment_succeeded,
//     customer.subscription.created, customer.subscription.updated, customer.subscription.deleted,
//     invoice.paid, invoice.payment_failed
//   Legacy wallet (AI_WALLET_ENABLED) adds: checkout.session.async_payment_failed, checkout.session.expired
import { env } from 'cloudflare:workers'
import { captureServerException } from '#/server/posthog'
import { applyCallPlanStripeEvent, CALL_PLAN_KIND } from './call-plan'
import { agentCallsEnabled, aiWalletEnabled, billingEnabled, byomEnabled } from './flags'
import { stripeKeyMode, verifiedEvent, type CheckoutSession } from './stripe'
import { applyByomStripeEvent } from './subscription'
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
  const mode = stripeKeyMode(env.STRIPE_SECRET_KEY)
  if (!mode) {
    console.error('Stripe webhook cannot run: STRIPE_SECRET_KEY is missing or malformed', { eventId: event.id, type: event.type })
    return new Response(null, { status: 500 })
  }
  if (event.livemode !== (mode === 'live')) {
    console.warn('Refused Stripe webhook event whose livemode does not match the key', { eventId: event.id, type: event.type, keyMode: mode })
    return new Response(null, { status: 400 })
  }
  try {
    if (event.type.startsWith('checkout.session.')) {
      const session = event.data.object as unknown as CheckoutSession
      if (session.metadata?.kind === CALL_PLAN_KIND) {
        if (agentCallsEnabled()) await applyCallPlanStripeEvent(event)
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
      if (agentCallsEnabled()) await applyCallPlanStripeEvent(event)
      if (byomEnabled()) await applyByomStripeEvent(event)
    }
  } catch (error) {
    console.error('Stripe webhook failed', { eventId: event.id, type: event.type, error: String(error) })
    captureServerException(error, 'worker')
    return new Response(null, { status: 500 })
  }
  return new Response(null, { status: 200 })
}
