// API keys for the public REST API (/api/v1): one person's access to one brand, limited to scopes. The secret is shown
// once and only its hash is kept. The person's role in the brand still decides what the key may do, on every request.
import { and, count, desc, eq, exists, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { API_KEY_PREFIX, API_RATE_LIMIT, API_RATE_WINDOW_S, API_SCOPES, MAX_API_KEYS, MAX_KEY_NAME, type ApiScope } from '#/lib/api-keys'
import type { McpClientInfo } from '#/lib/agent-actor'
import { MANAGERS } from '#/lib/team'
import { memberOf, requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { apiIdempotency, apiKey, apiKeyEvent, brand, profile, user } from '#/server/db/schema'
import { randomSecret, sha256Hex } from '#/server/mcp/oauth'
import { personName } from '#/server/team/members'

/** An API key as an operation's actor. `onlyBrandId` holds it to the key's brand. */
export type ApiActor = { userId: string; via: 'api'; runId: string; keyId: string; onlyBrandId: string; client: McpClientInfo }

type Actor = { userId: string }

export const IDEMPOTENCY_TTL_MS = 86_400_000
const AUDIT_TTL_MS = 90 * 86_400_000

type ApiKey = { keyId: string; name: string; prefix: string; brandId: string; brandName: string; scopes: ApiScope[]; createdAt: Date; lastUsedAt: Date | null }
/** `you`: whether the key is the reader's own. `madeBy` is the name of its owner. */
export type ApiKeyView = ApiKey & { madeBy: string; you: boolean }

const VIEW = {
  keyId: apiKey.id,
  name: apiKey.name,
  prefix: apiKey.prefix,
  brandId: apiKey.brandId,
  brandName: brand.name,
  scopes: apiKey.scopes,
  createdAt: apiKey.createdAt,
  lastUsedAt: apiKey.lastUsedAt,
}

const liveKeysOf = (userId: string) => and(eq(apiKey.userId, userId), isNull(apiKey.revokedAt))

/** The live keys someone sees and may end: their own, and every key of a brand they own or are an admin of. */
const keysUnder = (actor: Actor) =>
  and(isNull(apiKey.revokedAt), or(eq(apiKey.userId, actor.userId), inArray(apiKey.brandId, db.select({ id: brand.id }).from(brand).where(memberOf(actor, MANAGERS)))))

export const createApiKeyInput = z.object({
  brandId: z.string().min(1),
  name: z.string().trim().min(1).max(MAX_KEY_NAME),
  scopes: z
    .array(z.enum(API_SCOPES))
    .min(1)
    .transform((picked) => API_SCOPES.filter((scope) => picked.includes(scope))),
})

/** Makes a key. `secret` is in this answer only. */
export async function createApiKey(
  actor: Actor,
  input: z.input<typeof createApiKeyInput>,
): Promise<{ ok: true; key: ApiKey; secret: string } | { ok: false; error: 'not_found' | 'too_many_keys' }> {
  const { brandId, name, scopes } = createApiKeyInput.parse(input)
  const team = await requireBrand(actor, brandId)
  if (!team) return { ok: false, error: 'not_found' }
  const live = await db.select({ keys: count() }).from(apiKey).where(and(liveKeysOf(actor.userId), eq(apiKey.brandId, brandId))).get()
  if ((live?.keys ?? 0) >= MAX_API_KEYS) return { ok: false, error: 'too_many_keys' }
  const secret = randomSecret(API_KEY_PREFIX)
  const row = { id: crypto.randomUUID(), userId: actor.userId, brandId, name, prefix: secret.slice(0, API_KEY_PREFIX.length + 4), scopes, createdAt: new Date() }
  await db.batch([
    db.insert(apiKey).values({ ...row, keyHash: await sha256Hex(secret) }),
    db.insert(apiKeyEvent).values({ keyId: row.id, userId: row.userId, brandId, action: 'key_created', createdAt: row.createdAt }),
  ])
  return { ok: true, secret, key: { keyId: row.id, name, prefix: row.prefix, brandId, brandName: team.name, scopes, createdAt: row.createdAt, lastUsedAt: null } }
}

/** The actor's own live keys, in every brand, then their teammates' in the brands they manage. Newest first. */
export async function listApiKeys(actor: Actor): Promise<{ ok: true; keys: ApiKeyView[] }> {
  const rows = await db
    .select({ key: VIEW, userId: user.id, email: user.email, name: user.name, displayName: profile.displayName })
    .from(apiKey)
    .innerJoin(brand, eq(brand.id, apiKey.brandId))
    .innerJoin(user, eq(user.id, apiKey.userId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .where(keysUnder(actor))
    .orderBy(desc(eq(apiKey.userId, actor.userId)), desc(apiKey.createdAt), desc(apiKey.id))
  return { ok: true, keys: rows.map(({ key, ...owner }) => ({ ...key, madeBy: personName(owner), you: owner.userId === actor.userId })) }
}

/** The statements that end live keys and record who did it. For a caller's own transaction. */
const revokeKeys = (where: ReturnType<typeof and>, by: string, now: Date) =>
  [
    db.insert(apiKeyEvent).select(
      db
        .select({
          id: sql<number>`NULL`.as('id'),
          keyId: apiKey.id,
          userId: sql<string>`${by}`.as('user_id'),
          brandId: apiKey.brandId,
          action: sql<string>`'key_revoked'`.as('action'),
          status: sql<number | null>`NULL`.as('status'),
          requestId: sql<string | null>`NULL`.as('request_id'),
          createdAt: sql<Date>`${now.getTime()}`.as('created_at'),
        })
        .from(apiKey)
        .where(where),
    ),
    db.update(apiKey).set({ revokedAt: now }).where(where),
  ] as const

export const revokeApiKeyInput = z.object({ keyId: z.string().min(1) })

/** Ends a key at once: one's own, or a teammate's in a brand the actor manages. Safe to repeat. */
export async function revokeApiKey(actor: Actor, input: z.infer<typeof revokeApiKeyInput>, now = new Date()): Promise<{ ok: true }> {
  const { keyId } = revokeApiKeyInput.parse(input)
  await db.batch([...revokeKeys(and(keysUnder(actor), eq(apiKey.id, keyId)), actor.userId, now)])
  return { ok: true }
}

/** The statements that end every key of a user, as `endAgentAccess` does for their AI agents. */
export const endApiKeys = (userId: string, now = new Date()) => revokeKeys(liveKeysOf(userId), userId, now)

export type RateLimit = { limit: number; remaining: number; /** Seconds until the window ends. */ reset: number; exceeded: boolean }

/**
 * The key's actor, with this request counted in its rate limit, or null for a key that is unknown or revoked, or whose
 * owner's email is not verified. One statement, so requests at once can't share a count.
 * shortcut: a D1 write per request, and a fixed window that can let through twice the limit across its edge; move to a Durable Object per key if keys get busy.
 */
export async function authenticateApiKey(secret: string, now = Date.now()): Promise<{ actor: ApiActor; scopes: ApiScope[]; rate: RateLimit } | null> {
  if (!secret.startsWith(API_KEY_PREFIX)) return null
  const second = Math.floor(now / 1000)
  const window = second - (second % API_RATE_WINDOW_S)
  const verified = db
    .select({ one: sql`1` })
    .from(user)
    .where(and(eq(user.id, sql`api_key.user_id`), eq(user.emailVerified, true)))
  const [key] = await db
    .update(apiKey)
    .set({ windowStart: window, windowCount: sql`CASE WHEN ${apiKey.windowStart} = ${window} THEN ${apiKey.windowCount} + 1 ELSE 1 END`, lastUsedAt: new Date(now) })
    .where(and(eq(apiKey.keyHash, await sha256Hex(secret)), isNull(apiKey.revokedAt), exists(verified)))
    .returning()
  if (!key) return null
  return {
    actor: { userId: key.userId, via: 'api', runId: key.id, keyId: key.id, onlyBrandId: key.brandId, client: { name: key.name } },
    scopes: key.scopes,
    rate: { limit: API_RATE_LIMIT, remaining: Math.max(0, API_RATE_LIMIT - key.windowCount), reset: window + API_RATE_WINDOW_S - second, exceeded: key.windowCount > API_RATE_LIMIT },
  }
}

/** Records a request that could change something. */
export const recordApiCall = (actor: ApiActor, call: { action: string; status: number; requestId: string }) =>
  db.insert(apiKeyEvent).values({ keyId: actor.keyId, userId: actor.userId, brandId: actor.onlyBrandId, ...call })

/** The cron job: drops stored answers after a day and the audit trail after 90. */
export async function pruneApiRows(now = Date.now()) {
  await db.batch([
    db.delete(apiIdempotency).where(lt(apiIdempotency.createdAt, new Date(now - IDEMPOTENCY_TTL_MS))),
    db.delete(apiKeyEvent).where(lt(apiKeyEvent.createdAt, new Date(now - AUDIT_TTL_MS))),
  ])
}
