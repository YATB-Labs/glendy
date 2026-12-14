// Prepaid carousels: the balance, buying more through Stripe Checkout, and the webhook that credits a purchase. Each
// new carousel costs one, charged in the batch that saves it (chargeWrite). Retries, edits and new versions are free.
// Self-hosted builds leave BILLING_ENABLED off: nothing is charged and the Billing page doesn't exist.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { CAROUSEL_TIERS, MAX_CAROUSELS_PER_PURCHASE, carouselLines, linesTotal, type CarouselLine, type PurchaseStatus } from '#/lib/billing'
import { db } from '#/server/db/client'
import { billingCustomer, carouselCharge, carouselPurchase, user } from '#/server/db/schema'
import { createCheckoutSession, createCustomer, invoiceUrl, paymentCard, pricesByLookupKey, type CheckoutSession } from './stripe'

type Actor = { userId: string }

export const billingEnabled = () => String(env.BILLING_ENABLED) === 'true'

/** The write that charges a new carousel, for the batch that saves it, or nothing while billing is off. */
export const chargeWrite = (carouselId: string, userId: string) =>
  billingEnabled() ? [db.insert(carouselCharge).values({ carouselId, userId }).onConflictDoNothing()] : []

/**
 * Whether a failed batch was aborted by one of 0057's triggers: `no_carousels_left` when the charge found none left,
 * `carousel_id_used` when a new carousel reuses a deleted one's id.
 */
export const abortedWith = (error: unknown, code: 'no_carousels_left' | 'carousel_id_used'): boolean =>
  error instanceof Error && (error.message.includes(code) || abortedWith(error.cause, code))

async function counts(userId: string) {
  const [purchased, used] = await Promise.all([
    db
      .select({
        paid: sql<number>`coalesce(sum(case when ${carouselPurchase.status} = 'paid' then ${carouselPurchase.quantity} end), 0)`,
        clearing: sql<number>`coalesce(sum(case when ${carouselPurchase.status} = 'processing' then ${carouselPurchase.quantity} end), 0)`,
      })
      .from(carouselPurchase)
      .where(eq(carouselPurchase.userId, userId))
      .get(),
    db.select({ n: sql<number>`count(*)` }).from(carouselCharge).where(eq(carouselCharge.userId, userId)).get(),
  ])
  const bought = Number(purchased?.paid ?? 0)
  // Bank payments still clearing: not in the balance yet, but the next order is priced after them.
  return { bought, clearing: Number(purchased?.clearing ?? 0), left: Math.max(0, bought - Number(used?.n ?? 0)) }
}

/** Carousels left to make, or null while billing is off. For the sidebar's badge. */
export async function carouselsLeft(actor: Actor): Promise<number | null> {
  return billingEnabled() ? (await counts(actor.userId)).left : null
}

const PURCHASE_VIEW = {
  id: carouselPurchase.id,
  quantity: carouselPurchase.quantity,
  lines: carouselPurchase.lines,
  subtotalCents: carouselPurchase.subtotalCents,
  status: carouselPurchase.status,
  totalCents: carouselPurchase.totalCents,
  taxCents: carouselPurchase.taxCents,
  receiptUrl: carouselPurchase.receiptUrl,
  createdAt: carouselPurchase.createdAt,
  paidAt: carouselPurchase.paidAt,
}
export type PurchaseView = { id: string; quantity: number; lines: CarouselLine[]; subtotalCents: number; status: PurchaseStatus; totalCents: number | null; taxCents: number | null; receiptUrl: string | null; createdAt: Date; paidAt: Date | null }
export type SavedCard = { brand: string; last4: string; expMonth: number; expYear: number }

export type CarouselBilling = {
  ok: true
  /** Carousels bought in all, which sets the next one's price. */
  bought: number
  left: number
  card: SavedCard | null
  /** Paid, still clearing and failed purchases, newest first: the receipts list. */
  purchases: PurchaseView[]
}

