// Stripe's Customer Portal cannot add a second product, and it refuses to change the units of a subscription that has one.
import { z } from 'zod'
import { ENTITLED_STATUSES, MAX_SELF_SERVE_UNITS } from '#/lib/billing'
import { requireManager } from '#/server/brands'
import { captureServerException } from '#/server/posthog'
import { commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import type { AgentCallsActor } from './agent-calls'
import { callPlanBrandInput, currentRow, getCallPlan, isCallPlanEntitled, syncCallPlanSubscription } from './call-plan'
import { mayOpenCustomer } from './customer'
import { billingEnabled } from './flags'
import { autoReplyAddonItem, autoReplyAddonPriceId, callPlanItem, getSubscription, StripeError, updateSubscription, type StripeSubscription } from './stripe'

type Row = NonNullable<Awaited<ReturnType<typeof currentRow>>>

/** Saves only what it read after the change: a webhook for an earlier change can otherwise save older items with a later time. */
async function changeItems(actor: AgentCallsActor, row: Row, change: (sub: StripeSubscription) => Record<string, unknown> | null) {
  // It charges the saved card, so it takes who may open that customer's portal.
  if (!(await mayOpenCustomer(actor.userId, row.brandId, row.stripeCustomerId))) return { ok: false as const, error: 'payer_only' as const }
  let failure: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const syncedAtMs = Date.now()
      const sub = await getSubscription(row.stripeSubscriptionId)
      const item = change(sub)
      if (!item) {
        if (await syncCallPlanSubscription(sub, { syncedAtMs })) return { ok: true as const }
        throw new Error('The subscription was not saved')
      }
      // Stripe takes a subscription's status from its latest invoice, so the $0 one a removal makes would turn a past due
      // plan active again with its real invoice unpaid.
      if (!(ENTITLED_STATUSES as readonly string[]).includes(sub.status)) return { ok: false as const, error: 'plan_required' as const }
      // A scheduled change replaces every item when it takes effect, so it would drop this one without a word.
      if (sub.schedule) return { ok: false as const, error: 'change_scheduled' as const }
      // `error_if_incomplete`: a declined card changes nothing, where Stripe's default would put the whole plan past due.
      await updateSubscription(sub.id, { items: [item], proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' })
    } catch (error) {
      // `resource_missing` is a customer without a card, such as one whose promotion code made Checkout free.
      if (error instanceof StripeError && (error.status === 402 || (error.status === 400 && error.code === 'resource_missing'))) return { ok: false as const, error: 'payment_failed' as const }
      failure = error
    }
  }
  console.error('Subscription change failed', { brandId: row.brandId, error: String(failure) })
  captureServerException(failure, 'server_function')
  return { ok: false as const, error: 'change_failed' as const }
}

export const setAutoReplyAddonInput = callPlanBrandInput.extend({ on: z.boolean() })

/**
 * Adds or removes the $20/month add-on that takes the watermark off a brand's auto replies. Both take effect at once: adding
 * charges the rest of the period to the saved card, removing leaves the unused days as credit on the customer's balance.
 */
export async function setAutoReplyAddon(actor: AgentCallsActor, input: z.infer<typeof setAutoReplyAddonInput>) {
  if (!billingEnabled()) return { ok: false as const, error: 'billing_off' as const }
  const { brandId, on } = setAutoReplyAddonInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  if (on && !(await commentAutoReplyEnabledForUser(actor.userId))) return { ok: false as const, error: 'not_found' as const }
  const price = autoReplyAddonPriceId()
  if (!price) {
    console.error('Auto-reply add-on: STRIPE_AUTO_REPLY_ADDON_PRICE_ID is not set or malformed', { brandId })
    return { ok: false as const, error: 'addon_unavailable' as const }
  }
  const row = await currentRow(brandId)
  if (!row || !isCallPlanEntitled(row)) return { ok: false as const, error: 'plan_required' as const }
  const changed = await changeItems(actor, row, (sub) => {
    const addon = autoReplyAddonItem(sub)
    if (on) return addon ? null : { price, quantity: 1 }
    return addon ? { id: addon.id, deleted: true } : null
  })
  return changed.ok ? getCallPlan(actor, { brandId }) : changed
}

export const raiseCallPlanUnitsInput = callPlanBrandInput.extend({ quantity: z.number().int().min(1).max(MAX_SELF_SERVE_UNITS) })

/** Raises a brand's plan to `quantity` units, charging the rest of the period to the saved card. Never lowers them. */
export async function raiseCallPlanUnits(actor: AgentCallsActor, input: z.infer<typeof raiseCallPlanUnitsInput>) {
  if (!billingEnabled()) return { ok: false as const, error: 'billing_off' as const }
  const { brandId, quantity } = raiseCallPlanUnitsInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const row = await currentRow(brandId)
  if (!row || !isCallPlanEntitled(row)) return { ok: false as const, error: 'plan_required' as const }
  const changed = await changeItems(actor, row, (sub) => {
    const item = callPlanItem(sub)
    return item && (item.quantity ?? 0) < quantity ? { id: item.id, quantity } : null
  })
  return changed.ok ? getCallPlan(actor, { brandId }) : changed
}
