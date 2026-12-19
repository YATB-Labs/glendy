// Stripe test-mode Checkout and webhook settlement for brand-scoped prepaid external agent call packs.
// $1 per 1,000 external agent calls ($5 minimum = 5,000 calls, whole dollars only, never expire).
// Reuses src/server/billing/stripe.ts and its hard test-mode key guard.
import { env } from 'cloudflare:workers'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { z } from 'zod'
import {
  centsToAgentCalls,
  formatCalls,
  MAX_CALL_PACK_CENTS,
  MIN_CALL_PACK_CENTS,
  type TopupStatus,
} from '#/lib/billing'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallBalance, agentCallLedger, agentCallPurchase, billingCustomer, brand } from '#/server/db/schema'
import type { AgentCallPurchaseView, AgentCallsActor } from './agent-calls'
import { agentCallsEnabled } from './flags'
import { createCheckoutSession, invoiceUrl, paymentCard, type CheckoutSession } from './stripe'
import { stripeCustomer } from './wallet'

export const AGENT_CALL_PURCHASE_KIND = 'agent_call_purchase'

export const startAgentCallPurchaseInput = z.object({
  brandId: z.string().min(1),
  amountCents: z
    .number()
    .int()
    .min(MIN_CALL_PACK_CENTS)
    .max(MAX_CALL_PACK_CENTS)
    .refine((n) => n % 100 === 0, 'Amount must be whole dollars'),
})

export const getAgentCallPurchaseInput = z.object({
  purchaseId: z.string().min(1),
})

const PURCHASE_VIEW = {
  id: agentCallPurchase.id,
  brandId: agentCallPurchase.brandId,
  amountCents: agentCallPurchase.amountCents,
  calls: agentCallPurchase.calls,
  status: agentCallPurchase.status,
  totalCents: agentCallPurchase.totalCents,
  taxCents: agentCallPurchase.taxCents,
  receiptUrl: agentCallPurchase.receiptUrl,
  createdAt: agentCallPurchase.createdAt,
  paidAt: agentCallPurchase.paidAt,
}

/** Reads one call pack purchase in any state for the buyer returning from Stripe Checkout. */
export async function getAgentCallPurchase(
  actor: AgentCallsActor,
  input: z.infer<typeof getAgentCallPurchaseInput>,
): Promise<{ ok: true; purchase: AgentCallPurchaseView } | { ok: false; error: 'not_found' }> {
  const { purchaseId } = getAgentCallPurchaseInput.parse(input)
  const row = await db
    .select(PURCHASE_VIEW)
    .from(agentCallPurchase)
    .where(and(eq(agentCallPurchase.id, purchaseId), eq(agentCallPurchase.userId, actor.userId)))
    .get()
  return row ? { ok: true, purchase: row } : { ok: false, error: 'not_found' }
}

/**
 * Starts a one-time Stripe test-mode Checkout session for prepaid external agent calls on `brandId`.
 * Persists the open purchase row first; the brand balance is credited exclusively by the signed webhook.
 */
export async function startAgentCallPurchase(
  actor: AgentCallsActor,
  input: z.infer<typeof startAgentCallPurchaseInput>,
): Promise<{ ok: true; purchaseId: string; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'checkout_failed' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, amountCents } = startAgentCallPurchaseInput.parse(input)
  const owned = await requireBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }

  const calls = centsToAgentCalls(amountCents)
  const id = crypto.randomUUID()
  await db.insert(agentCallPurchase).values({
    id,
    brandId: owned.id,
    userId: actor.userId,
    amountCents,
    calls,
    status: 'open',
  })

  try {
    const origin = env.BETTER_AUTH_URL
    const metadata = { kind: AGENT_CALL_PURCHASE_KIND, purchase_id: id, brand_id: owned.id }
    const brandQuery = encodeURIComponent(owned.id)
    const session = await createCheckoutSession(`agent-calls-${id}`, {
      mode: 'payment',
      customer: await stripeCustomer(actor.userId),
      customer_update: { address: 'auto', name: 'auto' },
      client_reference_id: id,
      metadata,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: amountCents,
            product_data: { name: `${formatCalls(calls)} external agent calls (${owned.name})` },
          },
        },
      ],
      invoice_creation: { enabled: true, invoice_data: { metadata } },
      payment_intent_data: { setup_future_usage: 'off_session', metadata },
      success_url: `${origin}/billing?brand=${brandQuery}&purchase=${id}`,
      cancel_url: `${origin}/billing?brand=${brandQuery}&canceled=${id}`,
    })
    if (session.livemode === true || !session.url) throw new Error('Invalid Checkout session response')
    await db.update(agentCallPurchase).set({ checkoutSessionId: session.id, checkoutUrl: session.url }).where(eq(agentCallPurchase.id, id))
    return { ok: true, purchaseId: id, checkoutUrl: session.url }
  } catch (error) {
    console.error('External agent calls checkout failed', { purchaseId: id, brandId: owned.id, error: String(error) })
    await db.update(agentCallPurchase).set({ status: 'expired' }).where(eq(agentCallPurchase.id, id))
    return { ok: false, error: 'checkout_failed' }
  }
}

