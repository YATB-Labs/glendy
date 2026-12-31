import { env, waitUntil } from 'cloudflare:workers'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  ENTITLED_STATUSES,
  SUBSCRIPTION_STATUSES,
  TERMINAL_STATUSES,
  AUTO_REPLY_ADDON_CENTS,
  MAX_SAFE_PLAN_QUANTITY,
  SEAT_PRICE_CENTS,
  type SubscriptionStatus,
} from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { canManage } from '#/lib/team'
import { listBrands, memberOf, requireManager } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallFreeWeeklyAlert, agentCallPeriodUsage, agentCallSubscription, brand, brandMember, user } from '#/server/db/schema'
import { sendFreeWeeklyLimitEmail } from '#/server/email'
import { captureServerException } from '#/server/posthog'
import type { AgentCallsActor } from './agent-calls'
import { captureBillingEvent, captureCheckoutCanceled, captureStripeEvent, checkoutIdOf, planProperties } from './analytics'
import { mayOpenCustomer, stripeCustomer } from './customer'
import { billingEnabled } from './flags'
import { memberCount, syncSeats } from './seats'
import { alertCheckoutExpired, alertFreeWeeklyLimit, alertStripeEvent } from './slack-alerts'
import {
  autoReplyAddonItem,
  autoReplyAddonPriceId,
  callPlanItem,
  createBillingPortalSession,
  callPlanPriceId,
  createCheckoutSession,
  expectedLivemode,
  getSubscription,
  StripeError,
  type CheckoutSession,
  type StripeInvoice,
  type StripeSubscription,
  type StripeSubscriptionItem,
  type VerifiedStripeEvent,
} from './stripe'

export const CALL_PLAN_KIND = 'agent_call_plan'
/** The Stripe metadata of a subscription whose quantity follows the brand's member count (seats.ts). */
export const PER_MEMBER = { seats: 'members' } as const
// Stripe renews at period end and its webhook can lag, so entitlement outlives current_period_end by this much.
const PERIOD_GRACE_MS = 48 * 60 * 60 * 1000
const NEEDS_PAYMENT: SubscriptionStatus[] = ['past_due', 'unpaid', 'paused']

type SubscriptionRow = typeof agentCallSubscription.$inferSelect

export type CallPlanView = {
  status: SubscriptionStatus
  entitled: boolean
  cancelAtPeriodEnd: boolean
  /** The people the brand pays for: the quantity of its Stripe subscription. */
  seats: number
  /** Whether `seats` follows the member count. False for a plan sold per 100,000 calls, until scripts/backfill-seats.ts has moved it. */
  billedPerMember: boolean
  /** Whether the subscription holds the auto-reply add-on, which works while `entitled`. */
  autoReplyAddon: boolean
  /** Successful MCP calls so far in the current billing period. There is no limit. */
  callsThisPeriod: number
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
}

export function isCallPlanEntitled(row: Pick<SubscriptionRow, 'status' | 'currentPeriodEnd'>, nowMs = Date.now()): boolean {
  if (!(ENTITLED_STATUSES as readonly string[]).includes(row.status)) return false
  return !row.currentPeriodEnd || row.currentPeriodEnd.getTime() + PERIOD_GRACE_MS > nowMs
}

