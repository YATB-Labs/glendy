// Idempotency-Key: a retry of a request gets the first one's answer, and the work happens once. The client's key and the
// request are kept as hashes, the answer for a day.
import { and, eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { apiIdempotency } from '#/server/db/schema'
import { sha256Hex } from '#/server/mcp/oauth'
import { IDEMPOTENCY_TTL_MS } from './keys'

/** After this long, a request that never finished is one that died. */
const DEAD_MS = 2 * 60_000
/** The longest answer that is kept, as UTF-8. D1 keeps rows of up to 2 MB. */
export const MAX_KEPT_BYTES = 1_500_000

export type Answer = { status: number; body: string; location: string | null }
export type Claim =
  | { kind: 'run'; settle: (answer: Answer | null) => Promise<unknown> }
  | { kind: 'replay'; answer: Answer }
  | { kind: 'in_use' }
  | { kind: 'reused' }

/**
 * Takes the key for this request, or says why not. The caller runs the request only on `run`, then settles it with the
 * answer to keep, or null to free the key. `repeatable`: the work happens once however often it runs, so a request that died may run again.
 */
export async function claimIdempotencyKey(apiKeyId: string, { key, request, repeatable }: { key: string; request: string; repeatable: boolean }, now = Date.now()): Promise<Claim> {
  const [keyHash, requestHash] = await Promise.all([sha256Hex(key), sha256Hex(request)])
  const row = and(eq(apiIdempotency.apiKeyId, apiKeyId), eq(apiIdempotency.keyHash, keyHash))
  const mine = { apiKeyId, keyHash, requestHash, status: null, body: null, location: null, createdAt: new Date(now) }
  // Settles only its own claim, not one that took over.
  const held = and(row, eq(apiIdempotency.createdAt, mine.createdAt))
  const run: Claim = {
    kind: 'run',
    settle: async (answer) => (answer ? db.update(apiIdempotency).set(answer).where(held) : db.delete(apiIdempotency).where(held)),
  }
  const [taken] = await db.insert(apiIdempotency).values(mine).onConflictDoNothing().returning({ keyHash: apiIdempotency.keyHash })
  if (taken) return run
  const found = await db.select().from(apiIdempotency).where(row).get()
  // Freed since.
  if (!found) return { kind: 'in_use' }
  const age = now - found.createdAt.getTime()
  const expired = age > IDEMPOTENCY_TTL_MS
  if (!expired && found.requestHash !== requestHash) return { kind: 'reused' }
  if (expired || (found.status === null && repeatable && age > DEAD_MS)) {
    const [again] = await db.update(apiIdempotency).set(mine).where(and(row, eq(apiIdempotency.createdAt, found.createdAt))).returning({ keyHash: apiIdempotency.keyHash })
    return again ? run : { kind: 'in_use' }
  }
  if (found.status === null) return { kind: 'in_use' }
  return { kind: 'replay', answer: { status: found.status, body: found.body ?? '', location: found.location } }
}
