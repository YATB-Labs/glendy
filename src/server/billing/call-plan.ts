import { env, waitUntil } from 'cloudflare:workers'
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  ENTITLED_STATUSES,
  SUBSCRIPTION_STATUSES,
  TERMINAL_STATUSES,
  AUTO_REPLY_ADDON_CENTS,
  CALL_PLAN_UNIT_CENTS,
  CALLS_PER_PLAN_UNIT,
  MAX_SAFE_PLAN_QUANTITY,
  MAX_SELF_SERVE_UNITS,
  type SubscriptionStatus,
} from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { canManage } from '#/lib/team'
import { listBrands, memberOf, requireManager } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallFreeWeeklyAlert, agentCallLimitAlert, agentCallPeriodUsage, agentCallSubscription, billingAnalyticsEvent, brand, brandMember, user } from '#/server/db/schema'
import { sendCallLimitEmail, sendFreeWeeklyLimitEmail, sendPlanRenewedEmail } from '#/server/email'
import { captureServerException } from '#/server/posthog'
import type { AgentCallsActor } from './agent-calls'
import { captureBillingEvent, captureCheckoutCanceled, captureStripeEvent, checkoutIdOf, planProperties } from './analytics'
import { mayOpenCustomer, stripeCustomer } from './customer'
import { billingEnabled } from './flags'
import { alertCallLimit, alertCheckoutExpired, alertFreeWeeklyLimit, alertStripeEvent } from './slack-alerts'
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
// Stripe renews at period end and its webhook can lag, so entitlement outlives current_period_end by this much.
const PERIOD_GRACE_MS = 48 * 60 * 60 * 1000
const NEEDS_PAYMENT: SubscriptionStatus[] = ['past_due', 'unpaid', 'paused']

type SubscriptionRow = typeof agentCallSubscription.$inferSelect

