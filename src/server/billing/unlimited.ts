// Unlimited external agent calls: a $20/month Stripe test-mode subscription per brand.
// While a brand's plan is entitled, executeMcpTool (src/server/mcp/tools.ts) admits its calls without touching the
// prepaid balance, which stays put for when the plan ends. Separate from legacy BYOM (subscription.ts, user-scoped).
// Self-hosted builds (BILLING_ENABLED=false) and legacy BYOM mode return `billing_off` and write nothing.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { BYOM_ENTITLED_STATUSES, BYOM_SUBSCRIPTION_STATUSES, UNLIMITED_PRICE_CENTS, type ByomSubscriptionStatus } from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallSubscription } from '#/server/db/schema'
import type { AgentCallsActor } from './agent-calls'
import { agentCallsEnabled } from './flags'
import {
  createBillingPortalSession,
  createCheckoutSession,
  getSubscription,
  updateSubscription,
  type CheckoutSession,
  type StripeInvoice,
  type StripeSubscription,
  type VerifiedStripeEvent,
} from './stripe'
import { stripeCustomer } from './wallet'

export const UNLIMITED_KIND = 'agent_call_unlimited'
// Stripe renews at period end and its webhook can lag, so entitlement outlives current_period_end by this much.
const PERIOD_GRACE_MS = 48 * 60 * 60 * 1000
const NEEDS_PAYMENT: ByomSubscriptionStatus[] = ['past_due', 'unpaid', 'paused']

type SubscriptionRow = typeof agentCallSubscription.$inferSelect

export type UnlimitedPlanView = {
  status: ByomSubscriptionStatus
  entitled: boolean
  cancelAtPeriodEnd: boolean
  currentPeriodEnd: Date | null
}

export function isUnlimitedEntitled(row: Pick<SubscriptionRow, 'status' | 'currentPeriodEnd'>, nowMs = Date.now()): boolean {
  if (!(BYOM_ENTITLED_STATUSES as readonly string[]).includes(row.status)) return false
  return !row.currentPeriodEnd || row.currentPeriodEnd.getTime() + PERIOD_GRACE_MS > nowMs
}

const toView = (row: SubscriptionRow, nowMs = Date.now()): UnlimitedPlanView => ({
  status: row.status,
  entitled: isUnlimitedEntitled(row, nowMs),
  cancelAtPeriodEnd: row.cancelAtPeriodEnd,
  currentPeriodEnd: row.currentPeriodEnd,
})

const brandRows = (brandId: string) =>
  db
    .select()
    .from(agentCallSubscription)
    .where(eq(agentCallSubscription.brandId, brandId))
    .orderBy(desc(agentCallSubscription.updatedAt))
    .limit(10)

/** The plan to show and act on: the entitled subscription, else one waiting on payment, else none. */
async function currentRow(brandId: string, nowMs = Date.now()) {
  const rows = await brandRows(brandId)
  return rows.find((r) => isUnlimitedEntitled(r, nowMs)) ?? rows.find((r) => NEEDS_PAYMENT.includes(r.status)) ?? null
}

/** Metering hot path: whether `brandId` has an entitled Unlimited plan. False while prepaid billing is off. */
export async function hasUnlimitedAgentCalls(brandId: string, nowMs = Date.now()): Promise<boolean> {
  if (!agentCallsEnabled()) return false
  const rows = await db
    .select({ status: agentCallSubscription.status, currentPeriodEnd: agentCallSubscription.currentPeriodEnd })
    .from(agentCallSubscription)
    .where(and(eq(agentCallSubscription.brandId, brandId), inArray(agentCallSubscription.status, [...BYOM_ENTITLED_STATUSES])))
  return rows.some((row) => isUnlimitedEntitled(row, nowMs))
}

export const unlimitedBrandInput = z.object({ brandId: z.string().min(1) })

/** The brand's Unlimited plan for `/billing` and headless clients. Owner only, like call pack purchases. */
export async function getUnlimitedPlan(
  actor: AgentCallsActor,
  input: z.infer<typeof unlimitedBrandInput>,
): Promise<{ ok: true; plan: UnlimitedPlanView | null } | { ok: false; error: 'billing_off' | 'not_found' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = unlimitedBrandInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const row = await currentRow(brandId)
  return { ok: true, plan: row ? toView(row) : null }
}

