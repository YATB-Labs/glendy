// The prepaid wallet that pays for generated images: a brand's Stripe top-ups and image charges in one append-only ledger
// (wallet_ledger), whose sum is the balance. It exists only while BILLING_ENABLED is on.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_TOPUP_CENTS, MICROS_PER_CENT, MIN_TOPUP_CENTS, type TopupStatus } from '#/lib/billing'
import type { ImageModel } from '#/lib/image-models'
import { siteConfig } from '#/lib/site'
import { requireManager } from '#/server/brands'
import { db } from '#/server/db/client'
import { imageGeneration, walletLedger, walletTopup } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import { stripeCustomer } from './customer'
import { billingEnabled } from './flags'
import { createCheckoutSession, expectedLivemode, StripeError, type CheckoutSession, type VerifiedStripeEvent } from './stripe'

type Actor = { userId: string }

// Not `wallet_topup`: the wallet retired in migration 0078 used that, and Stripe can still send its events.
export const TOPUP_KIND = 'image_wallet_topup'

const ACTIVITY_LIMIT = 20

export type WalletActivity = { id: string; createdAt: Date } & (
  | { kind: 'topup'; amountMicros: number }
  /** `amountMicros` is the hold while the image is generating, then its cost: 0 when it failed and was refunded. */
  | { kind: 'image'; model: ImageModel; status: 'generating' | 'ready' | 'failed'; amountMicros: number }
)

export type WalletView = {
  balanceMicros: number
  /** Newest first. */
  activity: WalletActivity[]
  /** Where the top-up `topupId` stands, or null when it isn't one of the brand's. */
  topupStatus: TopupStatus | null
}

export async function walletBalanceMicros(brandId: string): Promise<number> {
  const row = await db
    .select({ total: sql<number>`coalesce(sum(${walletLedger.amountMicros}), 0)` })
    .from(walletLedger)
    .where(eq(walletLedger.brandId, brandId))
    .get()
  return row?.total ?? 0
}

export const getWalletInput = z.object({ brandId: z.string().min(1), topupId: z.string().min(1).optional() })

/** A brand's wallet, for its owners and admins. Everyone in the brand can spend it, with generate_image. */
export async function getWallet(actor: Actor, input: z.infer<typeof getWalletInput>): Promise<{ ok: true; wallet: WalletView } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, topupId } = getWalletInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  const [balanceMicros, rows, topup] = await Promise.all([
    walletBalanceMicros(brandId),
    db
      .select({
        id: walletLedger.referenceId,
        amountMicros: walletLedger.amountMicros,
        createdAt: walletLedger.createdAt,
        image: { settings: imageGeneration.settings, status: imageGeneration.status, costMicros: imageGeneration.costMicros },
      })
      .from(walletLedger)
      .leftJoin(imageGeneration, eq(imageGeneration.id, walletLedger.referenceId))
      .where(and(eq(walletLedger.brandId, brandId), inArray(walletLedger.entryType, ['topup', 'image_hold'])))
      .orderBy(desc(walletLedger.createdAt), desc(walletLedger.referenceId))
      .limit(ACTIVITY_LIMIT),
    topupId
      ? db.select({ status: walletTopup.status }).from(walletTopup).where(and(eq(walletTopup.id, topupId), eq(walletTopup.brandId, brandId))).get()
      : undefined,
  ])
  const activity = rows.map(({ image, ...row }): WalletActivity =>
    image
      ? { ...row, kind: 'image', model: image.settings.model, status: image.status, amountMicros: image.costMicros === null ? row.amountMicros : -image.costMicros }
      : { ...row, kind: 'topup' },
  )
  return { ok: true, wallet: { balanceMicros, activity, topupStatus: topup?.status ?? null } }
}

/** Where a brand's owners and admins add money. */
export const walletUrl = (brandId: string) => new URL(`/billing?brand=${encodeURIComponent(brandId)}`, env.BETTER_AUTH_URL).toString()

export const startTopupInput = z.object({ brandId: z.string().min(1), amountCents: z.number().int().min(MIN_TOPUP_CENTS).max(MAX_TOPUP_CENTS) })

