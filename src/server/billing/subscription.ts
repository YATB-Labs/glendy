// BYOM (Bring Your Own Model) subscription operations ($10/month or $100/year, Stripe test mode only).
// Active/trialing subscribers bypass the 100/week free-tier MCP limit (src/server/mcp/quota.ts) and pay
// nothing from their wallet for external-agent MCP board operations. Hosted AI tools remain metered via the wallet.
// Self-hosted builds (BILLING_ENABLED=false) keep billing off and return `billing_off`.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import {
  BYOM_ENTITLED_STATUSES,
  BYOM_INTERVALS,
  BYOM_PRICE_CENTS,
  BYOM_SUBSCRIPTION_STATUSES,
  BYOM_TERMINAL_STATUSES,
  type ByomInterval,
  type ByomSubscriptionStatus,
} from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { db } from '#/server/db/client'
import { billingCustomer, byomSubscription } from '#/server/db/schema'
import {
  createBillingPortalSession,
  createCheckoutSession,
  expectedLivemode,
  getSubscription,
  updateSubscription,
  type CheckoutSession,
  type StripeInvoice,
  type StripeSubscription,
  type VerifiedStripeEvent,
} from './stripe'
import { byomEnabled } from './flags'
import { stripeCustomer, type BillingActor } from './wallet'

const BYOM_KIND = 'byom_subscription'
const PERIOD_GRACE_MS = 48 * 60 * 60 * 1000
const NON_TERMINAL_BLOCKING: ByomSubscriptionStatus[] = ['active', 'trialing', 'past_due', 'unpaid', 'paused']

export type ByomSubscriptionView = {
  stripeSubscriptionId: string
  interval: ByomInterval
  amountCents: number
  status: ByomSubscriptionStatus
  entitled: boolean
  cancelAtPeriodEnd: boolean
  currentPeriodEnd: Date | null
  canceledAt: Date | null
}

function isRowEntitled(row: { status: ByomSubscriptionStatus; currentPeriodEnd: Date | null }, nowMs = Date.now()): boolean {
  if (!(BYOM_ENTITLED_STATUSES as readonly string[]).includes(row.status)) return false
  if (row.currentPeriodEnd && row.currentPeriodEnd.getTime() + PERIOD_GRACE_MS < nowMs) return false
  return true
}

function toView(row: typeof byomSubscription.$inferSelect, nowMs = Date.now()): ByomSubscriptionView {
  return {
    stripeSubscriptionId: row.stripeSubscriptionId,
    interval: row.interval,
    amountCents: row.amountCents,
    status: row.status,
    entitled: isRowEntitled(row, nowMs),
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    currentPeriodEnd: row.currentPeriodEnd,
    canceledAt: row.canceledAt,
  }
}

/** True when the BYOM flag is on and `userId` has an entitled BYOM subscription (active or trialing). */
export async function hasActiveByomSubscription(userId: string, nowMs = Date.now()): Promise<boolean> {
  if (!byomEnabled()) return false
  const rows = await db
    .select({ status: byomSubscription.status, currentPeriodEnd: byomSubscription.currentPeriodEnd })
    .from(byomSubscription)
    .where(and(eq(byomSubscription.userId, userId), inArray(byomSubscription.status, [...BYOM_ENTITLED_STATUSES])))
  return rows.some((row) => isRowEntitled(row, nowMs))
}

/** Current BYOM subscription view for `/billing` and headless clients (prefers any non-terminal subscription). */
export async function getByomSubscription(
  actor: BillingActor,
): Promise<{ ok: true; subscription: ByomSubscriptionView | null } | { ok: false; error: 'billing_off' }> {
  if (!byomEnabled()) return { ok: false, error: 'billing_off' }
  const rows = await db
    .select()
    .from(byomSubscription)
    .where(eq(byomSubscription.userId, actor.userId))
    .orderBy(desc(byomSubscription.updatedAt), desc(byomSubscription.createdAt))
    .limit(10)
  const active = rows.find((r) => isRowEntitled(r))
  const attention = rows.find((r) => r.status === 'past_due' || r.status === 'unpaid' || r.status === 'paused')
  const chosen = active ?? attention ?? null
  return { ok: true, subscription: chosen ? toView(chosen) : null }
}

