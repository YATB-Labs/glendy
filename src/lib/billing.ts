// Prepaid carousels: the lifetime price ladder, shared by the Billing page and the server that charges it. The
// ladder counts every carousel ever bought, so deleting a carousel never moves anyone back up it.

export const CAROUSEL_TIERS = [
  { lo: 1, hi: 10, cents: 500, lookupKey: 'glendy_carousel_tier_1' },
  { lo: 11, hi: 20, cents: 400, lookupKey: 'glendy_carousel_tier_2' },
  { lo: 21, hi: Infinity, cents: 300, lookupKey: 'glendy_carousel_tier_3' },
] as const

export const MAX_CAROUSELS_PER_PURCHASE = 500

/** One tier's part of an order: carousels #lo to #hi of the buyer's lifetime count, `count` of them at `cents` each. */
export type CarouselLine = { tier: number; lo: number; hi: number; count: number; cents: number }

/** The order of `quantity` carousels for someone who has bought `bought` before, split by tier. */
export function carouselLines(bought: number, quantity: number): CarouselLine[] {
  const first = bought + 1
  const last = bought + quantity
  return CAROUSEL_TIERS.flatMap((t, tier) => {
    const lo = Math.max(first, t.lo)
    const hi = Math.min(last, t.hi)
    return hi >= lo ? [{ tier, lo, hi, count: hi - lo + 1, cents: t.cents }] : []
  })
}

export const linesTotal = (lines: readonly CarouselLine[]) => lines.reduce((sum, l) => sum + l.count * l.cents, 0)

/** The tier the buyer's next carousel is in. */
export const tierOf = (n: number) => CAROUSEL_TIERS.findIndex((t) => n <= t.hi)

/**
 * A purchase's life. `open`: sent to Stripe Checkout, not paid. `processing`: Checkout finished with a bank payment
 * that hasn't cleared. `paid`: its carousels are in the balance. `failed`: the bank payment failed. `expired`: Checkout
 * was abandoned or timed out, with no charge.
 */
export const PURCHASE_STATUSES = ['open', 'processing', 'paid', 'failed', 'expired'] as const
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number]

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`
/** Whole dollars without cents, as on a button: $17, $17.50. */
export const shortDollars = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : dollars(cents))
export const lineRange = (l: Pick<CarouselLine, 'lo' | 'hi' | 'count'>) => (l.count === 1 ? `#${l.lo}` : `#${l.lo}–${l.hi}`)
