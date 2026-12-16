// Pure integer pricing and usage normalization for hosted AI calls in the carousel creation flow.
// Rates are stored in integer nanodollars per token (= USD per million tokens * 1_000, i.e., $1/MTok = 1_000 nano/tok)
// and calculated with BigInt so large token counts + 20% markup never overflow or drift.
import type { TokenUsage } from '@tanstack/ai'
import { AI_MARGIN_BPS, AI_PRICING_VERSION } from '#/lib/billing'

/** Normalized token usage in Anthropic's convention (`inputTokens` is uncached input only). */
export type AiUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  cacheWrite1hTokens: number
}

/** Raw Anthropic `/v1/messages` usage payload. */
export type RawAnthropicUsage = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  cache_creation?: {
    ephemeral_5m_input_tokens?: number
    ephemeral_1h_input_tokens?: number
  } | null
}

type TokenRatesNano = {
  input: bigint
  output: bigint
  cacheRead: bigint
  cacheWrite5m: bigint
  cacheWrite1h: bigint
}

type ModelTokenPricing = {
  standard: TokenRatesNano
  longContextThreshold?: number
  longContext?: TokenRatesNano
}

// Versioned provider token rates in nanodollars/token ($0.10/MTok = 100n nano/tok, $1.00/MTok = 1000n nano/tok).
const TOKEN_PRICING: Record<string, ModelTokenPricing> = {
  'claude-haiku-5-5': {
    // $0.10/MTok in, $0.50/MTok out, 0.1x cache read, 1.25x 5m write, 2x 1h write
    standard: { input: 100n, output: 500n, cacheRead: 10n, cacheWrite5m: 125n, cacheWrite1h: 200n },
    longContextThreshold: 100_000,
    // >100K prompt tier: $0.50/MTok in, $2.50/MTok out, 0.1x cache read, 1.25x 5m write, 2x 1h write
    longContext: { input: 500n, output: 2500n, cacheRead: 50n, cacheWrite5m: 625n, cacheWrite1h: 1000n },
  },
  'claude-sonnet-5-5': {
    // $3.00/MTok in, $15.00/MTok out, 0.1x cache read, 1.25x 5m write, 2x 1h write
    standard: { input: 3000n, output: 15_000n, cacheRead: 300n, cacheWrite5m: 3750n, cacheWrite1h: 6000n },
    longContextThreshold: 200_000,
    longContext: { input: 6000n, output: 22_500n, cacheRead: 600n, cacheWrite5m: 7500n, cacheWrite1h: 12_000n },
  },
}

// Per-image fallback API cost in microdollars when AI Gateway catalog returns no token breakdown ($0.04/image = 40_000 micros).
const IMAGE_EDIT_MICROS: Record<string, number> = {
  'openai/gpt-image-2.6-flare': 40_000,
}

export const PRICED_MODELS = new Set<string>([...Object.keys(TOKEN_PRICING), ...Object.keys(IMAGE_EDIT_MICROS)])

const nonNegInt = (n: number | undefined | null): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0

/**
 * Normalizes `@tanstack/ai` `TokenUsage` from `askDraftModel`.
 * `@tanstack/ai-anthropic` sets `promptTokens = uncached + cachedTokens + cacheWriteTokens`, so subtract cache
 * counts to recover uncached input tokens without double-billing cached prompts.
 */
export function normalizeTanstackUsage(usage: TokenUsage | undefined | null): AiUsage | null {
  if (!usage) return null
  const details = (usage as TokenUsage & {
    promptTokensDetails?: { cachedTokens?: number; cacheWriteTokens?: number; cacheWrite1hTokens?: number }
  }).promptTokensDetails
  const cacheReadTokens = nonNegInt(details?.cachedTokens)
  const cacheWriteTokens = nonNegInt(details?.cacheWriteTokens)
  const cacheWrite1hTokens = Math.min(cacheWriteTokens, nonNegInt(details?.cacheWrite1hTokens))
  const totalPrompt = nonNegInt(usage.promptTokens)
  const inputTokens = Math.max(0, totalPrompt - cacheReadTokens - cacheWriteTokens)
  const outputTokens = nonNegInt(usage.completionTokens)
  if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0 && cacheWriteTokens === 0) return null
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens }
}

