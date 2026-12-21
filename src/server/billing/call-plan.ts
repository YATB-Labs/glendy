import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  BYOM_ENTITLED_STATUSES,
  BYOM_SUBSCRIPTION_STATUSES,
  CALL_PLAN_UNIT_CENTS,
  CALLS_PER_PLAN_UNIT,
  MAX_SAFE_PLAN_QUANTITY,
  type ByomSubscriptionStatus,
} from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallLimitAlert, agentCallPeriodUsage, agentCallSubscription, brand, user } from '#/server/db/schema'
import { sendCallLimitEmail } from '#/server/email'
import type { AgentCallsActor } from './agent-calls'
import { agentCallsEnabled } from './flags'
import {
  createBillingPortalSession,
  callPlanPriceId,
  createCheckoutSession,
  expectedLivemode,
  getSubscription,
  StripeError,
  updateSubscription,
  type CheckoutSession,
  type StripeInvoice,
  type StripeSubscription,
  type VerifiedStripeEvent,
} from './stripe'
import { stripeCustomer } from './wallet'

export const CALL_PLAN_KIND = 'agent_call_plan'
// Stripe renews at period end and its webhook can lag, so entitlement outlives current_period_end by this much.
const PERIOD_GRACE_MS = 48 * 60 * 60 * 1000
const NEEDS_PAYMENT: ByomSubscriptionStatus[] = ['past_due', 'unpaid', 'paused']

type SubscriptionRow = typeof agentCallSubscription.$inferSelect

export type CallPlanView = {
  status: ByomSubscriptionStatus
  entitled: boolean
  cancelAtPeriodEnd: boolean
  quantity: number
  /** Calls allowed in the current billing period: `quantity` million. */
  limit: number
  /** Calls admitted so far in the current billing period. */
  used: number
  /** True when an entitled plan has used its whole limit, so MCP calls are refused. */
  blocked: boolean
  /** The fewest units that still cover `used`: the floor for a decrease. */
  minQuantity: number
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
}

export function isCallPlanEntitled(row: Pick<SubscriptionRow, 'status' | 'currentPeriodEnd'>, nowMs = Date.now()): boolean {
  if (!(BYOM_ENTITLED_STATUSES as readonly string[]).includes(row.status)) return false
  return !row.currentPeriodEnd || row.currentPeriodEnd.getTime() + PERIOD_GRACE_MS > nowMs
}

const planLimit = (quantity: number) => quantity * CALLS_PER_PLAN_UNIT
const minQuantityFor = (used: number) => Math.max(1, Math.ceil(used / CALLS_PER_PLAN_UNIT))

const periodUsage = async (brandId: string, periodStart: Date | null): Promise<number> => {
  if (!periodStart) return 0
  const row = await db
    .select({ n: agentCallPeriodUsage.callCount })
    .from(agentCallPeriodUsage)
    .where(and(eq(agentCallPeriodUsage.brandId, brandId), eq(agentCallPeriodUsage.periodStartMs, periodStart.getTime())))
    .get()
  return row?.n ?? 0
}

async function toView(row: SubscriptionRow, nowMs = Date.now()): Promise<CallPlanView> {
  const entitled = isCallPlanEntitled(row, nowMs)
  const used = await periodUsage(row.brandId, row.currentPeriodStart)
  const limit = planLimit(row.quantity)
  return {
    status: row.status,
    entitled,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    quantity: row.quantity,
    limit,
    used,
    blocked: entitled && used >= limit,
    minQuantity: minQuantityFor(used),
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
  }
}

const brandRows = (brandId: string) =>
  db
    .select()
    .from(agentCallSubscription)
    .where(eq(agentCallSubscription.brandId, brandId))
    .orderBy(desc(agentCallSubscription.updatedAt))
    .limit(10)

async function currentRow(brandId: string, nowMs = Date.now()) {
  const rows = await brandRows(brandId)
  return rows.find((r) => isCallPlanEntitled(r, nowMs)) ?? rows.find((r) => NEEDS_PAYMENT.includes(r.status)) ?? null
}