/** Everything the Billing page shows: the balance, the saved card and the receipts. */
export async function getCarouselBilling(actor: Actor): Promise<CarouselBilling | { ok: false; error: 'billing_off' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const [{ bought, left }, customer, purchases] = await Promise.all([
    counts(actor.userId),
    db.select().from(billingCustomer).where(eq(billingCustomer.userId, actor.userId)).get(),
    db
      .select(PURCHASE_VIEW)
      .from(carouselPurchase)
      .where(and(eq(carouselPurchase.userId, actor.userId), inArray(carouselPurchase.status, ['paid', 'processing', 'failed'])))
      .orderBy(desc(carouselPurchase.createdAt))
      .limit(100),
  ])
  const card =
    customer?.cardBrand && customer.cardLast4 && customer.cardExpMonth && customer.cardExpYear
      ? { brand: customer.cardBrand, last4: customer.cardLast4, expMonth: customer.cardExpMonth, expYear: customer.cardExpYear }
      : null
  return { ok: true, bought, left, card, purchases }
}

export const getCarouselPurchaseInput = z.object({ purchaseId: z.string().min(1) })

/** One purchase in any state, for the page a buyer comes back to from Checkout. */
export async function getCarouselPurchase(actor: Actor, input: z.infer<typeof getCarouselPurchaseInput>) {
  const row = await db
    .select(PURCHASE_VIEW)
    .from(carouselPurchase)
    .where(and(eq(carouselPurchase.id, input.purchaseId), eq(carouselPurchase.userId, actor.userId)))
    .get()
  return row ? ({ ok: true, purchase: row } as const) : ({ ok: false, error: 'not_found' } as const)
}

export const startCarouselPurchaseInput = z.object({ quantity: z.number().int().min(1).max(MAX_CAROUSELS_PER_PURCHASE) })

async function stripeCustomer(userId: string) {
  const saved = await db.select({ id: billingCustomer.stripeCustomerId }).from(billingCustomer).where(eq(billingCustomer.userId, userId)).get()
  if (saved) return saved.id
  const person = await db.select({ email: user.email, name: user.name }).from(user).where(eq(user.id, userId)).get()
  if (!person) throw new Error(`user ${userId} vanished`)
  // Stripe's idempotency key makes two racing first purchases one customer, and the insert keeps the first row.
  const { id } = await createCustomer(userId, person.email, person.name)
  await db.insert(billingCustomer).values({ userId, stripeCustomerId: id }).onConflictDoNothing()
  return id
}

/**
 * Starts buying `quantity` carousels: saves the purchase, priced from what the user has bought so far, and returns
 * the Stripe Checkout URL to send them to. The purchase is credited by the webhook, never by the returning browser.
 */
export async function startCarouselPurchase(
  actor: Actor,
  input: z.infer<typeof startCarouselPurchaseInput>,
): Promise<{ ok: true; purchaseId: string; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'checkout_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { bought, clearing } = await counts(actor.userId)
  const lines = carouselLines(bought + clearing, input.quantity)
  const id = crypto.randomUUID()
  // Saved before Checkout exists, so a payment always finds its purchase even if this call dies after Stripe answers.
  await db.insert(carouselPurchase).values({ id, userId: actor.userId, quantity: input.quantity, lines, subtotalCents: linesTotal(lines), status: 'open' })
  try {
    const prices = await pricesByLookupKey(CAROUSEL_TIERS.map((t) => t.lookupKey))
    const priceOf = (tier: number) => {
      const price = prices.find((p) => p.lookup_key === CAROUSEL_TIERS[tier].lookupKey)
      // The page showed these amounts: never send someone to pay a different one.
      // Tax is added at Checkout, so the price must exclude it.
      if (price?.unit_amount !== CAROUSEL_TIERS[tier].cents || price.currency !== 'usd' || price.tax_behavior !== 'exclusive') {
        throw new Error(`price for tier ${tier + 1} doesn't match the ladder`)
      }
      return price.id
    }
    const origin = env.BETTER_AUTH_URL
    const session = await createCheckoutSession(id, {
      mode: 'payment',
      customer: await stripeCustomer(actor.userId),
      customer_update: { address: 'auto', name: 'auto' },
      client_reference_id: id,
      metadata: { purchase_id: id },
      line_items: lines.map((l) => ({ price: priceOf(l.tier), quantity: l.count })),
      automatic_tax: { enabled: true },
      invoice_creation: { enabled: true, invoice_data: { metadata: { purchase_id: id } } },
      payment_intent_data: { setup_future_usage: 'off_session', metadata: { purchase_id: id } },
      success_url: `${origin}/billing?purchase=${id}`,
      cancel_url: `${origin}/billing?canceled=${id}`,
    })
    if (!session.url) throw new Error('Checkout session has no url')
    await db.update(carouselPurchase).set({ checkoutSessionId: session.id, checkoutUrl: session.url }).where(eq(carouselPurchase.id, id))
    return { ok: true, purchaseId: id, checkoutUrl: session.url }
  } catch (error) {
    console.error('Carousel checkout failed', { purchaseId: id, error: String(error) })
    await db.update(carouselPurchase).set({ status: 'expired' }).where(eq(carouselPurchase.id, id))
    return { ok: false, error: 'checkout_failed' }
  }
}

