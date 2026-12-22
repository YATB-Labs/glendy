// Prepaid wallet ledger in D1 (source of truth) and Stripe test-mode Checkout top-ups.
// The ledger is append-only (enforced by SQLite triggers in 0059), idempotent by idempotency_key,
// and stores integer microdollars ($1 = 1_000_000) so sub-cent AI charges accumulate without drift.
// Self-hosted builds leave BILLING_ENABLED off: no balance is required and /billing returns 404.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  centsToMicros,
  MAX_TOPUP_CENTS,
  MICROS_PER_CENT,
  MIN_TOPUP_CENTS,
  WELCOME_CREDIT_MICROS,
  type TopupStatus,
  type WalletEntryMetadata,
  type WalletEntryType,
} from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import { db } from '#/server/db/client'
import { billingCustomer, user, walletLedger, walletTopup } from '#/server/db/schema'
import { aiWalletEnabled, billingEnabled } from './flags'
import { createCheckoutSession, createCustomer, expectedLivemode, invoiceUrl, paymentCard, type CheckoutSession } from './stripe'

export { billingEnabled }

export type BillingActor = { userId: string }

export type LedgerEntryInput = {
  userId: string
  entryType: WalletEntryType
  amountMicros: number
  idempotencyKey: string
  referenceId?: string | null
  carouselId?: string | null
  metadata?: WalletEntryMetadata
  createdAt?: Date
}

/** Append-only idempotent insert builder for wallet_ledger, composable inside `db.batch([...])`. */
export function ledgerWrite(entry: LedgerEntryInput) {
  return db
    .insert(walletLedger)
    .values({
      id: crypto.randomUUID(),
      userId: entry.userId,
      entryType: entry.entryType,
      amountMicros: entry.amountMicros,
      idempotencyKey: entry.idempotencyKey,
      referenceId: entry.referenceId ?? null,
      carouselId: entry.carouselId ?? null,
      metadata: entry.metadata ?? {},
      ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
    })
    .onConflictDoNothing({ target: walletLedger.idempotencyKey })
}

/** Exact prepaid balance in microdollars derived solely from wallet_ledger. */
export async function walletBalanceMicros(userId: string): Promise<number> {
  const row = await db
    .select({ total: sql<number>`coalesce(sum(${walletLedger.amountMicros}), 0)` })
    .from(walletLedger)
    .where(eq(walletLedger.userId, userId))
    .get()
  return Number(row?.total ?? 0)
}

export const welcomeCreditKey = (userId: string) => `free_grant:welcome:${userId}`

/** Grants the one-time $1.00 hosted welcome credit once per user. No-op while the AI wallet flag is off. */
export async function ensureWelcomeCredit(userId: string): Promise<{ granted: boolean }> {
  if (!aiWalletEnabled()) return { granted: false }
  const key = welcomeCreditKey(userId)
  const existing = await db.select({ id: walletLedger.id }).from(walletLedger).where(eq(walletLedger.idempotencyKey, key)).get()
  if (existing) return { granted: false }
  const inserted = await ledgerWrite({
    userId,
    entryType: 'free_grant',
    amountMicros: WELCOME_CREDIT_MICROS,
    idempotencyKey: key,
    metadata: { kind: 'free_grant', reason: 'welcome' },
  }).returning({ id: walletLedger.id })
  return { granted: inserted.length > 0 }
}

/** Single-query fast path on steady-state reads: grants welcome credit lazily on first hosted access, then avoids writes. */
async function readBalanceEnsuringWelcome(userId: string): Promise<number> {
  const key = welcomeCreditKey(userId)
  const row = await db
    .select({
      total: sql<number>`coalesce(sum(${walletLedger.amountMicros}), 0)`,
      hasWelcome: sql<number>`coalesce(max(case when ${walletLedger.idempotencyKey} = ${key} then 1 else 0 end), 0)`,
    })
    .from(walletLedger)
    .where(eq(walletLedger.userId, userId))
    .get()
  if (Number(row?.hasWelcome ?? 0) === 1) return Number(row?.total ?? 0)
  await ensureWelcomeCredit(userId)
  return walletBalanceMicros(userId)
}

/** Balance in microdollars for the sidebar badge, or null while the AI wallet flag is off. */
export async function walletBalanceForNav(actor: BillingActor): Promise<number | null> {
  return aiWalletEnabled() ? readBalanceEnsuringWelcome(actor.userId) : null
}

