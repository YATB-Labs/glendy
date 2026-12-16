import { describe, expect, it } from 'vitest'
import { AI_MARGIN_BPS, formatLedgerAmount } from '#/lib/billing'
import { DRAFT_MODEL, IMAGE_MODEL } from '#/server/carousel/ai'
import {
  computeGatewayAiCharge,
  computeImageEditAiCharge,
  computeTokenAiCharge,
  normalizeAnthropicUsage,
  normalizeTanstackUsage,
  PRICED_MODELS,
} from './pricing'

describe('AI pricing table & microdollar math', () => {
  it('covers every in-scope carousel AI model constant', () => {
    expect(PRICED_MODELS.has(DRAFT_MODEL)).toBe(true)
    expect(PRICED_MODELS.has(IMAGE_MODEL)).toBe(true)
  })

  it('calculates exact integer microdollars + 20% margin on claude-haiku-5-5 standard & long-context tiers', () => {
    // Worked example: 20K uncached in ($0.0020) + 50K cache read ($0.0005) + 2K out ($0.0010) = $0.0035 -> +20% = $0.0042
    const standard = computeTokenAiCharge('claude-haiku-5-5', {
      inputTokens: 20_000,
      outputTokens: 2_000,
      cacheReadTokens: 50_000,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
    })
    expect(standard).toMatchObject({
      pricingTier: 'standard',
      apiCostMicros: 3_500,
      marginBps: AI_MARGIN_BPS,
      chargedMicros: 4_200,
    })

    // Small call: 1,000 in (100 micros) + 500 out (250 micros) = 350 micros -> +20% = 420 micros
    const small = computeTokenAiCharge('claude-haiku-5-5', {
      inputTokens: 1_000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
    })
    expect(small).toMatchObject({ apiCostMicros: 350, chargedMicros: 420 })

    // Tiny 1-token call rounds up to at least 1 microdollar (never 0, satisfying wallet_ledger nonzero CHECK).
    const tiny = computeTokenAiCharge('claude-haiku-5-5', {
      inputTokens: 1,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
    })
    expect(tiny?.apiCostMicros).toBe(1)
    expect(tiny?.chargedMicros).toBe(1)

    // Cache write 5m (125 nano/tok) vs 1h (200 nano/tok) split:
    // 10_000 total cacheWrite (6_000 5m + 4_000 1h) = 750_000 + 800_000 = 1_550_000 nano = 1_550 micros -> +20% = 1_860 micros
    const cacheSplit = computeTokenAiCharge('claude-haiku-5-5', {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 10_000,
      cacheWrite1hTokens: 4_000,
    })
    expect(cacheSplit).toMatchObject({ apiCostMicros: 1_550, chargedMicros: 1_860 })

    // Boundary at 100,000 vs 100,001 total prompt tokens (including cache reads):
    const atLimit = computeTokenAiCharge('claude-haiku-5-5', {
      inputTokens: 10_000,
      outputTokens: 1_000,
      cacheReadTokens: 90_000,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
    })
    expect(atLimit?.pricingTier).toBe('standard')
    expect(atLimit?.apiCostMicros).toBe(2_400) // 1000 + 500 + 900

    const overLimit = computeTokenAiCharge('claude-haiku-5-5', {
      inputTokens: 10_001,
      outputTokens: 1_000,
      cacheReadTokens: 90_000,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
    })
    expect(overLimit?.pricingTier).toBe('long_context')
    expect(overLimit?.apiCostMicros).toBe(12_001) // ceil((10001*500 + 1000*2500 + 90000*50)/1000) = ceil(12000500/1000)
    expect(overLimit?.chargedMicros).toBe(14_401)
  })

  it('normalizes @tanstack/ai usage without double-counting cached tokens and normalizes raw Anthropic usage', () => {
    // @tanstack/ai promptTokens is total (uncached + cached + cacheWrite).
    const tanstack = normalizeTanstackUsage({
      promptTokens: 70_000,
      completionTokens: 2_000,
      totalTokens: 72_000,
      promptTokensDetails: { cachedTokens: 45_000, cacheWriteTokens: 5_000, cacheWrite1hTokens: 1_000 },
    } as never)
    expect(tanstack).toEqual({
      inputTokens: 20_000,
      outputTokens: 2_000,
      cacheReadTokens: 45_000,
      cacheWriteTokens: 5_000,
      cacheWrite1hTokens: 1_000,
    })

    // Raw Anthropic input_tokens is already uncached.
    const raw = normalizeAnthropicUsage({
      input_tokens: 20_000,
      output_tokens: 2_000,
      cache_read_input_tokens: 45_000,
      cache_creation_input_tokens: 5_000,
      cache_creation: { ephemeral_1h_input_tokens: 1_000 },
    })
    expect(raw).toEqual(tanstack)
  })

  it('computes per-image edit charge + 20% margin and safely skips unknown models or zero usage', () => {
    expect(computeImageEditAiCharge(IMAGE_MODEL, 1)).toMatchObject({
      apiCostMicros: 40_000,
      marginBps: 2000,
      chargedMicros: 48_000,
      estimated: true,
    })
    expect(computeGatewayAiCharge(0.036)).toMatchObject({
      apiCostMicros: 36_000,
      marginBps: 2000,
      chargedMicros: 43_200,
    })
    expect(computeGatewayAiCharge(0.036)?.estimated).toBeUndefined()
    expect(computeGatewayAiCharge(0)).toBeNull()
    expect(computeTokenAiCharge('unknown-model-x', { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 })).toBeNull()
    expect(computeTokenAiCharge(DRAFT_MODEL, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 })).toBeNull()
    expect(formatLedgerAmount(-420)).toBe('-$0.00042')
    expect(formatLedgerAmount(-12)).toBe('-$0.000012')
  })
})