/** Starts a Stripe test-mode Checkout for Unlimited on `brandId`, with inline recurring `price_data` (no Stripe price). */
export async function startUnlimitedCheckout(
  actor: AgentCallsActor,
  input: z.infer<typeof unlimitedBrandInput>,
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'already_subscribed' | 'checkout_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = unlimitedBrandInput.parse(input)
  const owned = await requireBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  if (await currentRow(owned.id)) return { ok: false, error: 'already_subscribed' }

  try {
    const origin = env.BETTER_AUTH_URL
    const brandQuery = encodeURIComponent(owned.id)
    const metadata = { kind: UNLIMITED_KIND, brand_id: owned.id, user_id: actor.userId }
    const session = await createCheckoutSession(`agent-unlimited-${owned.id}-${crypto.randomUUID()}`, {
      mode: 'subscription',
      customer: await stripeCustomer(actor.userId),
      client_reference_id: owned.id,
      metadata,
      subscription_data: { metadata },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: UNLIMITED_PRICE_CENTS,
            recurring: { interval: 'month' },
            product_data: { name: `${siteConfig.name} Unlimited external agent calls (${owned.name})` },
          },
        },
      ],
      success_url: `${origin}/billing?brand=${brandQuery}&unlimited=success`,
      cancel_url: `${origin}/billing?brand=${brandQuery}&unlimited=canceled`,
    })
    if (session.livemode === true || !session.url) throw new Error('Invalid Checkout session response')
    return { ok: true, checkoutUrl: session.url }
  } catch (error) {
    console.error('Unlimited checkout failed', { brandId: owned.id, error: String(error) })
    return { ok: false, error: 'checkout_failed' }
  }
}

export const setUnlimitedCancelInput = unlimitedBrandInput.extend({ cancelAtPeriodEnd: z.boolean() })

/** Schedules cancellation at period end, or resumes, the brand's entitled plan, and saves Stripe's answer. */
export async function setUnlimitedCancelAtPeriodEnd(
  actor: AgentCallsActor,
  input: z.infer<typeof setUnlimitedCancelInput>,
): Promise<{ ok: true; plan: UnlimitedPlanView } | { ok: false; error: 'billing_off' | 'not_found' | 'update_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, cancelAtPeriodEnd } = setUnlimitedCancelInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const target = (await brandRows(brandId)).find((r) => isUnlimitedEntitled(r))
  if (!target) return { ok: false, error: 'not_found' }
  try {
    const syncedAtMs = Date.now()
    const updated = await updateSubscription(target.stripeSubscriptionId, { cancel_at_period_end: cancelAtPeriodEnd })
    const saved = await syncUnlimitedSubscription(updated, { syncedAtMs })
    if (!saved) return { ok: false, error: 'update_failed' }
    return { ok: true, plan: toView(saved) }
  } catch (error) {
    console.error('Unlimited cancel toggle failed', { brandId, cancelAtPeriodEnd, error: String(error) })
    return { ok: false, error: 'update_failed' }
  }
}

/** A Stripe test-mode Billing Portal session for the customer paying for the brand's plan. */
export async function openUnlimitedPortal(
  actor: AgentCallsActor,
  input: z.infer<typeof unlimitedBrandInput>,
): Promise<{ ok: true; portalUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'portal_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = unlimitedBrandInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const row = (await currentRow(brandId)) ?? (await brandRows(brandId))[0]
  if (!row) return { ok: false, error: 'not_found' }
  try {
    const { url } = await createBillingPortalSession(row.stripeCustomerId, `${env.BETTER_AUTH_URL}/billing?brand=${encodeURIComponent(brandId)}`)
    if (!url) throw new Error('Portal session missing url')
    return { ok: true, portalUrl: url }
  } catch (error) {
    console.error('Unlimited billing portal failed', { brandId, error: String(error) })
    return { ok: false, error: 'portal_failed' }
  }
}

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  typeof ref === 'string' ? ref : ref && typeof ref.id === 'string' ? ref.id : null

const periodEnd = (sub: StripeSubscription): Date | null => {
  const sec = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null
  return typeof sec === 'number' && Number.isFinite(sec) ? new Date(sec * 1000) : null
}

/**
 * Saves an authoritative Stripe Subscription into `agent_call_subscription`. Ignores live-mode objects, subscriptions
 * that are not Unlimited, and a price other than $20/month. `syncedAtMs` (taken before the Stripe read) orders writes:
 * the upsert's WHERE keeps a newer saved state when an older read lands late.
 */