/** The plan a brand's MCP calls draw on, from its subscription rows newest first; null sends them to the free allowance. */
function pickPlanRow<R extends Pick<SubscriptionRow, 'status' | 'currentPeriodStart' | 'currentPeriodEnd'>>(rows: R[], nowMs: number): R | null {
  const row = rows.find((r) => isCallPlanEntitled(r, nowMs))
  return row?.currentPeriodStart ? row : null
}

export type PlanAdmission =
  | { kind: 'none' }
  | { kind: 'admitted'; used: number; limit: number; periodStartMs: number }
  | { kind: 'at_limit'; used: number; limit: number; periodStartMs: number }

export async function admitPlanCall(brandId: string, nowMs = Date.now()): Promise<PlanAdmission> {
  if (!agentCallsEnabled()) return { kind: 'none' }
  const rows = await db
    .select()
    .from(agentCallSubscription)
    .where(and(eq(agentCallSubscription.brandId, brandId), inArray(agentCallSubscription.status, [...BYOM_ENTITLED_STATUSES])))
    .orderBy(desc(agentCallSubscription.updatedAt))
  const row = pickPlanRow(rows, nowMs)
  if (!row?.currentPeriodStart) return { kind: 'none' }
  const periodStartMs = row.currentPeriodStart.getTime()
  const limit = planLimit(row.quantity)

  const [counted] = await db
    .insert(agentCallPeriodUsage)
    .values({ brandId, periodStartMs, callCount: 1, updatedAt: new Date(nowMs) })
    .onConflictDoUpdate({
      target: [agentCallPeriodUsage.brandId, agentCallPeriodUsage.periodStartMs],
      set: { callCount: sql`${agentCallPeriodUsage.callCount} + 1`, updatedAt: new Date(nowMs) },
      setWhere: sql`${agentCallPeriodUsage.callCount} < ${limit}`,
    })
    .returning({ callCount: agentCallPeriodUsage.callCount })
  if (counted) return { kind: 'admitted', used: counted.callCount, limit, periodStartMs }
  return { kind: 'at_limit', used: await periodUsage(brandId, row.currentPeriodStart), limit, periodStartMs }
}

/** Gives back the slot a failed call took in the plan period it was admitted in. */
export async function refundPlanCall(brandId: string, periodStartMs: number): Promise<void> {
  await db
    .update(agentCallPeriodUsage)
    .set({ callCount: sql`max(${agentCallPeriodUsage.callCount} - 1, 0)`, updatedAt: new Date() })
    .where(and(eq(agentCallPeriodUsage.brandId, brandId), eq(agentCallPeriodUsage.periodStartMs, periodStartMs)))
}

export async function planBrandIds(userId: string, nowMs = Date.now()): Promise<Set<string>> {
  if (!agentCallsEnabled()) return new Set()
  const rows = await db
    .select({
      brandId: agentCallSubscription.brandId,
      status: agentCallSubscription.status,
      currentPeriodStart: agentCallSubscription.currentPeriodStart,
      currentPeriodEnd: agentCallSubscription.currentPeriodEnd,
    })
    .from(agentCallSubscription)
    .innerJoin(brand, eq(brand.id, agentCallSubscription.brandId))
    .where(and(eq(brand.ownerUserId, userId), inArray(agentCallSubscription.status, [...BYOM_ENTITLED_STATUSES])))
    .orderBy(desc(agentCallSubscription.updatedAt))
  const brandIds = new Set(rows.map((row) => row.brandId))
  return new Set([...brandIds].filter((id) => pickPlanRow(rows.filter((row) => row.brandId === id), nowMs)))
}

const billingUrl = (brandId: string, extra = '') => new URL(`/billing?brand=${encodeURIComponent(brandId)}${extra}`, env.BETTER_AUTH_URL).toString()