const settlePurchase = (purchaseId: string, sessionId: string, from: TopupStatus[], set: Partial<typeof agentCallPurchase.$inferInsert>) =>
  db
    .update(agentCallPurchase)
    .set(set)
    .where(
      and(
        eq(agentCallPurchase.id, purchaseId),
        inArray(agentCallPurchase.status, from),
        or(isNull(agentCallPurchase.checkoutSessionId), eq(agentCallPurchase.checkoutSessionId, sessionId)),
      ),
    )

async function creditPurchase(session: CheckoutSession, purchaseId: string) {
  if (session.livemode === true) return
  if (session.payment_status !== 'paid') return
  if (session.currency && session.currency.toLowerCase() !== 'usd') return

  const existing = await db
    .select({
      id: agentCallPurchase.id,
      brandId: agentCallPurchase.brandId,
      userId: agentCallPurchase.userId,
      amountCents: agentCallPurchase.amountCents,
      calls: agentCallPurchase.calls,
      status: agentCallPurchase.status,
      sessionId: agentCallPurchase.checkoutSessionId,
      receiptUrl: agentCallPurchase.receiptUrl,
    })
    .from(agentCallPurchase)
    .where(eq(agentCallPurchase.id, purchaseId))
    .get()
  if (!existing) return
  if (existing.sessionId && existing.sessionId !== session.id) return
  if (session.metadata?.brand_id && session.metadata.brand_id !== existing.brandId) return

  const paidSubtotal = session.amount_subtotal ?? session.amount_total
  if (paidSubtotal !== null && paidSubtotal !== undefined && paidSubtotal !== existing.amountCents) {
    console.error('External agent calls purchase amount mismatch', { purchaseId, expectedCents: existing.amountCents, paidSubtotal })
    return
  }

  const now = new Date()
  const existingBrand = await db.select({ id: brand.id }).from(brand).where(eq(brand.id, existing.brandId)).get()
  const settleOp = settlePurchase(purchaseId, session.id, ['open', 'processing', 'failed', 'expired'], {
    status: 'paid',
    checkoutSessionId: session.id,
    paidAt: now,
    totalCents: session.amount_total,
    taxCents: session.total_details?.amount_tax ?? 0,
  })
  const ledgerOp = db
    .insert(agentCallLedger)
    .values({
      id: crypto.randomUUID(),
      brandId: existing.brandId,
      userId: existing.userId,
      kind: 'purchase',
      calls: existing.calls,
      idempotencyKey: `purchase:${purchaseId}`,
      referenceId: purchaseId,
      createdAt: now,
    })
    .onConflictDoNothing({ target: agentCallLedger.idempotencyKey })

  if (existingBrand) {
    await db.batch([
      settleOp,
      db.insert(agentCallBalance).values({ brandId: existing.brandId, calls: 0, updatedAt: now }).onConflictDoNothing(),
      ledgerOp,
    ])
  } else {
    console.warn('Paid external agent calls purchase for deleted brand; needs manual refund', { purchaseId, brandId: existing.brandId })
    await db.batch([settleOp, ledgerOp])
  }

  const settled = await db
    .select({
      userId: agentCallPurchase.userId,
      receiptUrl: agentCallPurchase.receiptUrl,
      status: agentCallPurchase.status,
      sessionId: agentCallPurchase.checkoutSessionId,
    })
    .from(agentCallPurchase)
    .where(eq(agentCallPurchase.id, purchaseId))
    .get()
  if (settled?.status !== 'paid' || (settled.sessionId && settled.sessionId !== session.id)) return

  if (!settled.receiptUrl && session.invoice) {
    await db.update(agentCallPurchase).set({ receiptUrl: await invoiceUrl(session.invoice) }).where(eq(agentCallPurchase.id, purchaseId))
  }
  const card = session.payment_intent ? await paymentCard(session.payment_intent) : null
  if (card) {
    await db
      .update(billingCustomer)
      .set({ cardBrand: card.brand, cardLast4: card.last4, cardExpMonth: card.exp_month, cardExpYear: card.exp_year })
      .where(eq(billingCustomer.userId, settled.userId))
  }
}

/**
 * Applies one verified Stripe Checkout event to a brand external agent calls purchase.
 * State-guarded and idempotent via `purchase:<id>`, so webhook redeliveries converge safely.
 */
export async function applyAgentCallCheckoutEvent(type: string, session: CheckoutSession) {
  if (!agentCallsEnabled()) return
  if (session.livemode === true) return
  if (session.metadata?.kind !== AGENT_CALL_PURCHASE_KIND) return
  const purchaseId = session.metadata.purchase_id ?? session.client_reference_id
  if (!purchaseId) return
  if (session.mode && session.mode !== 'payment') return

  switch (type) {
    case 'checkout.session.completed':
      if (session.payment_status === 'unpaid') {
        await settlePurchase(purchaseId, session.id, ['open'], { status: 'processing', checkoutSessionId: session.id })
      } else {
        await creditPurchase(session, purchaseId)
      }
      return
    case 'checkout.session.async_payment_succeeded':
      await creditPurchase(session, purchaseId)
      return
    case 'checkout.session.async_payment_failed':
      await settlePurchase(purchaseId, session.id, ['open', 'processing'], { status: 'failed' })
      return
    case 'checkout.session.expired':
      await settlePurchase(purchaseId, session.id, ['open'], { status: 'expired' })
      return
  }
}