export const startByomCheckoutInput = z.object({
  interval: z.enum(BYOM_INTERVALS),
})

/**
 * Starts a Stripe test-mode Checkout session for the BYOM subscription ($10/month or $100/year) using inline
 * recurring `price_data` so no pre-created Stripe products or prices are required.
 */
export async function startByomCheckout(
  actor: BillingActor,
  input: z.infer<typeof startByomCheckoutInput>,
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'already_subscribed' | 'checkout_failed' }> {
  if (!byomEnabled()) return { ok: false, error: 'billing_off' }
  const { interval } = startByomCheckoutInput.parse(input)

  const existing = await db
    .select({ id: byomSubscription.stripeSubscriptionId, status: byomSubscription.status, currentPeriodEnd: byomSubscription.currentPeriodEnd })
    .from(byomSubscription)
    .where(and(eq(byomSubscription.userId, actor.userId), inArray(byomSubscription.status, NON_TERMINAL_BLOCKING)))
  if (existing.some((r) => r.status !== 'active' && r.status !== 'trialing' ? true : isRowEntitled(r))) {
    return { ok: false, error: 'already_subscribed' }
  }

  try {
    const origin = env.BETTER_AUTH_URL
    const customer = await stripeCustomer(actor.userId)
    const metadata = { kind: BYOM_KIND, user_id: actor.userId, interval }
    const session = await createCheckoutSession(`byom-${actor.userId}-${interval}-${crypto.randomUUID()}`, {
      mode: 'subscription',
      customer,
      client_reference_id: actor.userId,
      metadata,
      subscription_data: { metadata },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: BYOM_PRICE_CENTS[interval],
            recurring: { interval },
            product_data: { name: `${siteConfig.name} BYOM` },
          },
        },
      ],
      allow_promotion_codes: true,
      payment_method_collection: 'if_required',
      success_url: `${origin}/billing?byom=success`,
      cancel_url: `${origin}/billing?byom=canceled`,
    })
    if (session.livemode !== expectedLivemode() || !session.url) throw new Error('Invalid Checkout session response')
    return { ok: true, checkoutUrl: session.url }
  } catch (error) {
    console.error('BYOM checkout failed', { userId: actor.userId, interval, error: String(error) })
    return { ok: false, error: 'checkout_failed' }
  }
}

export const setByomCancelInput = z.object({
  cancelAtPeriodEnd: z.boolean(),
})

/** Schedules cancellation at period end or resumes an active BYOM subscription, syncing Stripe's response to D1. */
export async function setByomCancelAtPeriodEnd(
  actor: BillingActor,
  input: z.infer<typeof setByomCancelInput>,
): Promise<{ ok: true; subscription: ByomSubscriptionView } | { ok: false; error: 'billing_off' | 'not_found' | 'update_failed' }> {
  if (!byomEnabled()) return { ok: false, error: 'billing_off' }
  const { cancelAtPeriodEnd } = setByomCancelInput.parse(input)

  const rows = await db
    .select()
    .from(byomSubscription)
    .where(and(eq(byomSubscription.userId, actor.userId), inArray(byomSubscription.status, [...BYOM_ENTITLED_STATUSES])))
    .orderBy(desc(byomSubscription.updatedAt))
  const target = rows.find((r) => isRowEntitled(r))
  if (!target) return { ok: false, error: 'not_found' }

  try {
    const updated = await updateSubscription(target.stripeSubscriptionId, { cancel_at_period_end: cancelAtPeriodEnd })
    const saved = await syncStripeSubscription(updated, { fallbackUserId: actor.userId, syncedAtMs: Date.now() })
    if (!saved) return { ok: false, error: 'update_failed' }
    return { ok: true, subscription: toView(saved) }
  } catch (error) {
    console.error('BYOM cancel toggle failed', { userId: actor.userId, cancelAtPeriodEnd, error: String(error) })
    return { ok: false, error: 'update_failed' }
  }
}