export async function sendCallLimitAlert(input: { brandId: string; periodStartMs: number; limit: number }): Promise<void> {
  if (!agentCallsEnabled() || !env.EMAIL || !env.EMAIL_FROM) return
  const { brandId, periodStartMs, limit } = input
  try {
    const claimed = await db
      .insert(agentCallLimitAlert)
      .values({ brandId, periodStartMs, limitCalls: limit })
      .onConflictDoNothing()
      .returning({ limit: agentCallLimitAlert.limitCalls })
    if (claimed.length === 0) return
    const owner = await db
      .select({ email: user.email, brandName: brand.name })
      .from(brand)
      .innerJoin(user, eq(user.id, brand.ownerUserId))
      .where(eq(brand.id, brandId))
      .get()
    if (!owner) return
    await sendCallLimitEmail(owner.email, { brandName: owner.brandName, limit, billingUrl: billingUrl(brandId) })
    await db
      .update(agentCallLimitAlert)
      .set({ sentAt: new Date() })
      .where(
        and(
          eq(agentCallLimitAlert.brandId, brandId),
          eq(agentCallLimitAlert.periodStartMs, periodStartMs),
          eq(agentCallLimitAlert.limitCalls, limit),
        ),
      )
  } catch (error) {
    console.error('Call limit alert failed', { brandId, periodStartMs, limit, error: String(error) })
  }
}

const quantitySchema = z.number().int().min(1).max(MAX_SAFE_PLAN_QUANTITY)

export const callPlanBrandInput = z.object({ brandId: z.string().min(1) })