/** Pre-flight gate for hosted AI operations: always true while the AI wallet flag is off, else requires positive balance. */
export async function hasWalletFunds(actor: BillingActor): Promise<boolean> {
  if (!aiWalletEnabled()) return true
  return (await readBalanceEnsuringWelcome(actor.userId)) > 0
}

/** Appends an idempotent positive credit to wallet_ledger (used by top-ups and PR 3 free-tier grant). */
export async function creditWallet(input: {
  userId: string
  entryType: 'topup' | 'free_grant' | 'adjustment'
  amountMicros: number
  idempotencyKey: string
  referenceId?: string | null
  metadata?: WalletEntryMetadata
}): Promise<{ ok: true; applied: boolean; balanceMicros: number }> {
  if (!Number.isInteger(input.amountMicros) || input.amountMicros <= 0) {
    throw new Error('creditWallet requires a positive integer amountMicros')
  }
  const inserted = await ledgerWrite(input).returning({ id: walletLedger.id })
  const balanceMicros = await walletBalanceMicros(input.userId)
  return { ok: true, applied: inserted.length > 0, balanceMicros }
}

/** Appends an idempotent negative debit to wallet_ledger (used by PR 5 AI cost deduction). */
export async function debitWallet(input: {
  userId: string
  entryType: 'ai_charge' | 'adjustment'
  amountMicros: number
  idempotencyKey: string
  carouselId?: string | null
  referenceId?: string | null
  metadata?: WalletEntryMetadata
}): Promise<{ ok: true; applied: boolean; balanceMicros: number }> {
  if (!Number.isInteger(input.amountMicros) || input.amountMicros <= 0) {
    throw new Error('debitWallet requires a positive integer amountMicros')
  }
  const inserted = await ledgerWrite({ ...input, amountMicros: -input.amountMicros }).returning({ id: walletLedger.id })
  const balanceMicros = await walletBalanceMicros(input.userId)
  return { ok: true, applied: inserted.length > 0, balanceMicros }
}

export async function stripeCustomer(userId: string): Promise<string> {
  const saved = await db.select({ id: billingCustomer.stripeCustomerId }).from(billingCustomer).where(eq(billingCustomer.userId, userId)).get()
  if (saved) return saved.id
  const person = await db.select({ email: user.email, name: user.name }).from(user).where(eq(user.id, userId)).get()
  if (!person) throw new Error(`user ${userId} vanished`)
  const { id } = await createCustomer(userId, person.email, person.name)
  await db.insert(billingCustomer).values({ userId, stripeCustomerId: id }).onConflictDoNothing()
  return id
}

export type SavedCard = { brand: string; last4: string; expMonth: number; expYear: number }

export type TopupView = {
  id: string
  amountMicros: number
  amountCents: number
  status: TopupStatus
  totalCents: number | null
  taxCents: number | null
  receiptUrl: string | null
  createdAt: Date
  paidAt: Date | null
}

export type WalletLedgerEntryView = {
  id: string
  entryType: WalletEntryType
  amountMicros: number
  referenceId: string | null
  carouselId: string | null
  metadata: WalletEntryMetadata
  receiptUrl: string | null
  createdAt: Date
}

export type WalletOverview = {
  ok: true
  balanceMicros: number
  card: SavedCard | null
  entries: WalletLedgerEntryView[]
  pendingTopups: TopupView[]
}

const TOPUP_VIEW = {
  id: walletTopup.id,
  amountMicros: walletTopup.amountMicros,
  status: walletTopup.status,
  totalCents: walletTopup.totalCents,
  taxCents: walletTopup.taxCents,
  receiptUrl: walletTopup.receiptUrl,
  createdAt: walletTopup.createdAt,
  paidAt: walletTopup.paidAt,
}

const toTopupView = (row: {
  id: string
  amountMicros: number
  status: TopupStatus
  totalCents: number | null
  taxCents: number | null
  receiptUrl: string | null
  createdAt: Date
  paidAt: Date | null
}): TopupView => ({
  ...row,
  amountCents: Math.round(row.amountMicros / MICROS_PER_CENT),
})

