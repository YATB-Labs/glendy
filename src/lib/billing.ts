// Prepaid wallet constants, types, and formatting shared by the Billing page and server operations.
// All wallet amounts are integer microdollars (1 USD = 1_000_000; 1 cent = 10_000) so sub-cent AI
// charges accumulate alongside whole-dollar Stripe top-ups with zero floating-point drift.

export const MICROS_PER_DOLLAR = 1_000_000
export const MICROS_PER_CENT = 10_000
export const WELCOME_CREDIT_MICROS = MICROS_PER_DOLLAR
export const FREE_WEEKLY_MCP_LIMIT = 100
export const AI_MARGIN_BPS = 2000 // +20% margin on hosted AI API costs
export const AI_PRICING_VERSION = '2026-12'

// Brand-scoped prepaid external agent calls ($1 per 1,000 calls, $5 minimum = 5,000 calls, never expire).
export const STARTER_GRANT_CALLS = 1_000
export const CALLS_PER_DOLLAR = 1_000
export const CALLS_PER_CENT = 10
export const CALL_PACK_PRESET_CENTS = [500, 1000, 2500] as const
export const MIN_CALL_PACK_CENTS = 500
export const MAX_CALL_PACK_CENTS = 50_000

// Monthly external agent calls: a $20/month subscription per brand, per 1M calls (src/server/billing/call-plan.ts).
// Quantity N buys N million calls per billing period. While the plan is entitled, MCP calls count against it and skip
// the prepaid balance, which waits untouched for when the plan ends.
export const CALL_PLAN_UNIT_CENTS = 2000
export const CALLS_PER_PLAN_UNIT = 1_000_000
// Integer-safety guard on a typed quantity (N * 1M calls and N * $20 stay far below 2^53). Not a product cap.
export const MAX_PLAN_QUANTITY = 1_000_000

export const AGENT_CALL_ENTRY_KINDS = ['starter_grant', 'purchase', 'call', 'adjustment'] as const
export type AgentCallEntryKind = (typeof AGENT_CALL_ENTRY_KINDS)[number]

export const centsToAgentCalls = (cents: number) => cents * CALLS_PER_CENT

export const formatCalls = (calls: number) => calls.toLocaleString('en-US')

export function formatCallsCompact(calls: number): string {
  const abs = Math.abs(calls)
  const sign = calls < 0 ? '-' : ''
  if (abs < 1_000) return `${sign}${abs}`
  if (abs < 1_000_000) {
    const k = abs / 1_000
    const formatted = k % 1 === 0 ? String(k) : k.toFixed(1).replace(/\.0$/, '')
    return `${sign}${formatted}k`
  }
  const m = abs / 1_000_000
  return `${sign}${m.toFixed(1).replace(/\.0$/, '')}m`
}

export const WALLET_ENTRY_TYPES = ['topup', 'free_grant', 'ai_charge', 'adjustment'] as const
export type WalletEntryType = (typeof WALLET_ENTRY_TYPES)[number]

/**
 * Stripe Checkout top-up lifecycle:
 * - `open`: Checkout started, not paid yet
 * - `processing`: Checkout completed with an async payment (e.g. bank) still clearing
 * - `paid`: credited to wallet_ledger (idempotently via topup:<id>)
 * - `failed`: async payment failed
 * - `expired`: Checkout abandoned or timed out
 */
export const TOPUP_STATUSES = ['open', 'processing', 'paid', 'failed', 'expired'] as const
export type TopupStatus = (typeof TOPUP_STATUSES)[number]

export const TOPUP_PRESET_CENTS = [500, 1000, 2500, 5000] as const
export const MIN_TOPUP_CENTS = 500
export const MAX_TOPUP_CENTS = 50_000

// BYOM (Bring Your Own Model) subscription plans: flat $10/month or $100/year for unlimited external-agent MCP calls.
export const BYOM_INTERVALS = ['month', 'year'] as const
export type ByomInterval = (typeof BYOM_INTERVALS)[number]
export const BYOM_PRICE_CENTS: Record<ByomInterval, number> = {
  month: 1000,
  year: 10_000,
}

export const BYOM_SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
] as const
export type ByomSubscriptionStatus = (typeof BYOM_SUBSCRIPTION_STATUSES)[number]
export const BYOM_ENTITLED_STATUSES = ['active', 'trialing'] as const satisfies readonly ByomSubscriptionStatus[]
export const BYOM_TERMINAL_STATUSES = ['canceled', 'incomplete_expired'] as const satisfies readonly ByomSubscriptionStatus[]

export type AiChargeOperation =
  | 'draft_turn'
  | 'ask_turn'
  | 'take_plan'
  | 'take_write'
  | 'take_check'
  | 'remove_captions'
  | 'caption_draft'

export type WalletEntryMetadata =
  | { kind: 'topup'; topupId: string; amountCents: number; stripeSessionId?: string }
  | { kind: 'free_grant'; reason: string }
  | {
      kind: 'ai_charge'
      model: string
      operation: AiChargeOperation | string
      inputTokens: number
      outputTokens: number
      cacheReadTokens?: number
      cacheWriteTokens?: number
      cacheWrite1hTokens?: number
      units?: { images: number }
      pricingVersion?: string
      pricingTier?: 'standard' | 'long_context'
      costSource?: 'ai_gateway' | 'token_pricing' | 'image_fallback'
      gatewayLogId?: string
      estimated?: true
      apiCostMicros: number
      marginBps: number
      chargedMicros: number
    }
  | { kind: 'adjustment'; note?: string }
  | { kind?: never }

export const centsToMicros = (cents: number) => cents * MICROS_PER_CENT

export const dollars = (cents: number) => {
  const sign = cents < 0 ? '-' : ''
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`
}

/** Whole dollars without cents when exact: $10, $10.50. */
export const shortDollars = (cents: number) => (cents % 100 === 0 ? `${cents < 0 ? '-' : ''}$${Math.abs(cents) / 100}` : dollars(cents))

/** Formats a microdollar balance to 2 decimal places (`$1.00`, `$0.00`, `-$0.03`), truncating fractional cents toward zero. */
export function formatBalance(micros: number): string {
  const sign = micros < 0 ? '-' : ''
  const absCents = Math.floor(Math.abs(micros) / MICROS_PER_CENT)
  return `${sign}$${(absCents / 100).toFixed(2)}`
}

/** Formats a signed ledger delta, showing up to 6 decimals for microdollar AI charges (`+$10.00`, `-$0.0042`, `-$0.00042`). */
export function formatLedgerAmount(micros: number): string {
  const sign = micros > 0 ? '+' : micros < 0 ? '-' : ''
  const abs = Math.abs(micros)
  if (abs === 0) return '$0.00'
  if (abs % MICROS_PER_CENT === 0) return `${sign}$${(abs / MICROS_PER_DOLLAR).toFixed(2)}`
  const exact = (abs / MICROS_PER_DOLLAR).toFixed(6).replace(/0+$/, '')
  const [whole, frac = ''] = exact.split('.')
  return `${sign}$${whole}.${frac.padEnd(2, '0')}`
}