export async function getCallPlan(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<{ ok: true; plan: CallPlanView | null } | { ok: false; error: 'billing_off' | 'not_found' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const row = await currentRow(brandId)
  return { ok: true, plan: row ? await toView(row) : null }
}

export const startCallPlanCheckoutInput = callPlanBrandInput.extend({ quantity: quantitySchema })

export async function startCallPlanCheckout(
  actor: AgentCallsActor,
  input: z.infer<typeof startCallPlanCheckoutInput>,
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'already_subscribed' | 'plan_unavailable' | 'checkout_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, quantity } = startCallPlanCheckoutInput.parse(input)
  const owned = await requireBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  if (await currentRow(owned.id)) return { ok: false, error: 'already_subscribed' }
  const priceId = callPlanPriceId()
  if (!priceId) {
    console.error('Call plan checkout: STRIPE_CALL_PLAN_PRICE_ID is not set or malformed', { brandId })
    return { ok: false, error: 'plan_unavailable' }
  }

  try {
    const metadata = { kind: CALL_PLAN_KIND, brand_id: owned.id, user_id: actor.userId }
    const session = await createCheckoutSession(`agent-plan-${owned.id}-${crypto.randomUUID()}`, {
      mode: 'subscription',
      customer: await stripeCustomer(actor.userId),
      client_reference_id: owned.id,
      metadata,
      subscription_data: { metadata, description: `${siteConfig.name} MCP calls for ${owned.name}` },
      line_items: [{ price: priceId, quantity }],
      success_url: billingUrl(owned.id, '&plan=success'),
      cancel_url: billingUrl(owned.id, '&plan=canceled'),
    })
    if (session.livemode !== expectedLivemode() || !session.url) throw new Error('Invalid Checkout session response')
    return { ok: true, checkoutUrl: session.url }
  } catch (error) {
    console.error('Call plan checkout failed', { brandId: owned.id, error: String(error) })
    return { ok: false, error: 'checkout_failed' }
  }
}

export const setCallPlanCancelInput = callPlanBrandInput.extend({ cancelAtPeriodEnd: z.boolean() })

export async function setCallPlanCancelAtPeriodEnd(
  actor: AgentCallsActor,
  input: z.infer<typeof setCallPlanCancelInput>,
): Promise<{ ok: true; plan: CallPlanView } | { ok: false; error: 'billing_off' | 'not_found' | 'update_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, cancelAtPeriodEnd } = setCallPlanCancelInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const target = (await brandRows(brandId)).find((r) => isCallPlanEntitled(r))
  if (!target) return { ok: false, error: 'not_found' }
  try {
    const syncedAtMs = Date.now()
    const updated = await updateSubscription(target.stripeSubscriptionId, { cancel_at_period_end: cancelAtPeriodEnd })
    const saved = await syncCallPlanSubscription(updated, { syncedAtMs })
    if (!saved) return { ok: false, error: 'update_failed' }
    return { ok: true, plan: await toView(saved) }
  } catch (error) {
    console.error('Call plan cancel toggle failed', { brandId, cancelAtPeriodEnd, error: String(error) })
    return { ok: false, error: 'update_failed' }
  }
}

export const setCallPlanQuantityInput = callPlanBrandInput.extend({ quantity: quantitySchema })

/**
 * Changes the plan to `quantity` units and saves Stripe's answer, so the next MCP call sees the new limit at once.
 * An increase charges the prorated difference now and is refused when the card fails (`payment_failed`), so capacity
 * is never given away unpaid. A decrease may not go below the units the period's usage already needs (`below_usage`),
 * so the limit never sits under the count; Stripe credits the unused difference on the next invoice.
 */
export async function setCallPlanQuantity(
  actor: AgentCallsActor,
  input: z.infer<typeof setCallPlanQuantityInput>,
): Promise<
  | { ok: true; plan: CallPlanView }
  | { ok: false; error: 'billing_off' | 'not_found' | 'update_failed' | 'payment_failed' }
  | { ok: false; error: 'below_usage'; minQuantity: number }
> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, quantity } = setCallPlanQuantityInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const target = (await brandRows(brandId)).find((r) => isCallPlanEntitled(r))
  if (!target) return { ok: false, error: 'not_found' }
  try {
    const syncedAtMs = Date.now()
    // Stripe's own quantity decides increase or decrease: a Portal change may not have reached D1 yet.
    const item = (await getSubscription(target.stripeSubscriptionId)).items?.data?.[0]
    if (!item?.id || typeof item.quantity !== 'number') return { ok: false, error: 'update_failed' }
    if (quantity === item.quantity) return { ok: true, plan: await toView(target) }
    const increase = quantity > item.quantity
    if (!increase) {
      const minQuantity = minQuantityFor(await periodUsage(brandId, target.currentPeriodStart))
      if (quantity < minQuantity) return { ok: false, error: 'below_usage', minQuantity }
    }
    const updated = await updateSubscription(target.stripeSubscriptionId, {
      items: [{ id: item.id, quantity }],
      proration_behavior: increase ? 'always_invoice' : 'create_prorations',
      ...(increase && { payment_behavior: 'error_if_incomplete' }),
    })
    const saved = await syncCallPlanSubscription(updated, { syncedAtMs })
    if (!saved) return { ok: false, error: 'update_failed' }
    return { ok: true, plan: await toView(saved) }
  } catch (error) {
    console.error('Call plan quantity change failed', { brandId, quantity, error: String(error) })
    return { ok: false, error: error instanceof StripeError && error.status === 402 ? 'payment_failed' : 'update_failed' }
  }
}

