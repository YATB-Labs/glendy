// Auditable, idempotent wallet deduction for hosted AI calls in the carousel creation flow.
// Every call records model, token/image usage, provider API cost, +20% margin, and final charged microdollars
// in `wallet_ledger` keyed by a deterministic step idempotency_key so Cloudflare Workflow retries never double-charge.
// Self-hosted builds (BILLING_ENABLED=false) return immediately with zero database calls.
import type { AiChargeOperation, WalletEntryMetadata } from '#/lib/billing'
import { aiWalletEnabled } from './flags'
import { resolveGatewayLogCost } from './gateway-cost'
import { computeGatewayAiCharge, computeImageEditAiCharge, computeTokenAiCharge, type AiUsage } from './pricing'
import { debitWallet } from './wallet'

export type ChargeAiCallInput = {
  userId: string
  carouselId: string
  idempotencyKey: string
  referenceId?: string | null
  operation: AiChargeOperation
  model: string
  usage?: AiUsage | null
  images?: number
  gatewayLogId?: string | null
}

export type ChargeAiCallResult = {
  chargedMicros: number
  applied: boolean
  balanceMicros: number | null
}

/**
 * Deducts one completed AI call's API cost + 20% margin from `userId`'s prepaid wallet.
 * Prefers Cloudflare AI Gateway's authoritative raw `log.cost` when `gatewayLogId` resolves a cost,
 * skips charging on zero-cost cached gateway hits, and cleanly falls back to token/catalog pricing otherwise.
 * Never throws on unpriced models or missing usage, and skips all DB writes while `BILLING_ENABLED` is off.
 */
export async function chargeAiCall(input: ChargeAiCallInput): Promise<ChargeAiCallResult> {
  if (!aiWalletEnabled()) return { chargedMicros: 0, applied: false, balanceMicros: null }

  const gateway = input.gatewayLogId ? await resolveGatewayLogCost(input.gatewayLogId) : null
  if (gateway?.cached && (gateway.costUsd === null || gateway.costUsd === 0)) {
    return { chargedMicros: 0, applied: false, balanceMicros: null }
  }

  let costSource: 'ai_gateway' | 'token_pricing' | 'image_fallback' = 'token_pricing'
  let computed = gateway?.costUsd ? computeGatewayAiCharge(gateway.costUsd) : null
  if (computed) {
    costSource = 'ai_gateway'
  } else if (typeof input.images === 'number' && input.images > 0) {
    computed = computeImageEditAiCharge(input.model, input.images)
    costSource = 'image_fallback'
  } else if (input.usage) {
    computed = computeTokenAiCharge(input.model, input.usage)
    costSource = 'token_pricing'
  }

  if (!computed || computed.chargedMicros <= 0) {
    console.warn('AI call skipped billing (unpriced model or missing usage)', {
      operation: input.operation,
      model: input.model,
      carouselId: input.carouselId,
      idempotencyKey: input.idempotencyKey,
      gatewayLogId: input.gatewayLogId ?? null,
    })
    return { chargedMicros: 0, applied: false, balanceMicros: null }
  }

  const metadata: WalletEntryMetadata = {
    kind: 'ai_charge',
    model: input.model,
    operation: input.operation,
    inputTokens: input.usage?.inputTokens ?? gateway?.tokensIn ?? 0,
    outputTokens: input.usage?.outputTokens ?? gateway?.tokensOut ?? 0,
    ...(input.usage?.cacheReadTokens ? { cacheReadTokens: input.usage.cacheReadTokens } : {}),
    ...(input.usage?.cacheWriteTokens ? { cacheWriteTokens: input.usage.cacheWriteTokens } : {}),
    ...(input.usage?.cacheWrite1hTokens ? { cacheWrite1hTokens: input.usage.cacheWrite1hTokens } : {}),
    ...(input.images ? { units: { images: input.images } } : {}),
    pricingVersion: computed.pricingVersion,
    ...(computed.pricingTier ? { pricingTier: computed.pricingTier } : {}),
    costSource,
    ...(input.gatewayLogId ? { gatewayLogId: input.gatewayLogId } : {}),
    ...(computed.estimated ? { estimated: true as const } : {}),
    apiCostMicros: computed.apiCostMicros,
    marginBps: computed.marginBps,
    chargedMicros: computed.chargedMicros,
  }

  const debited = await debitWallet({
    userId: input.userId,
    entryType: 'ai_charge',
    amountMicros: computed.chargedMicros,
    idempotencyKey: input.idempotencyKey,
    carouselId: input.carouselId,
    referenceId: input.referenceId ?? input.carouselId,
    metadata,
  })
  return { chargedMicros: computed.chargedMicros, applied: debited.applied, balanceMicros: debited.balanceMicros }
}