/** Normalizes raw Anthropic `/v1/messages` `usage` (where `input_tokens` is already uncached input). */
export function normalizeAnthropicUsage(raw: RawAnthropicUsage | undefined | null): AiUsage | null {
  if (!raw) return null
  const inputTokens = nonNegInt(raw.input_tokens)
  const outputTokens = nonNegInt(raw.output_tokens)
  const cacheReadTokens = nonNegInt(raw.cache_read_input_tokens)
  const cacheWriteTokens = nonNegInt(raw.cache_creation_input_tokens)
  const cacheWrite1hTokens = Math.min(cacheWriteTokens, nonNegInt(raw.cache_creation?.ephemeral_1h_input_tokens))
  if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0 && cacheWriteTokens === 0) return null
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens }
}

const ceilDiv = (num: bigint, den: bigint): bigint => (num + den - 1n) / den

export type ComputedAiCharge = {
  pricingVersion: string
  pricingTier?: 'standard' | 'long_context'
  estimated?: true
  apiCostMicros: number
  marginBps: number
  chargedMicros: number
}

/**
 * Computes exact integer microdollar API cost and `+marginBps` wallet charge for a token-metered model call.
 * Applies the 20% margin to the unrounded nanodollar cost and ceiling-rounds once so any nonzero cost >= 1 micro.
 * Returns null for unknown models or zero-cost usage (callers log and skip without throwing).
 */
export function computeTokenAiCharge(model: string, usage: AiUsage, marginBps = AI_MARGIN_BPS): ComputedAiCharge | null {
  const pricing = TOKEN_PRICING[model]
  if (!pricing) return null

  const uncached = BigInt(nonNegInt(usage.inputTokens))
  const output = BigInt(nonNegInt(usage.outputTokens))
  const cacheRead = BigInt(nonNegInt(usage.cacheReadTokens))
  const cacheWriteTotal = BigInt(nonNegInt(usage.cacheWriteTokens))
  const cacheWrite1h = BigInt(Math.min(nonNegInt(usage.cacheWriteTokens), nonNegInt(usage.cacheWrite1hTokens)))
  const cacheWrite5m = cacheWriteTotal - cacheWrite1h

  const totalPromptTokens = Number(uncached + cacheRead + cacheWriteTotal)
  const isLong = Boolean(pricing.longContext && pricing.longContextThreshold && totalPromptTokens > pricing.longContextThreshold)
  const rates = isLong ? pricing.longContext! : pricing.standard

  const costNano =
    uncached * rates.input +
    output * rates.output +
    cacheRead * rates.cacheRead +
    cacheWrite5m * rates.cacheWrite5m +
    cacheWrite1h * rates.cacheWrite1h

  if (costNano <= 0n) return null

  const apiCostMicros = Number(ceilDiv(costNano, 1000n))
  const chargedMicros = Number(ceilDiv(costNano * (10_000n + BigInt(marginBps)), 1000n * 10_000n))
  return {
    pricingVersion: AI_PRICING_VERSION,
    pricingTier: isLong ? 'long_context' : 'standard',
    apiCostMicros,
    marginBps,
    chargedMicros,
  }
}

/**
 * Computes exact integer microdollar API cost and `+marginBps` wallet charge for a per-image edit model call.
 */
export function computeImageEditAiCharge(model: string, images = 1, marginBps = AI_MARGIN_BPS): ComputedAiCharge | null {
  const perImageMicros = IMAGE_EDIT_MICROS[model]
  if (!perImageMicros || !Number.isInteger(images) || images <= 0) return null
  const apiCost = BigInt(perImageMicros) * BigInt(images)
  const charged = ceilDiv(apiCost * (10_000n + BigInt(marginBps)), 10_000n)
  return {
    pricingVersion: AI_PRICING_VERSION,
    estimated: true,
    apiCostMicros: Number(apiCost),
    marginBps,
    chargedMicros: Number(charged),
  }
}

/**
 * Computes exact integer microdollar API cost and `+marginBps` wallet charge from a raw USD cost
 * reported by Cloudflare AI Gateway (`AiGatewayLog.cost`). Single ceiling round at the microdollar boundary.
 */
export function computeGatewayAiCharge(apiCostUsd: number, marginBps = AI_MARGIN_BPS): ComputedAiCharge | null {
  if (!Number.isFinite(apiCostUsd) || apiCostUsd <= 0) return null
  const costNano = BigInt(Math.round(apiCostUsd * 1e9))
  if (costNano <= 0n) return null
  const apiCostMicros = Number(ceilDiv(costNano, 1000n))
  const chargedMicros = Number(ceilDiv(costNano * (10_000n + BigInt(marginBps)), 1000n * 10_000n))
  return {
    pricingVersion: AI_PRICING_VERSION,
    apiCostMicros,
    marginBps,
    chargedMicros,
  }
}