export async function openCallPlanPortal(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<{ ok: true; portalUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'portal_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const row = (await currentRow(brandId)) ?? (await brandRows(brandId))[0]
  if (!row) return { ok: false, error: 'not_found' }
  try {
    const { url } = await createBillingPortalSession(row.stripeCustomerId, billingUrl(brandId))
    if (!url) throw new Error('Portal session missing url')
    return { ok: true, portalUrl: url }
  } catch (error) {
    console.error('Call plan billing portal failed', { brandId, error: String(error) })
    return { ok: false, error: 'portal_failed' }
  }
}

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  typeof ref === 'string' ? ref : ref && typeof ref.id === 'string' ? ref.id : null

// Newer Stripe API versions move the billing period from the subscription onto its items.
const periodDate = (sec: number | null | undefined): Date | null => (typeof sec === 'number' && Number.isFinite(sec) ? new Date(sec * 1000) : null)
const periodEnd = (sub: StripeSubscription) => periodDate(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end)
const periodStart = (sub: StripeSubscription) => periodDate(sub.current_period_start ?? sub.items?.data?.[0]?.current_period_start)

export async function syncCallPlanSubscription(
  sub: StripeSubscription,
  opts: { checkoutSessionId?: string | null; syncedAtMs: number },
): Promise<SubscriptionRow | null> {
  if (sub.livemode !== expectedLivemode()) return null
  if (!(BYOM_SUBSCRIPTION_STATUSES as readonly string[]).includes(sub.status)) return null
  const stripeCustomerId = idOf(sub.customer)
  if (!stripeCustomerId) return null

  const existing = await db.select().from(agentCallSubscription).where(eq(agentCallSubscription.stripeSubscriptionId, sub.id)).get()
  if (!existing && sub.metadata?.kind !== CALL_PLAN_KIND) return null
  const brandId = existing?.brandId ?? sub.metadata?.brand_id
  const userId = existing?.userId ?? sub.metadata?.user_id
  if (!brandId || !userId) return null
  if (existing && sub.metadata?.brand_id && sub.metadata.brand_id !== existing.brandId) return null

  const expectedPriceId = callPlanPriceId()
  if (!expectedPriceId) throw new StripeError('STRIPE_CALL_PLAN_PRICE_ID is not set')
  const items = sub.items?.data ?? []
  const item = items[0]
  const price = item?.price
  if (
    items.length !== 1 ||
    price?.id !== expectedPriceId ||
    price.unit_amount !== CALL_PLAN_UNIT_CENTS ||
    price.currency?.toLowerCase() !== 'usd' ||
    price.recurring?.interval !== 'month' ||
    (price.recurring.interval_count ?? 1) !== 1
  ) {
    console.error('Call plan subscription price mismatch', { subscriptionId: sub.id, items: items.length, priceId: price?.id })
    return null
  }
  const quantity = item?.quantity
  if (typeof quantity !== 'number' || !quantitySchema.safeParse(quantity).success) {
    console.error('Call plan subscription quantity invalid', { subscriptionId: sub.id, quantity })
    return null
  }

  const values: typeof agentCallSubscription.$inferInsert = {
    stripeSubscriptionId: sub.id,
    brandId,
    userId,
    stripeCustomerId,
    stripeCheckoutSessionId: opts.checkoutSessionId ?? existing?.stripeCheckoutSessionId ?? null,
    status: sub.status as ByomSubscriptionStatus,
    quantity,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    currentPeriodStart: periodStart(sub) ?? existing?.currentPeriodStart ?? null,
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

// Every event re-reads the Subscription from Stripe, so duplicates and out-of-order deliveries converge on Stripe's
// current state.
export async function applyCallPlanStripeEvent(event: VerifiedStripeEvent): Promise<void> {
  if (!agentCallsEnabled() || event.livemode !== expectedLivemode()) return
  const object = event.data.object
  let subscriptionId: string | null = null
  let checkoutSessionId: string | null = null

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = object as unknown as CheckoutSession
    if (session.livemode !== expectedLivemode() || session.metadata?.kind !== CALL_PLAN_KIND || session.mode !== 'subscription') return
    subscriptionId = idOf(session.subscription)
    checkoutSessionId = session.id
  } else if (event.type.startsWith('customer.subscription.')) {
    const sub = object as unknown as StripeSubscription
    if (sub.metadata?.kind === CALL_PLAN_KIND || (sub.id && (await isTracked(sub.id)))) subscriptionId = sub.id
  } else if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    const invoice = object as unknown as StripeInvoice
    const id = idOf(invoice.subscription) ?? idOf(invoice.parent?.subscription_details?.subscription)
    if (id && (invoice.parent?.subscription_details?.metadata?.kind === CALL_PLAN_KIND || (await isTracked(id)))) subscriptionId = id
  }
  if (!subscriptionId) return

  const syncedAtMs = Date.now()
  const authoritative = await getSubscription(subscriptionId)
  await syncCallPlanSubscription(authoritative, { checkoutSessionId, syncedAtMs })
}