/** Full Billing page data: wallet balance, saved card, append-only activity (with top-up receipts), and pending/failed topups. */
export async function getWalletOverview(actor: BillingActor): Promise<WalletOverview | { ok: false; error: 'billing_off' }> {
  if (!aiWalletEnabled()) return { ok: false, error: 'billing_off' }
  // Ensure the welcome credit exists before listing ledger rows so a user's first visit immediately sees it.
  const balanceMicros = await readBalanceEnsuringWelcome(actor.userId)
  const [customer, ledgerRows, topups] = await Promise.all([
    db.select().from(billingCustomer).where(eq(billingCustomer.userId, actor.userId)).get(),
    db
      .select({
        id: walletLedger.id,
        entryType: walletLedger.entryType,
        amountMicros: walletLedger.amountMicros,
        referenceId: walletLedger.referenceId,
        carouselId: walletLedger.carouselId,
        metadata: walletLedger.metadata,
        createdAt: walletLedger.createdAt,
      })
      .from(walletLedger)
      .where(eq(walletLedger.userId, actor.userId))
      .orderBy(desc(walletLedger.createdAt), desc(walletLedger.id))
      .limit(100),
    db
      .select(TOPUP_VIEW)
      .from(walletTopup)
      .where(and(eq(walletTopup.userId, actor.userId), inArray(walletTopup.status, ['paid', 'processing', 'failed'])))
      .orderBy(desc(walletTopup.createdAt))
      .limit(100),
  ])

  const receiptByTopupId = new Map(topups.filter((t) => t.receiptUrl).map((t) => [t.id, t.receiptUrl]))
  const entries: WalletLedgerEntryView[] = ledgerRows.map((row) => ({
    ...row,
    receiptUrl: row.entryType === 'topup' && row.referenceId ? (receiptByTopupId.get(row.referenceId) ?? null) : null,
  }))
  const pendingTopups = topups.filter((t) => t.status === 'processing' || t.status === 'failed').map(toTopupView)
  const card =
    customer?.cardBrand && customer.cardLast4 && customer.cardExpMonth && customer.cardExpYear
      ? { brand: customer.cardBrand, last4: customer.cardLast4, expMonth: customer.cardExpMonth, expYear: customer.cardExpYear }
      : null

  return { ok: true, balanceMicros, card, entries, pendingTopups }
}

export const getWalletTopupInput = z.object({ topupId: z.string().min(1) })

/** One top-up in any state, for the page a buyer returns to from Stripe Checkout. */
export async function getWalletTopup(
  actor: BillingActor,
  input: z.infer<typeof getWalletTopupInput>,
): Promise<{ ok: true; topup: TopupView } | { ok: false; error: 'not_found' }> {
  const row = await db
    .select(TOPUP_VIEW)
    .from(walletTopup)
    .where(and(eq(walletTopup.id, input.topupId), eq(walletTopup.userId, actor.userId)))
    .get()
  return row ? { ok: true, topup: toTopupView(row) } : { ok: false, error: 'not_found' }
}

export const startWalletTopupInput = z.object({
  amountCents: z
    .number()
    .int()
    .min(MIN_TOPUP_CENTS)
    .max(MAX_TOPUP_CENTS)
    .refine((n) => n % 100 === 0, 'Top-up amount must be whole dollars'),
})

/**
 * Starts a prepaid wallet top-up through Stripe Checkout (test mode only).
 * Persists the open top-up row before calling Stripe; the wallet is credited exclusively by the signed webhook.
 */
export async function startWalletTopup(
  actor: BillingActor,
  input: z.infer<typeof startWalletTopupInput>,
): Promise<{ ok: true; topupId: string; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'checkout_failed' }> {
  if (!aiWalletEnabled()) return { ok: false, error: 'billing_off' }
  const { amountCents } = startWalletTopupInput.parse(input)
  const amountMicros = centsToMicros(amountCents)
  const id = crypto.randomUUID()
  await db.insert(walletTopup).values({ id, userId: actor.userId, amountMicros, status: 'open' })

  try {
    const origin = env.BETTER_AUTH_URL
    const session = await createCheckoutSession(`topup-${id}`, {
      mode: 'payment',
      customer: await stripeCustomer(actor.userId),
      customer_update: { address: 'auto', name: 'auto' },
      client_reference_id: id,
      metadata: { kind: 'wallet_topup', topup_id: id },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: amountCents,
            product_data: { name: `${siteConfig.name} wallet credit` },
          },
        },
      ],
      invoice_creation: { enabled: true, invoice_data: { metadata: { kind: 'wallet_topup', topup_id: id } } },
      payment_intent_data: { setup_future_usage: 'off_session', metadata: { kind: 'wallet_topup', topup_id: id } },
      allow_promotion_codes: true,
      success_url: `${origin}/billing?topup=${id}`,
      cancel_url: `${origin}/billing?canceled=${id}`,
    })
    if (session.livemode !== expectedLivemode() || !session.url) throw new Error('Invalid Checkout session response')
    await db.update(walletTopup).set({ checkoutSessionId: session.id, checkoutUrl: session.url }).where(eq(walletTopup.id, id))
    return { ok: true, topupId: id, checkoutUrl: session.url }
  } catch (error) {
    console.error('Wallet top-up checkout failed', { topupId: id, error: String(error) })
    await db.update(walletTopup).set({ status: 'expired' }).where(eq(walletTopup.id, id))
    return { ok: false, error: 'checkout_failed' }
  }
}