/** Moves the purchase `session` is for out of one of the `from` states. Only the Checkout this purchase started counts. */
const settle = (session: CheckoutSession, from: PurchaseStatus[], set: Partial<typeof carouselPurchase.$inferInsert>) =>
  db
    .update(carouselPurchase)
    .set(set)
    .where(
      and(
        eq(carouselPurchase.id, session.client_reference_id ?? ''),
        inArray(carouselPurchase.status, from),
        or(isNull(carouselPurchase.checkoutSessionId), eq(carouselPurchase.checkoutSessionId, session.id)),
      ),
    )

/** Credits a paid Checkout, then saves its receipt link and card. Idempotent: a redelivered event finishes what's missing. */
async function credit(session: CheckoutSession, purchaseId: string) {
  await settle(session, ['open', 'processing', 'failed', 'expired'], {
    status: 'paid',
    paidAt: new Date(),
    totalCents: session.amount_total,
    taxCents: session.total_details?.amount_tax ?? 0,
  })
  const row = await db
    .select({ userId: carouselPurchase.userId, receiptUrl: carouselPurchase.receiptUrl, status: carouselPurchase.status, sessionId: carouselPurchase.checkoutSessionId })
    .from(carouselPurchase)
    .where(eq(carouselPurchase.id, purchaseId))
    .get()
  if (row?.status !== 'paid' || (row.sessionId && row.sessionId !== session.id)) return
  if (!row.receiptUrl && session.invoice) {
    await db.update(carouselPurchase).set({ receiptUrl: await invoiceUrl(session.invoice) }).where(eq(carouselPurchase.id, purchaseId))
  }
  const card = session.payment_intent ? await paymentCard(session.payment_intent) : null
  if (card) {
    await db
      .update(billingCustomer)
      .set({ cardBrand: card.brand, cardLast4: card.last4, cardExpMonth: card.exp_month, cardExpYear: card.exp_year })
      .where(eq(billingCustomer.userId, row.userId))
  }
}

/**
 * Applies one verified Checkout event to its purchase. Every transition is guarded by the state it leaves, so
 * redelivered and out-of-order events converge. Throws when Stripe can't be read, so Stripe delivers it again.
 */
export async function applyCheckoutEvent(type: string, session: CheckoutSession) {
  const purchaseId = session.client_reference_id
  if (!purchaseId) return
  switch (type) {
    case 'checkout.session.completed':
      if (session.payment_status === 'unpaid') await settle(session, ['open'], { status: 'processing' })
      else await credit(session, purchaseId)
      return
    case 'checkout.session.async_payment_succeeded':
      return credit(session, purchaseId)
    case 'checkout.session.async_payment_failed':
      await settle(session, ['open', 'processing'], { status: 'failed' })
      return
    case 'checkout.session.expired':
      await settle(session, ['open'], { status: 'expired' })
      return
  }
}