export async function isAutoReplyAddonEntitled(brandId: string, nowMs = Date.now()): Promise<boolean> {
  if (!autoReplyAddonPriceId()) return false
  const rows = await db
    .select({ status: agentCallSubscription.status, currentPeriodEnd: agentCallSubscription.currentPeriodEnd })
    .from(agentCallSubscription)
    .where(and(eq(agentCallSubscription.brandId, brandId), eq(agentCallSubscription.autoReplyAddon, true)))
  return rows.some((row) => isCallPlanEntitled(row, nowMs))
}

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
  return {
    status: row.status,
    entitled: isCallPlanEntitled(row, nowMs),
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    seats: row.quantity,
    billedPerMember: row.billedPerMember,
    autoReplyAddon: row.autoReplyAddon,
    callsThisPeriod: await periodUsage(row.brandId, row.currentPeriodStart),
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

export async function currentRow(brandId: string, nowMs = Date.now()) {
  const rows = await brandRows(brandId)
  return rows.find((r) => isCallPlanEntitled(r, nowMs)) ?? rows.find((r) => NEEDS_PAYMENT.includes(r.status)) ?? null
}

/** The plan that gives everyone in a brand unlimited MCP calls. Null sends its calls to each person's free allowance. */
export async function entitledPlan(brandId: string, nowMs = Date.now()): Promise<SubscriptionRow | null> {
  if (!billingEnabled()) return null
  const row = await currentRow(brandId, nowMs)
  return row && isCallPlanEntitled(row, nowMs) ? row : null
}

/** The brands on an entitled plan: those `userId` is in, or every one for null. */
export async function planBrandIds(userId: string | null, nowMs = Date.now()): Promise<Set<string>> {
  if (!billingEnabled()) return new Set()
  const rows = await db
    .select({
      brandId: agentCallSubscription.brandId,
      status: agentCallSubscription.status,
      currentPeriodEnd: agentCallSubscription.currentPeriodEnd,
    })
    .from(agentCallSubscription)
    .innerJoin(brand, eq(brand.id, agentCallSubscription.brandId))
    .where(and(userId === null ? undefined : memberOf(userId), inArray(agentCallSubscription.status, [...ENTITLED_STATUSES])))
  return new Set(rows.filter((row) => isCallPlanEntitled(row, nowMs)).map((row) => row.brandId))
}

export const billingUrl = (brandId: string, extra = '') => new URL(`/billing?brand=${encodeURIComponent(brandId)}${extra}`, env.BETTER_AUTH_URL).toString()
export const upgradeUrl = (brandId: string) => new URL(`/billing/upgrade?brand=${encodeURIComponent(brandId)}`, env.BETTER_AUTH_URL).toString()

export async function sendFreeWeeklyLimitAlert(input: {
  userId: string
  brandId: string
  weekStartMs: number
  limit: number
  resetsAt: string
}): Promise<void> {
  alertFreeWeeklyLimit(input)
  if (!billingEnabled() || !env.EMAIL || !env.EMAIL_FROM) return
  const { userId, brandId, weekStartMs, limit, resetsAt } = input
  try {
    const claimed = await db
      .insert(agentCallFreeWeeklyAlert)
      .values({ userId, weekStartMs })
      .onConflictDoNothing()
      .returning({ weekStartMs: agentCallFreeWeeklyAlert.weekStartMs })
    if (claimed.length === 0) return
    const recipient = await db
      .select({ email: user.email, brandName: brand.name, role: brandMember.role })
      .from(brandMember)
      .innerJoin(brand, eq(brand.id, brandMember.brandId))
      .innerJoin(user, eq(user.id, brandMember.userId))
      .where(and(eq(brandMember.brandId, brandId), eq(brandMember.userId, userId)))
      .get()
    if (!recipient) return
    await sendFreeWeeklyLimitEmail(recipient.email, {
      brandName: recipient.brandName,
      limit,
      resetsAt,
      canUpgrade: canManage(recipient.role),
      upgradeUrl: upgradeUrl(brandId),
      billingUrl: billingUrl(brandId),
    })
    await db
      .update(agentCallFreeWeeklyAlert)
      .set({ sentAt: new Date() })
      .where(and(eq(agentCallFreeWeeklyAlert.userId, userId), eq(agentCallFreeWeeklyAlert.weekStartMs, weekStartMs)))
  } catch (error) {
    console.error('Free weekly limit alert failed', { userId, brandId, weekStartMs, limit, error: String(error) })
    captureServerException(error, 'worker')
  }
}

const quantitySchema = z.number().int().min(1).max(MAX_SAFE_PLAN_QUANTITY)

export const callPlanBrandInput = z.object({ brandId: z.string().min(1) })

/** `members` is how many people the plan is or would be for. */
type CallPlanResult = { ok: true; plan: CallPlanView | null; members: number }

export async function getCallPlan(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<CallPlanResult | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const [row, members] = await Promise.all([currentRow(brandId), memberCount(brandId)])
  return { ok: true, plan: row ? await toView(row) : null, members }
}

export async function refreshCallPlan(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<CallPlanResult | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'refresh_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  try {
    const live = (await brandRows(brandId)).filter((r) => !(TERMINAL_STATUSES as readonly string[]).includes(r.status))
    await Promise.all(
      live.map(async (row) => {
        const syncedAtMs = Date.now()
        const saved = await syncCallPlanSubscription(await getSubscription(row.stripeSubscriptionId), { syncedAtMs })
        if (!saved) throw new Error(`subscription ${row.stripeSubscriptionId} doesn't match the plan`)
      }),
    )
  } catch (error) {
    console.error('Call plan refresh failed', { brandId, error: String(error) })
    captureServerException(error, 'server_function')
    return { ok: false, error: 'refresh_failed' }
  }
  await syncSeats(brandId)
  return getCallPlan(actor, { brandId })
}