/** Opens a Stripe test-mode Billing Portal session so the subscriber can update their payment method or invoices. */
export async function createByomPortalSession(
  actor: BillingActor,
): Promise<{ ok: true; portalUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'portal_failed' }> {
  if (!byomEnabled()) return { ok: false, error: 'billing_off' }
  const customer = await db
    .select({ stripeCustomerId: billingCustomer.stripeCustomerId })
    .from(billingCustomer)
    .where(eq(billingCustomer.userId, actor.userId))
    .get()
  if (!customer) return { ok: false, error: 'not_found' }
  try {
    const { url } = await createBillingPortalSession(customer.stripeCustomerId, `${env.BETTER_AUTH_URL}/billing`)
    if (!url) throw new Error('Portal session missing url')
    return { ok: true, portalUrl: url }
  } catch (error) {
    console.error('Stripe billing portal failed', { userId: actor.userId, error: String(error) })
    return { ok: false, error: 'portal_failed' }
  }
}

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  typeof ref === 'string' ? ref : ref && typeof ref === 'object' && typeof ref.id === 'string' ? ref.id : null

function isValidStatus(s: string): s is ByomSubscriptionStatus {
  return (BYOM_SUBSCRIPTION_STATUSES as readonly string[]).includes(s)
}

function isValidInterval(s: string | null | undefined): s is ByomInterval {
  return Boolean(s && (BYOM_INTERVALS as readonly string[]).includes(s))
}

function extractPeriodEnd(sub: StripeSubscription): Date | null {
  const sec = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null
  return typeof sec === 'number' && Number.isFinite(sec) ? new Date(sec * 1000) : null
}

/**
 * Persists an authoritative Stripe Subscription object into `byom_subscription`.
 * Guards against live-mode objects, unrelated subscriptions, stale timestamps, and resurrection of terminal rows.
 */
export async function syncStripeSubscription(
  sub: StripeSubscription,
  opts: { checkoutSessionId?: string | null; fallbackUserId?: string | null; syncedAtMs?: number } = {},
): Promise<typeof byomSubscription.$inferSelect | null> {
  if (sub.livemode !== expectedLivemode()) return null
  if (sub.metadata?.kind && sub.metadata.kind !== BYOM_KIND) return null
  if (!isValidStatus(sub.status)) return null

  const stripeCustomerId = idOf(sub.customer)
  if (!stripeCustomerId) return null

  const existing = await db.select().from(byomSubscription).where(eq(byomSubscription.stripeSubscriptionId, sub.id)).get()
  const customerRow = await db
    .select({ userId: billingCustomer.userId })
    .from(billingCustomer)
    .where(eq(billingCustomer.stripeCustomerId, stripeCustomerId))
    .get()

  const userId = existing?.userId ?? customerRow?.userId ?? sub.metadata?.user_id ?? opts.fallbackUserId ?? null
  if (!userId) return null
  // If both customer table and metadata name a user, require them to agree.
  if (customerRow && sub.metadata?.user_id && customerRow.userId !== sub.metadata.user_id) return null
  // Ignore subscriptions that are neither already tracked nor tagged as BYOM.
  if (!existing && sub.metadata?.kind !== BYOM_KIND) return null

  const itemPrice = sub.items?.data?.[0]?.price
  const intervalRaw = itemPrice?.recurring?.interval ?? sub.metadata?.interval ?? existing?.interval
  if (!isValidInterval(intervalRaw)) return null
  if (itemPrice?.currency && itemPrice.currency.toLowerCase() !== 'usd') return null
  const amountCents = itemPrice?.unit_amount ?? existing?.amountCents ?? BYOM_PRICE_CENTS[intervalRaw]
  if (amountCents !== BYOM_PRICE_CENTS[intervalRaw]) return null

  const syncedAtMs = opts.syncedAtMs ?? Date.now()
  if (existing) {
    // Reject stale events, never resurrect a terminal subscription row, and prevent same-second incomplete regression.
    if (existing.stripeSyncedAt.getTime() > syncedAtMs) return existing
    const existingTerminal = (BYOM_TERMINAL_STATUSES as readonly string[]).includes(existing.status)
    const nextTerminal = (BYOM_TERMINAL_STATUSES as readonly string[]).includes(sub.status)
    if (existingTerminal && !nextTerminal) return existing
    if (existing.stripeSyncedAt.getTime() === syncedAtMs && existing.status !== 'incomplete' && sub.status === 'incomplete') {
      return existing
    }
  }

  const values: typeof byomSubscription.$inferInsert = {
    stripeSubscriptionId: sub.id,
    userId,
    stripeCustomerId,
    stripeCheckoutSessionId: opts.checkoutSessionId ?? existing?.stripeCheckoutSessionId ?? null,
    interval: intervalRaw,
    amountCents,
    status: sub.status,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    currentPeriodEnd: extractPeriodEnd(sub) ?? existing?.currentPeriodEnd ?? null,
    canceledAt: sub.canceled_at ? new Date(sub.canceled_at * 1000) : (existing?.canceledAt ?? null),
    endedAt: sub.ended_at ? new Date(sub.ended_at * 1000) : (existing?.endedAt ?? null),
    stripeSyncedAt: new Date(syncedAtMs),
  }

  await db
    .insert(byomSubscription)
    .values(values)
    .onConflictDoUpdate({
      target: byomSubscription.stripeSubscriptionId,
      set: {
        stripeCheckoutSessionId: values.stripeCheckoutSessionId,
        interval: values.interval,
        amountCents: values.amountCents,
        status: values.status,
        cancelAtPeriodEnd: values.cancelAtPeriodEnd,
        currentPeriodEnd: values.currentPeriodEnd,
        canceledAt: values.canceledAt,
        endedAt: values.endedAt,
        stripeSyncedAt: values.stripeSyncedAt,
      },
    })

  // Backfill billing_customer mapping if this webhook arrived before/without a local customer row.
  await db.insert(billingCustomer).values({ userId, stripeCustomerId }).onConflictDoNothing()

  return (await db.select().from(byomSubscription).where(eq(byomSubscription.stripeSubscriptionId, sub.id)).get()) ?? null
}