/** Opens a Stripe Checkout that adds money. The wallet is credited by Stripe's webhook, never by the return to the app. */
export async function startTopup(
  actor: Actor,
  input: z.infer<typeof startTopupInput>,
): Promise<{ ok: true; topupId: string; checkoutUrl: string } | { ok: false; error: 'billing_off' | 'not_found' | 'forbidden' | 'checkout_failed' }> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId, amountCents } = startTopupInput.parse(input)
  const access = await requireManager(actor.userId, brandId)
  if (!access.ok) return access
  try {
    const metadata = { kind: TOPUP_KIND, user_id: actor.userId, brand_id: brandId }
    const session = await createCheckoutSession(`wallet-topup-${crypto.randomUUID()}`, {
      mode: 'payment',
      customer: await stripeCustomer(brandId, actor.userId),
      client_reference_id: actor.userId,
      metadata,
      payment_intent_data: { metadata },
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: amountCents, product_data: { name: `${siteConfig.name} wallet top-up` } } }],
      success_url: `${walletUrl(brandId)}&topup={CHECKOUT_SESSION_ID}`,
      cancel_url: walletUrl(brandId),
    })
    if (session.livemode !== expectedLivemode() || !session.url) throw new Error('Invalid Checkout session response')
    // Saved before the user gets the URL, so no payment can arrive for a top-up that isn't here.
    await db.insert(walletTopup).values({ id: session.id, userId: actor.userId, brandId, amountCents, status: 'open' })
    return { ok: true, topupId: session.id, checkoutUrl: session.url }
  } catch (error) {
    console.error('Wallet top-up checkout failed', { error: String(error) })
    captureServerException(error, 'server_function')
    return { ok: false, error: 'checkout_failed' }
  }
}

// What each event means for a top-up that is not paid. A completed Checkout can still wait for its bank payment.
const UNPAID: Record<string, { from: TopupStatus[]; to: TopupStatus } | undefined> = {
  'checkout.session.completed': { from: ['open'], to: 'processing' },
  'checkout.session.async_payment_failed': { from: ['open', 'processing'], to: 'failed' },
  'checkout.session.expired': { from: ['open'], to: 'expired' },
}

/** Applies a verified `checkout.session.*` event of a top-up. Safe to run again, and in any order. */
export async function applyTopupEvent(event: VerifiedStripeEvent): Promise<void> {
  const session = event.data.object as unknown as CheckoutSession
  const topup = await db.select().from(walletTopup).where(eq(walletTopup.id, session.id)).get()
  if (!topup) {
    // Another deployment that shares the Stripe account, or a deleted user. A retry would not find it either.
    captureServerException(new StripeError(`No wallet top-up for Checkout session ${session.id}`), 'worker')
    return
  }
  if (session.payment_status === 'paid') {
    if (session.mode !== 'payment' || session.currency !== 'usd' || session.amount_total !== topup.amountCents) {
      throw new StripeError(`Checkout session ${session.id} does not match its wallet top-up`)
    }
    await db.batch([
      db
        .insert(walletLedger)
        .values({ referenceId: topup.id, entryType: 'topup', userId: topup.userId, brandId: topup.brandId, amountMicros: topup.amountCents * MICROS_PER_CENT, createdAt: new Date() })
        .onConflictDoNothing(),
      db.update(walletTopup).set({ status: 'paid' }).where(eq(walletTopup.id, topup.id)),
    ])
    return
  }
  const change = UNPAID[event.type]
  if (change) await db.update(walletTopup).set({ status: change.to }).where(and(eq(walletTopup.id, topup.id), inArray(walletTopup.status, change.from)))
}

/**
 * Takes a new generation's hold from the balance, only if the balance covers it. One statement, so two images can't both
 * spend the same money.
 */
export const holdForImage = (generationId: string) =>
  db
    .insert(walletLedger)
    .select(
      sql`select ${imageGeneration.id}, 'image_hold', ${imageGeneration.userId}, ${imageGeneration.brandId}, -${imageGeneration.holdMicros}, ${imageGeneration.createdAt} from ${imageGeneration}
        where ${imageGeneration.id} = ${generationId}
        and (select coalesce(sum(${walletLedger.amountMicros}), 0) from ${walletLedger} where ${walletLedger.brandId} = ${imageGeneration.brandId}) >= ${imageGeneration.holdMicros}`,
    )
    .onConflictDoNothing()

/**
 * Settles a finished image's hold to `costMicros`: gives back what is left of it, or takes what the image cost beyond it,
 * as far as the balance goes. Batch it with the update that takes the generation out of `generating`, which is what makes
 * it happen once. The money goes back to the wallet the hold came from.
 */
export const settleImageHold = (generationId: string, costMicros: number) => {
  const brandId = sql`(select ${walletLedger.brandId} from ${walletLedger} where ${walletLedger.referenceId} = ${generationId} and ${walletLedger.entryType} = 'image_hold')`
  const change = sql`max(${imageGeneration.holdMicros} - ${costMicros}, -(select coalesce(sum(${walletLedger.amountMicros}), 0) from ${walletLedger} where ${walletLedger.brandId} = ${brandId}))`
  return db.insert(walletLedger).select(
    sql`select ${imageGeneration.id}, 'image_settle', ${imageGeneration.userId}, ${brandId}, ${change}, ${Date.now()} from ${imageGeneration}
      where ${imageGeneration.id} = ${generationId} and ${imageGeneration.status} = 'generating' and ${change} <> 0`,
  )
}

/** What the wallet paid for a settled generation. */
export const chargedMicros = sql<number>`${imageGeneration.holdMicros} - coalesce((select ${walletLedger.amountMicros} from ${walletLedger} where ${walletLedger.referenceId} = ${imageGeneration.id} and ${walletLedger.entryType} = 'image_settle'), 0)`