/** Opens Stripe Checkout for a seat for everyone in the brand. */
export async function startCallPlanCheckout(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'already_subscribed' | 'plan_unavailable' | 'checkout_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const owned = access.brand
  if (await currentRow(owned.id)) return { ok: false, error: 'already_subscribed' }
  const priceId = callPlanPriceId()
  if (!priceId) {
    console.error('Call plan checkout: STRIPE_CALL_PLAN_PRICE_ID is not set or malformed', { brandId })
    return { ok: false, error: 'plan_unavailable' }
  }

  try {
    const checkoutId = crypto.randomUUID()
    const quantity = await memberCount(owned.id)
    const metadata = { kind: CALL_PLAN_KIND, brand_id: owned.id, user_id: actor.userId, ...PER_MEMBER }
    const session = await createCheckoutSession(`agent-plan-${owned.id}-${checkoutId}`, {
      mode: 'subscription',
      customer: await stripeCustomer(owned.id, actor.userId),
      client_reference_id: owned.id,
      metadata: { ...metadata, checkout_id: checkoutId },
      subscription_data: { metadata, description: `Unlimited ${siteConfig.name} MCP calls for everyone in ${owned.name}` },
      line_items: [{ price: priceId, quantity }],
      allow_promotion_codes: true,
      // Stripe asks for a card by default, even when a 100%-off code leaves nothing due.
      payment_method_collection: 'if_required',
      success_url: billingUrl(owned.id, '&plan=success'),
      cancel_url: billingUrl(owned.id, `&plan=canceled&checkout=${checkoutId}`),
    })
    if (session.livemode !== expectedLivemode() || !session.url) throw new Error('Invalid Checkout session response')
    captureBillingEvent(actor.userId, { event: 'checkout_started', properties: { ...planProperties(owned.id, quantity), checkout_id: checkoutId } })
    return { ok: true, checkoutUrl: session.url }
  } catch (error) {
    console.error('Call plan checkout failed', { brandId: owned.id, error: String(error) })
    captureServerException(error, 'server_function')
    return { ok: false, error: 'checkout_failed' }
  }
}

export const resolveUpgradeDestinationInput = z.object({ brandId: z.string().min(1).optional() })

export type UpgradeDestination =
  | { kind: 'billing_off' }
  | { kind: 'checkout'; url: string; brandId: string }
  | { kind: 'billing_page'; brandId?: string; reason: 'no_brand' | 'pick_brand' | 'not_found' | 'forbidden' | 'already_subscribed' | 'unavailable' }

/**
 * Resolves a stable `/billing/upgrade` link for a signed-in user: starts a fresh Stripe Checkout Session when a single
 * owned, unsubscribed brand is known, or falls back to `/billing` otherwise.
 */