export type CallPlanView = {
  status: SubscriptionStatus
  entitled: boolean
  cancelAtPeriodEnd: boolean
  quantity: number
  /** Whether the subscription holds the auto-reply add-on, which works while `entitled`. */
  autoReplyAddon: boolean
  limit: number
  /** Calls admitted so far in the current billing period. */
  used: number
  /** True when an entitled plan has used its whole limit, so MCP calls are refused. */
  blocked: boolean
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

const planLimit = (quantity: number) => quantity * CALLS_PER_PLAN_UNIT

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
    autoReplyAddon: row.autoReplyAddon,
    limit,
    used,
    blocked: entitled && used >= limit,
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
  if (!billingEnabled()) return { kind: 'none' }
  const rows = await db
    .select()
    .from(agentCallSubscription)
    .where(and(eq(agentCallSubscription.brandId, brandId), inArray(agentCallSubscription.status, [...ENTITLED_STATUSES])))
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

/** The brands on an entitled plan: those `userId` is in, or every one for null. */
export async function planBrandIds(userId: string | null, nowMs = Date.now()): Promise<Set<string>> {
  if (!billingEnabled()) return new Set()
  const rows = await db
    .select({
      brandId: agentCallSubscription.brandId,
      status: agentCallSubscription.status,
      currentPeriodStart: agentCallSubscription.currentPeriodStart,
      currentPeriodEnd: agentCallSubscription.currentPeriodEnd,
    })
    .from(agentCallSubscription)
    .innerJoin(brand, eq(brand.id, agentCallSubscription.brandId))
    .where(and(userId === null ? undefined : memberOf(userId), inArray(agentCallSubscription.status, [...ENTITLED_STATUSES])))
    .orderBy(desc(agentCallSubscription.updatedAt))
  const brandIds = new Set(rows.map((row) => row.brandId))
  return new Set([...brandIds].filter((id) => pickPlanRow(rows.filter((row) => row.brandId === id), nowMs)))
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

/** Emails a brand's owner and admins. False when there are none. One failure holds up nobody else; it throws when all fail. */
async function emailManagers(brandId: string, send: (to: string, brandName: string) => Promise<void>): Promise<boolean> {
  const managers = await db
    .select({ email: user.email, brandName: brand.name })
    .from(brandMember)
    .innerJoin(brand, eq(brand.id, brandMember.brandId))
    .innerJoin(user, eq(user.id, brandMember.userId))
    .where(and(eq(brandMember.brandId, brandId), ne(brandMember.role, 'member')))
  if (managers.length === 0) return false
  const sent = await Promise.allSettled(managers.map(({ email, brandName }) => send(email, brandName)))
  const failed = sent.find((result) => result.status === 'rejected')
  if (failed) console.error('Billing email failed for some of the team', { brandId, error: String(failed.reason) })
  if (sent.every((result) => result.status === 'rejected')) throw failed?.reason
  return true
}

/**
 * Tells a brand's owner and admins, once per billing period, that a renewal refilled its calls. Only a paid renewal invoice
 * counts: Stripe starts the new period, and with it the new count, before it charges the card, and the invoices of a first
 * payment or a plan change refill nothing.
 */
async function sendPlanRenewedEmails(event: VerifiedStripeEvent, saved: SubscriptionRow): Promise<void> {
  const invoice = event.data.object as unknown as StripeInvoice
  if (event.type !== 'invoice.paid' || invoice.billing_reason !== 'subscription_cycle') return
  if (!env.EMAIL || !env.EMAIL_FROM || !saved.currentPeriodStart || !isCallPlanEntitled(saved)) return
  const { brandId, quantity } = saved
  const periodStartMs = saved.currentPeriodStart.getTime()
  // An older period's invoice, paid late or delivered again: this period's own may not be paid.
  if (!invoice.created || invoice.created * 1000 < periodStartMs) return
  try {
    // Claimed before the send, so no delivery sends it twice. A failed send keeps its claim: a second email is worse than none.
    const claimed = await db.insert(billingAnalyticsEvent).values({ eventKey: `email:plan_renewed:${brandId}:${periodStartMs}` }).onConflictDoNothing().returning()
    if (claimed.length === 0) return
    await emailManagers(brandId, (to, brandName) => sendPlanRenewedEmail(to, { brandName, limit: planLimit(quantity), billingUrl: billingUrl(brandId) }))
  } catch (error) {
    console.error('Plan renewed email failed', { brandId, periodStartMs, error: String(error) })
    captureServerException(error, 'worker')
  }
}

export async function sendCallLimitAlert(input: { brandId: string; periodStartMs: number; limit: number }): Promise<void> {
  alertCallLimit(input)
  if (!billingEnabled() || !env.EMAIL || !env.EMAIL_FROM) return
  const { brandId, periodStartMs, limit } = input
  try {
    const claimed = await db
      .insert(agentCallLimitAlert)
      .values({ brandId, periodStartMs, limitCalls: limit })
      .onConflictDoNothing()
      .returning({ limit: agentCallLimitAlert.limitCalls })
    if (claimed.length === 0) return
    if (!(await emailManagers(brandId, (to, brandName) => sendCallLimitEmail(to, { brandName, limit, billingUrl: billingUrl(brandId) })))) return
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
    captureServerException(error, 'worker')
  }
}

const quantitySchema = z.number().int().min(1).max(MAX_SAFE_PLAN_QUANTITY)

export const callPlanBrandInput = z.object({ brandId: z.string().min(1) })

export async function getCallPlan(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<{ ok: true; plan: CallPlanView | null } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = callPlanBrandInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const row = await currentRow(brandId)
  return { ok: true, plan: row ? await toView(row) : null }
}

export async function refreshCallPlan(
  actor: AgentCallsActor,
  input: z.infer<typeof callPlanBrandInput>,
): Promise<{ ok: true; plan: CallPlanView | null } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'refresh_failed' }> {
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
  return getCallPlan(actor, { brandId })
}

export const startCallPlanCheckoutInput = callPlanBrandInput.extend({ quantity: z.number().int().min(1).max(MAX_SELF_SERVE_UNITS).default(1) })

export async function startCallPlanCheckout(
  actor: AgentCallsActor,
  input: z.input<typeof startCallPlanCheckoutInput>,
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'already_subscribed' | 'plan_unavailable' | 'checkout_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, quantity } = startCallPlanCheckoutInput.parse(input)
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
    const metadata = { kind: CALL_PLAN_KIND, brand_id: owned.id, user_id: actor.userId }
    const session = await createCheckoutSession(`agent-plan-${owned.id}-${checkoutId}`, {
      mode: 'subscription',
      customer: await stripeCustomer(owned.id, actor.userId),
      client_reference_id: owned.id,
      metadata: { ...metadata, checkout_id: checkoutId },
      subscription_data: { metadata, description: `${siteConfig.name} MCP calls for ${owned.name}` },
      line_items: [{ price: priceId, quantity, adjustable_quantity: { enabled: true, minimum: 1, maximum: MAX_SELF_SERVE_UNITS } }],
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

export const openCallPlanPortalInput = callPlanBrandInput.extend({ flow: z.enum(['update']).optional() })

/** A Stripe Customer Portal URL. `update` lands on the units change, which Stripe refuses with the add-on (subscription-changes.ts). */
export async function openCallPlanPortal(
  actor: AgentCallsActor,
  input: z.infer<typeof openCallPlanPortalInput>,
): Promise<{ ok: true; portalUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'payer_only' | 'portal_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, flow } = openCallPlanPortalInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const row = (await currentRow(brandId)) ?? (await brandRows(brandId))[0]
  if (!row) return { ok: false, error: 'not_found' }
  if (!(await mayOpenCustomer(actor.userId, brandId, row.stripeCustomerId))) return { ok: false, error: 'payer_only' }
  try {
    const returnUrl = billingUrl(brandId, '&portal=returned')
    const updating = flow === 'update' && isCallPlanEntitled(row) && !row.autoReplyAddon
    const { url } = await createBillingPortalSession(
      row.stripeCustomerId,
      returnUrl,
      updating
        ? {
            flow_data: {
              type: 'subscription_update',
              subscription_update: { subscription: row.stripeSubscriptionId },
              after_completion: { type: 'redirect', redirect: { return_url: returnUrl } },
            },
          }
        : {},
    )
    if (!url) throw new Error('Portal session missing url')
    captureBillingEvent(actor.userId, { event: 'billing_portal_opened', properties: { brand_id: brandId, flow: updating ? 'update' : 'home' } })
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
  const userId = existing?.userId ?? sub.metadata?.user_id
  if (!brandId || !userId) return null
  if (existing && sub.metadata?.brand_id && sub.metadata.brand_id !== existing.brandId) return null

  if (!callPlanPriceId()) throw new StripeError('STRIPE_CALL_PLAN_PRICE_ID is not set')
  const items = sub.items?.data ?? []
  const item = callPlanItem(sub)
  const addon = autoReplyAddonItem(sub)
  if (
    !item ||
    items.some((other) => other !== item && other !== addon) ||
    !isMonthlyPrice(item, CALL_PLAN_UNIT_CENTS) ||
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
  waitUntil(sendPlanRenewedEmails(event, saved))
}