const settleTopup = (session: CheckoutSession, from: TopupStatus[], set: Partial<typeof walletTopup.$inferInsert>) =>
  db
    .update(walletTopup)
    .set(set)
    .where(
      and(
        eq(walletTopup.id, session.client_reference_id ?? ''),
        inArray(walletTopup.status, from),
        or(isNull(walletTopup.checkoutSessionId), eq(walletTopup.checkoutSessionId, session.id)),
      ),
    )

/** Atomically settles a paid top-up and appends one idempotent credit row to wallet_ledger, then enriches receipt & card. */
async function creditTopup(session: CheckoutSession, topupId: string) {
  if (session.livemode !== expectedLivemode()) return
  if (session.payment_status !== 'paid') return
  if (session.currency && session.currency.toLowerCase() !== 'usd') return

  const existing = await db
    .select({
      id: walletTopup.id,
      userId: walletTopup.userId,
      amountMicros: walletTopup.amountMicros,
      status: walletTopup.status,
      sessionId: walletTopup.checkoutSessionId,
      receiptUrl: walletTopup.receiptUrl,
    })
    .from(walletTopup)
    .where(eq(walletTopup.id, topupId))
    .get()
  if (!existing) return
  if (existing.sessionId && existing.sessionId !== session.id) return

  const expectedCents = Math.round(existing.amountMicros / MICROS_PER_CENT)
  const paidSubtotal = session.amount_subtotal ?? session.amount_total
  if (paidSubtotal !== null && paidSubtotal !== undefined && paidSubtotal !== expectedCents) {
    console.error('Wallet top-up amount mismatch', { topupId, expectedCents, paidSubtotal })
    return
  }

  const now = new Date()
  await db.batch([
    settleTopup(session, ['open', 'processing', 'failed', 'expired'], {
      status: 'paid',
      checkoutSessionId: session.id,
      paidAt: now,
      totalCents: session.amount_total,
      taxCents: session.total_details?.amount_tax ?? 0,
    }),
    ledgerWrite({
      userId: existing.userId,
      entryType: 'topup',
      amountMicros: existing.amountMicros,
      idempotencyKey: `topup:${topupId}`,
      referenceId: topupId,
      metadata: {
        kind: 'topup',
        topupId,
        amountCents: expectedCents,
        stripeSessionId: session.id,
      },
      createdAt: now,
    }),
  ])

  const settled = await db
    .select({ userId: walletTopup.userId, receiptUrl: walletTopup.receiptUrl, status: walletTopup.status, sessionId: walletTopup.checkoutSessionId })
    .from(walletTopup)
    .where(eq(walletTopup.id, topupId))
    .get()
  if (settled?.status !== 'paid' || (settled.sessionId && settled.sessionId !== session.id)) return

  if (!settled.receiptUrl && session.invoice) {
    await db.update(walletTopup).set({ receiptUrl: await invoiceUrl(session.invoice) }).where(eq(walletTopup.id, topupId))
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
 * Applies one verified Stripe Checkout event to a wallet top-up.
 * Every transition is state-guarded and ledger writes are idempotent via `topup:<id>`, so redeliveries converge.
 */
export async function applyWalletCheckoutEvent(type: string, session: CheckoutSession) {
  if (!aiWalletEnabled()) return
  if (session.livemode !== expectedLivemode()) return
  const topupId = session.metadata?.topup_id ?? session.client_reference_id
  if (!topupId) return
  if (session.mode && session.mode !== 'payment') return

  switch (type) {
    case 'checkout.session.completed':
      if (session.payment_status === 'unpaid') await settleTopup(session, ['open'], { status: 'processing', checkoutSessionId: session.id })
      else await creditTopup(session, topupId)
      return
    case 'checkout.session.async_payment_succeeded':
      await creditTopup(session, topupId)
      return
    case 'checkout.session.async_payment_failed':
      await settleTopup(session, ['open', 'processing'], { status: 'failed' })
      return
    case 'checkout.session.expired':
      await settleTopup(session, ['open'], { status: 'expired' })
      return
  }
}
