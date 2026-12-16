// Reads authoritative raw USD API cost from Cloudflare AI Gateway logs (`AiGatewayLog.cost`)
// via `env.AI.gateway(env.AI_GATEWAY_ID).getLog(logId)` in production, or `/__gateway/logs/:id` against `fake-ai.ts` in dev.
// Retries briefly on transient `AiGatewayLogNotFound` while the gateway flushes logs asynchronously, and never throws.
import { env } from 'cloudflare:workers'

export type GatewayCostReading = {
  logId: string
  costUsd: number | null
  cached: boolean
  tokensIn: number | null
  tokensOut: number | null
}

type RawGatewayLog = {
  id?: string
  cost?: number | null
  cached?: boolean
  tokens_in?: number | null
  tokens_out?: number | null
}

const DEFAULT_ATTEMPTS = 3
const DEFAULT_DELAY_MS = 250

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function fetchGatewayLog(logId: string): Promise<RawGatewayLog | null> {
  const fakeBase: string = env.AI_GATEWAY_BASE_URL ?? ''
  if (fakeBase) {
    const res = await fetch(`${fakeBase.replace(/\/$/, '')}/__gateway/logs/${encodeURIComponent(logId)}`)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`fake gateway log ${res.status}`)
    return (await res.json()) as RawGatewayLog
  }
  const gatewayId = env.AI_GATEWAY_ID
  if (!gatewayId || !env.AI?.gateway) return null
  return (await env.AI.gateway(gatewayId).getLog(logId)) as RawGatewayLog
}

/**
 * Fetches the AI Gateway log for `logId` with short bounded retries on not-yet-flushed logs.
 * Returns null if unavailable so callers cleanly fall back to token/catalog pricing without failing the Workflow.
 */
export async function resolveGatewayLogCost(
  logId: string | null | undefined,
  opts: { attempts?: number; delayMs?: number } = {},
): Promise<GatewayCostReading | null> {
  if (!logId) return null
  const attempts = Math.max(1, opts.attempts ?? DEFAULT_ATTEMPTS)
  const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS

  for (let i = 0; i < attempts; i++) {
    try {
      const log = await fetchGatewayLog(logId)
      if (log) {
        return {
          logId: log.id ?? logId,
          costUsd: typeof log.cost === 'number' && Number.isFinite(log.cost) ? log.cost : null,
          cached: Boolean(log.cached),
          tokensIn: typeof log.tokens_in === 'number' && Number.isFinite(log.tokens_in) ? log.tokens_in : null,
          tokensOut: typeof log.tokens_out === 'number' && Number.isFinite(log.tokens_out) ? log.tokens_out : null,
        }
      }
    } catch (error) {
      if (i === attempts - 1) {
        console.warn('AI Gateway getLog lookup failed; falling back to pricing table', { logId, error: String(error) })
        return null
      }
    }
    if (i < attempts - 1 && delayMs > 0) await sleep(delayMs * (i + 1))
  }
  return null
}