export async function resolveUpgradeDestination(
  actor: AgentCallsActor,
  raw: z.input<typeof resolveUpgradeDestinationInput> = {},
): Promise<UpgradeDestination> {
  if (!billingEnabled()) return { kind: 'billing_off' }
  const { brandId } = resolveUpgradeDestinationInput.parse(raw)
  let targetBrandId = brandId
  if (!targetBrandId) {
    const { brands } = await listBrands(actor)
    if (brands.length === 0) return { kind: 'billing_page', reason: 'no_brand' }
    if (brands.length > 1) return { kind: 'billing_page', reason: 'pick_brand' }
    targetBrandId = brands[0].id
  }
  const checkout = await startCallPlanCheckout(actor, { brandId: targetBrandId })
  if (checkout.ok) return { kind: 'checkout', url: checkout.checkoutUrl, brandId: targetBrandId }
  switch (checkout.error) {
    case 'billing_off':
      return { kind: 'billing_off' }
    case 'not_found':
      return { kind: 'billing_page', reason: 'not_found' }
    case 'forbidden':
      return { kind: 'billing_page', brandId: targetBrandId, reason: 'forbidden' }
    case 'already_subscribed':
      return { kind: 'billing_page', brandId: targetBrandId, reason: 'already_subscribed' }
    case 'plan_unavailable':
    case 'checkout_failed':
      return { kind: 'billing_page', brandId: targetBrandId, reason: 'unavailable' }
    default: {
      const _exhaustive: never = checkout.error
      return _exhaustive
    }
  }
}

export const recordCheckoutCanceledInput = callPlanBrandInput.extend({ checkoutId: z.uuid() })

/** Counts a Checkout the user left through its cancel link. The session itself stays open until Stripe expires it. */
export async function recordCheckoutCanceled(
  actor: AgentCallsActor,
  input: z.infer<typeof recordCheckoutCanceledInput>,
): Promise<{ ok: true } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, checkoutId } = recordCheckoutCanceledInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  captureCheckoutCanceled(actor.userId, brandId, checkoutId, 'returned')
  return { ok: true }
}

/** A Stripe Customer Portal URL, for the card, the invoices and canceling. A quantity changed there goes back to the member count (seats.ts). */
export async function openCallPlanPortal(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<{ ok: true; portalUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'payer_only' | 'portal_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const row = (await currentRow(brandId)) ?? (await brandRows(brandId))[0]
  if (!row) return { ok: false, error: 'not_found' }
  if (!(await mayOpenCustomer(actor.userId, brandId, row.stripeCustomerId))) return { ok: false, error: 'payer_only' }
  try {
    const { url } = await createBillingPortalSession(row.stripeCustomerId, billingUrl(brandId, '&portal=returned'))
    if (!url) throw new Error('Portal session missing url')
    captureBillingEvent(actor.userId, { event: 'billing_portal_opened', properties: { brand_id: brandId } })
    return { ok: true, portalUrl: url }
  } catch (error) {
    console.error('Call plan billing portal failed', { brandId, error: String(error) })
    captureServerException(error, 'server_function')
    return { ok: false, error: 'portal_failed' }
  }
}

const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  typeof ref === 'string' ? ref : ref && typeof ref.id === 'string' ? ref.id : null

// Newer Stripe API versions move the billing period from the subscription onto its items.
const periodDate = (sec: number | null | undefined): Date | null => (typeof sec === 'number' && Number.isFinite(sec) ? new Date(sec * 1000) : null)
const periodEnd = (sub: StripeSubscription) => periodDate(sub.current_period_end ?? callPlanItem(sub)?.current_period_end)
const periodStart = (sub: StripeSubscription) => periodDate(sub.current_period_start ?? callPlanItem(sub)?.current_period_start)

const isMonthlyPrice = ({ price }: StripeSubscriptionItem, cents: number) =>
  price?.unit_amount === cents && price.currency?.toLowerCase() === 'usd' && price.recurring?.interval === 'month' && (price.recurring.interval_count ?? 1) === 1

/** Who bought the plan, or the brand's earliest owner when Stripe names nobody who still has an account. */
async function purchaser(brandId: string, userId: string | undefined): Promise<string | undefined> {
  const buyer = userId && (await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).get())
  if (buyer) return buyer.id
  const owner = await db
    .select({ id: brandMember.userId })
    .from(brandMember)
    .where(and(eq(brandMember.brandId, brandId), eq(brandMember.role, 'owner')))
    .orderBy(asc(brandMember.createdAt), asc(brandMember.userId))
    .get()
  return owner?.id
}

