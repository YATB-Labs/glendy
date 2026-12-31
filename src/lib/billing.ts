// Billing constants and formatting shared by the Billing page and server operations.
export const FREE_WEEKLY_MCP_LIMIT = 100

const DAY_MS = 86_400_000
export const WEEK_MS = 7 * DAY_MS

/** ISO week window (Monday 00:00:00.000 UTC to next Monday 00:00:00.000 UTC). */
export function mcpWeekWindow(now = new Date()): { startMs: number; resetsAt: string } {
  const midnightUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const startMs = midnightUtc - ((now.getUTCDay() + 6) % 7) * DAY_MS
  return { startMs, resetsAt: new Date(startMs + WEEK_MS).toISOString() }
}

/** Per person and month, with unlimited MCP calls. Everyone in a brand with the plan has a seat (src/server/billing/seats.ts). */
export const SEAT_PRICE_CENTS = 2000
export const SEAT_PRICE = `$${SEAT_PRICE_CENTS / 100}`
export const AUTO_REPLY_ADDON_CENTS = 2000
export const AUTO_REPLY_ADDON_PRICE = `$${AUTO_REPLY_ADDON_CENTS / 100}`
export const MAX_SAFE_PLAN_QUANTITY = 1_000_000

/** What a brand's plan costs a month, before discounts. */
export const planMonthlyCents = (seats: number, autoReplyAddon = false) => seats * SEAT_PRICE_CENTS + (autoReplyAddon ? AUTO_REPLY_ADDON_CENTS : 0)

export const formatCalls = (calls: number) => calls.toLocaleString('en-US')
/** For the messages we send ourselves, which are in English. */
export const countSeats = (seats: number) => `${formatCalls(seats)} ${seats === 1 ? 'seat' : 'seats'}`

// Stripe's subscription statuses.
export const SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]
export const ENTITLED_STATUSES = ['active', 'trialing'] as const satisfies readonly SubscriptionStatus[]
/** A plan that Stripe charges for, or tries to. */
export const LIVE_STATUSES = [...ENTITLED_STATUSES, 'past_due'] as const satisfies readonly SubscriptionStatus[]
export const TERMINAL_STATUSES = ['canceled', 'incomplete_expired'] as const satisfies readonly SubscriptionStatus[]

// The prepaid wallet that pays for generated images. Ledger amounts are microdollars: $1 = 1,000,000.
export const MICROS_PER_CENT = 10_000
export const MIN_TOPUP_CENTS = 500
// The most Stripe takes in one USD payment.
export const MAX_TOPUP_CENTS = 99_999_999
export const TOPUP_STATUSES = ['open', 'processing', 'paid', 'failed', 'expired'] as const
export type TopupStatus = (typeof TOPUP_STATUSES)[number]