export async function syncUnlimitedSubscription(
  sub: StripeSubscription,
  opts: { checkoutSessionId?: string | null; syncedAtMs: number },
): Promise<SubscriptionRow | null> {
  if (sub.livemode === true) return null
  if (!(BYOM_SUBSCRIPTION_STATUSES as readonly string[]).includes(sub.status)) return null
  const stripeCustomerId = idOf(sub.customer)
  if (!stripeCustomerId) return null

  const existing = await db.select().from(agentCallSubscription).where(eq(agentCallSubscription.stripeSubscriptionId, sub.id)).get()
  if (!existing && sub.metadata?.kind !== UNLIMITED_KIND) return null
  const brandId = existing?.brandId ?? sub.metadata?.brand_id
  const userId = existing?.userId ?? sub.metadata?.user_id
  if (!brandId || !userId) return null
  if (existing && sub.metadata?.brand_id && sub.metadata.brand_id !== existing.brandId) return null

  const price = sub.items?.data?.[0]?.price
  if (
    price &&
    (price.unit_amount !== UNLIMITED_PRICE_CENTS || price.currency?.toLowerCase() !== 'usd' || price.recurring?.interval !== 'month')
  ) {
    console.error('Unlimited subscription price mismatch', { subscriptionId: sub.id, price })
    return null
  }

  const values: typeof agentCallSubscription.$inferInsert = {
    stripeSubscriptionId: sub.id,
    brandId,
    userId,
    stripeCustomerId,
    stripeCheckoutSessionId: opts.checkoutSessionId ?? existing?.stripeCheckoutSessionId ?? null,
    status: sub.status as ByomSubscriptionStatus,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    currentPeriodEnd: periodEnd(sub) ?? existing?.currentPeriodEnd ?? null,
    canceledAt: sub.canceled_at ? new Date(sub.canceled_at * 1000) : (existing?.canceledAt ?? null),
    endedAt: sub.ended_at ? new Date(sub.ended_at * 1000) : (existing?.endedAt ?? null),
    stripeSyncedAt: new Date(opts.syncedAtMs),
    updatedAt: new Date(),
  }
  const { stripeSubscriptionId: _id, brandId: _b, userId: _u, ...set } = values
  await db
    .insert(agentCallSubscription)
    .values(values)
    .onConflictDoUpdate({
      target: agentCallSubscription.stripeSubscriptionId,
      set,
      setWhere: sql`excluded.stripe_synced_at >= ${agentCallSubscription.stripeSyncedAt}`,
    })
  return (await db.select().from(agentCallSubscription).where(eq(agentCallSubscription.stripeSubscriptionId, sub.id)).get()) ?? null
}

const isTracked = async (subscriptionId: string) =>
  Boolean(
    await db
      .select({ id: agentCallSubscription.stripeSubscriptionId })
      .from(agentCallSubscription)
      .where(eq(agentCallSubscription.stripeSubscriptionId, subscriptionId))
      .get(),
  )

/**
 * Reconciles one verified Stripe event for Unlimited: Checkout completion, subscription updates and deletion, and
 * invoice payment results. Every event re-reads the Subscription from Stripe, so duplicates and out-of-order deliveries
 * converge on Stripe's current state. Events for other products (BYOM, call packs, wallet) are ignored.
 */
export async function applyUnlimitedStripeEvent(event: VerifiedStripeEvent): Promise<void> {
  if (!agentCallsEnabled() || event.livemode === true) return
  const object = event.data.object
  let subscriptionId: string | null = null
  let checkoutSessionId: string | null = null

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = object as unknown as CheckoutSession
    if (session.livemode === true || session.metadata?.kind !== UNLIMITED_KIND || session.mode !== 'subscription') return
    subscriptionId = idOf(session.subscription)
    checkoutSessionId = session.id
  } else if (event.type.startsWith('customer.subscription.')) {
    const sub = object as unknown as StripeSubscription
    if (sub.metadata?.kind === UNLIMITED_KIND || (sub.id && (await isTracked(sub.id)))) subscriptionId = sub.id
  } else if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    const invoice = object as unknown as StripeInvoice
    const id = idOf(invoice.subscription) ?? idOf(invoice.parent?.subscription_details?.subscription)
    if (id && (invoice.parent?.subscription_details?.metadata?.kind === UNLIMITED_KIND || (await isTracked(id)))) subscriptionId = id
  }
  if (!subscriptionId) return

  const syncedAtMs = Date.now()
  const authoritative = await getSubscription(subscriptionId)
  await syncUnlimitedSubscription(authoritative, { checkoutSessionId, syncedAtMs })
}