export async function syncCallPlanSubscription(
  sub: StripeSubscription,
  opts: { checkoutSessionId?: string | null; syncedAtMs: number },
): Promise<SubscriptionRow | null> {
  if (sub.livemode !== expectedLivemode()) return null
  if (!(SUBSCRIPTION_STATUSES as readonly string[]).includes(sub.status)) return null
  const stripeCustomerId = idOf(sub.customer)
  if (!stripeCustomerId) return null

  const existing = await db.select().from(agentCallSubscription).where(eq(agentCallSubscription.stripeSubscriptionId, sub.id)).get()
  if (!existing && sub.metadata?.kind !== CALL_PLAN_KIND) return null
  const brandId = existing?.brandId ?? sub.metadata?.brand_id
  if (!brandId) return null
  const userId = existing?.userId ?? (await purchaser(brandId, sub.metadata?.user_id))
  if (!userId) return null
  if (existing && sub.metadata?.brand_id && sub.metadata.brand_id !== existing.brandId) return null

  if (!callPlanPriceId()) throw new StripeError('STRIPE_CALL_PLAN_PRICE_ID is not set')
  const items = sub.items?.data ?? []
  const item = callPlanItem(sub)
  const addon = autoReplyAddonItem(sub)
  if (
    !item ||
    items.some((other) => other !== item && other !== addon) ||
    !isMonthlyPrice(item, SEAT_PRICE_CENTS) ||
    (addon && (addon.quantity !== 1 || !isMonthlyPrice(addon, AUTO_REPLY_ADDON_CENTS)))
  ) {
    console.error('Call plan subscription price mismatch', { subscriptionId: sub.id, priceIds: items.map((i) => i.price?.id) })
    return null
  }
  const quantity = item.quantity
  if (typeof quantity !== 'number' || !quantitySchema.safeParse(quantity).success) {
    console.error('Call plan subscription quantity invalid', { subscriptionId: sub.id, quantity })
    return null
  }

  const currentPeriodEnd = periodEnd(sub) ?? existing?.currentPeriodEnd ?? null
  // A cancel in the Customer Portal sets `cancel_at` to the period end and leaves `cancel_at_period_end` false.
  const cancelAtPeriodEnd =
    Boolean(sub.cancel_at_period_end) || Boolean(sub.cancel_at && currentPeriodEnd && sub.cancel_at * 1000 <= currentPeriodEnd.getTime())

  const values: typeof agentCallSubscription.$inferInsert = {
    stripeSubscriptionId: sub.id,
    brandId,
    userId,
    stripeCustomerId,
    stripeCheckoutSessionId: opts.checkoutSessionId ?? existing?.stripeCheckoutSessionId ?? null,
    status: sub.status as SubscriptionStatus,
    quantity,
    autoReplyAddon: Boolean(addon),
    billedPerMember: sub.metadata?.seats === PER_MEMBER.seats,
    cancelAtPeriodEnd,
    currentPeriodStart: periodStart(sub) ?? existing?.currentPeriodStart ?? null,
    currentPeriodEnd,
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
  if (!billingEnabled() || event.livemode !== expectedLivemode()) return
  const object = event.data.object
  let subscriptionId: string | null = null
  let checkoutSessionId: string | null = null

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = object as unknown as CheckoutSession
    if (session.livemode !== expectedLivemode() || session.metadata?.kind !== CALL_PLAN_KIND || session.mode !== 'subscription') return
    subscriptionId = idOf(session.subscription)
    checkoutSessionId = session.id
  } else if (event.type === 'checkout.session.expired') {
    const session = object as unknown as CheckoutSession
    const { kind, brand_id: brandId, user_id: userId } = session.metadata ?? {}
    if (session.livemode !== expectedLivemode() || kind !== CALL_PLAN_KIND || !brandId || !userId) return
    captureCheckoutCanceled(userId, brandId, checkoutIdOf(session), 'expired', event.created ? new Date(event.created * 1000) : undefined)
    alertCheckoutExpired(event, brandId)
    return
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
  const saved = await syncCallPlanSubscription(authoritative, { checkoutSessionId, syncedAtMs })
  if (!saved) return
  captureStripeEvent(event, saved)
  alertStripeEvent(event, saved)
  // Someone may have joined while Checkout was open, or changed the quantity in the portal.
  waitUntil(syncSeats(saved.brandId))
}