/**
 * Reconciles one verified Stripe webhook event for BYOM subscriptions.
 * - `customer.subscription.*` carries the signed Stripe Subscription object directly; monotonic `stripeSyncedAt`
 *   and terminal-state guards ensure duplicate and out-of-order deliveries converge without touching `wallet_ledger`.
 * - `checkout.session.*` (subscription mode) and `invoice.paid` / `invoice.payment_failed` fetch the authoritative
 *   Subscription from Stripe (`GET /v1/subscriptions/{id}`) and apply the same upsert.
 */
export async function applyByomStripeEvent(event: VerifiedStripeEvent): Promise<void> {
  if (!byomEnabled()) return
  if (event.livemode !== expectedLivemode()) return
  const syncedAtMs = event.created ? event.created * 1000 : Date.now()

  if (
    event.type === 'customer.subscription.created' ||
    event.type === 'customer.subscription.updated' ||
    event.type === 'customer.subscription.deleted'
  ) {
    const sub = event.data.object as unknown as StripeSubscription
    if (!sub?.id || sub.livemode !== expectedLivemode()) return
    await syncStripeSubscription(sub, { fallbackUserId: sub.metadata?.user_id ?? null, syncedAtMs })
    return
  }

  let subscriptionId: string | null
  let checkoutSessionId: string | null = null
  let fallbackUserId: string | null = null

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as unknown as CheckoutSession
    if (session.livemode !== expectedLivemode() || session.mode !== 'subscription') return
    if (session.metadata?.kind && session.metadata.kind !== BYOM_KIND) return
    subscriptionId = idOf(session.subscription as string | { id: string } | null | undefined)
    checkoutSessionId = session.id
    fallbackUserId = session.metadata?.user_id ?? session.client_reference_id ?? null
  } else if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    const invoice = event.data.object as unknown as StripeInvoice
    if (invoice.livemode !== expectedLivemode()) return
    subscriptionId = idOf(invoice.subscription) ?? idOf(invoice.parent?.subscription_details?.subscription)
  } else {
    return
  }

  if (!subscriptionId) return
  const authoritative = await getSubscription(subscriptionId)
  await syncStripeSubscription(authoritative, {
    checkoutSessionId,
    fallbackUserId,
    syncedAtMs: Math.max(syncedAtMs, Date.now()),
  })
}
