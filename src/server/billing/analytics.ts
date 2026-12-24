// The billing funnel in PostHog (docs/billing-funnel.md), through the Worker's existing client. Strictly fail-open: every
// send runs in waitUntil and swallows its errors, and nothing runs while PostHog is not configured.
import { waitUntil } from 'cloudflare:workers'
import { CALL_PLAN_UNIT_CENTS } from '#/lib/billing'
import { db } from '#/server/db/client'
import { billingAnalyticsEvent } from '#/server/db/schema'
import { getServerPostHog } from '#/server/posthog'
import { autoReplyAddonItem, callPlanItem, type CheckoutSession, type StripeInvoice, type StripeSubscription, type VerifiedStripeEvent } from './stripe'

type Plan = { brand_id: string; plan: 'agent_call_plan'; quantity: number; list_price_cents: number }

/** Ids, numbers and fixed values only: never a name, an email, card data or a Stripe URL. */
type BillingEvent =
  | { event: 'checkout_started'; properties: Plan & { checkout_id: string } }
  | { event: 'checkout_completed'; properties: Plan & { checkout_id: string; payment_status: CheckoutSession['payment_status'] } }
  | { event: 'checkout_canceled'; properties: { brand_id: string; checkout_id: string; reason: 'returned' | 'expired' } }
  | { event: 'subscription_upgraded' | 'subscription_downgraded'; properties: Plan & { previous_quantity: number } }
  | { event: 'subscription_cancel_scheduled' | 'subscription_resumed'; properties: Plan }
  | { event: 'auto_reply_addon_added' | 'auto_reply_addon_removed'; properties: Plan }
  | { event: 'subscription_ended'; properties: Plan & { reason: string | null } }
  | { event: 'subscription_payment_failed'; properties: Plan & { attempt: number | null } }
  | { event: 'billing_portal_opened'; properties: { brand_id: string; flow: 'update' | 'home' } }
  | { event: 'free_weekly_limit_reached'; properties: { brand_id: string; limit: number } }

export const planProperties = (brandId: string, quantity: number): Plan => ({
  brand_id: brandId,
  plan: 'agent_call_plan',
  quantity,
  list_price_cents: quantity * CALL_PLAN_UNIT_CENTS,
})

/** Sends `event` for the user after the response, at most once per `onceKey`. Never fails or slows the caller. */
export function captureBillingEvent(userId: string, event: BillingEvent, { onceKey, timestamp }: { onceKey?: string; timestamp?: Date } = {}) {
  const send = async () => {
    const client = getServerPostHog()
    if (!client) return
    if (onceKey) {
      const claimed = await db.insert(billingAnalyticsEvent).values({ eventKey: onceKey }).onConflictDoNothing().returning()
      if (claimed.length === 0) return
    }
    await client.captureImmediate({ distinctId: userId, ...event, timestamp })
  }
  waitUntil(send().catch((error) => console.warn('Billing analytics event not sent', { event: event.event, error: String(error) })))
}

/** The cancel link and Stripe's later expiry of the same Checkout share a key, so only the first one counts. */
export function captureCheckoutCanceled(userId: string, brandId: string, checkoutId: string, reason: 'returned' | 'expired', timestamp?: Date) {
  captureBillingEvent(
    userId,
    { event: 'checkout_canceled', properties: { brand_id: brandId, checkout_id: checkoutId, reason } },
    { onceKey: `checkout_canceled:${checkoutId}`, timestamp },
  )
}

/** Checkouts opened before `checkout_id` was in the metadata fall back to the session id. */
export const checkoutIdOf = (session: CheckoutSession) => session.metadata?.checkout_id ?? session.id

const cancelScheduled = (sub: StripeSubscription) => Boolean(sub.cancel_at_period_end || sub.cancel_at)

/**
 * What a `customer.subscription.updated` event changed. It comes from the event's own `previous_attributes`, because a
 * portal return often saves the change before the webhook arrives.
 */
export function subscriptionChange(event: VerifiedStripeEvent, savedQuantity: number) {
  const sub = event.data.object as unknown as StripeSubscription
  const changed = (event.data.previous_attributes ?? {}) as Partial<StripeSubscription>
  const quantity = callPlanItem(sub)?.quantity ?? savedQuantity
  const scheduled = cancelScheduled(sub)
  const addon = Boolean(autoReplyAddonItem(sub))
  return {
    quantity,
    previousQuantity: callPlanItem(changed)?.quantity ?? quantity,
    addon: !changed.items || Boolean(autoReplyAddonItem(changed)) === addon ? null : addon ? ('added' as const) : ('removed' as const),
    previousStatus: changed.status ?? sub.status,
    cancellation: cancelScheduled({ ...sub, ...changed }) === scheduled ? null : scheduled ? ('scheduled' as const) : ('resumed' as const),
  }
}

/** Sends the events a verified call plan webhook stands for, once its subscription is saved. */
export function captureStripeEvent(event: VerifiedStripeEvent, saved: { userId: string; brandId: string; quantity: number }) {
  const timestamp = event.created ? new Date(event.created * 1000) : undefined
  const plan = planProperties(saved.brandId, saved.quantity)
  const send = (onceKey: string, billingEvent: BillingEvent) => captureBillingEvent(saved.userId, billingEvent, { onceKey, timestamp })

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object as unknown as CheckoutSession
      // A delayed payment method completes unpaid, then sends async_payment_succeeded.
      if (session.payment_status === 'unpaid') return
      const checkoutId = checkoutIdOf(session)
      return send(`checkout_completed:${checkoutId}`, {
        event: 'checkout_completed',
        properties: { ...plan, checkout_id: checkoutId, payment_status: session.payment_status },
      })
    }
    case 'customer.subscription.updated': {
      const { quantity, previousQuantity, addon, cancellation } = subscriptionChange(event, saved.quantity)
      const now = planProperties(saved.brandId, quantity)
      if (previousQuantity !== quantity) {
        send(`quantity:${event.id}`, {
          event: quantity > previousQuantity ? 'subscription_upgraded' : 'subscription_downgraded',
          properties: { ...now, previous_quantity: previousQuantity },
        })
      }
      if (addon) send(`addon:${event.id}`, { event: addon === 'added' ? 'auto_reply_addon_added' : 'auto_reply_addon_removed', properties: now })
      if (cancellation) {
        send(`cancel:${event.id}`, { event: cancellation === 'scheduled' ? 'subscription_cancel_scheduled' : 'subscription_resumed', properties: now })
      }
      return
    }
    case 'customer.subscription.deleted': {
      const sub = event.data.object as unknown as StripeSubscription
      return send(`subscription_ended:${sub.id}`, { event: 'subscription_ended', properties: { ...plan, reason: sub.cancellation_details?.reason ?? null } })
    }
    case 'invoice.payment_failed': {
      const invoice = event.data.object as unknown as StripeInvoice
      return send(`payment_failed:${event.id}`, { event: 'subscription_payment_failed', properties: { ...plan, attempt: invoice.attempt_count ?? null } })
    }
  }
}
