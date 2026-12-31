// The only reader and writer of connection_token (docs/design/creator-profile-onboarding.md 4.3, 4.4).
// Tokens leave this module only as plaintext return values; never log them or return them from a Workflow step.
import { env } from 'cloudflare:workers'
import { and, desc, eq, exists, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import type { ConnectFeature } from '#/lib/connect'
import { connectionToken, socialConnection } from '#/server/db/schema'
import { CONNECTION_OWNER, markNeedsReauth } from './connections'
import { featureChosen } from './features'
import { importKeyring, open, seal, type Keyring } from './seal'
import { PlatformError, type ConnectionId, type Platform, type SocialAccountId, type TokenSet } from './types'

const MINUTE = 60_000
const LEASE_MS = 30_000
const LEASE_POLL_MS = 250
const LEASE_WAIT_MS = 10_000

let keyringPromise: Promise<Keyring> | undefined
function keyring() {
  keyringPromise ??= importKeyring(env.TOKEN_ENCRYPTION_KEY, env.TOKEN_ENCRYPTION_KEY_PREVIOUS || undefined)
  return keyringPromise
}

/** The statement that seals and saves a connection's tokens, replacing any, and releases a refresh lease.
 *  Wrapped in an object because a Drizzle query is thenable: an async function returning it bare would run it.
 *  The caller puts it in the same `db.batch` as the connection it belongs to. */
export async function tokenUpsert(connectionId: ConnectionId, tokens: TokenSet, now = new Date()) {
  const keys = await keyring()
  const values = {
    accessToken: await seal(keys, tokens.accessToken, `${connectionId}:access`),
    accessExpiresAt: tokens.accessExpiresAt,
    refreshToken: tokens.refreshToken && (await seal(keys, tokens.refreshToken, `${connectionId}:refresh`)),
    refreshExpiresAt: tokens.refreshExpiresAt,
    issuedAt: now,
    refreshLeaseUntil: null,
  }
  return {
    statement: db
      .insert(connectionToken)
      .values({ connectionId, ...values })
      .onConflictDoUpdate({ target: connectionToken.connectionId, set: { ...values, updatedAt: now } }),
  }
}

export async function storeTokens(connectionId: ConnectionId, tokens: TokenSet, now = new Date()) {
  await (await tokenUpsert(connectionId, tokens, now)).statement
}

type StoredToken = typeof connectionToken.$inferSelect

function isFresh(platform: Platform, token: StoredToken, now: number) {
  switch (platform) {
    case 'tiktok':
    case 'youtube':
      return token.accessExpiresAt !== null && token.accessExpiresAt.getTime() > now + 5 * MINUTE
    // Unified Login gives Meta accounts a system user token that never expires.
    case 'instagram':
    case 'facebook':
      return true
  }
}

async function openTokens(connectionId: ConnectionId, token: StoredToken): Promise<TokenSet> {
  const keys = await keyring()
  return {
    accessToken: await open(keys, token.accessToken, `${connectionId}:access`),
    accessExpiresAt: token.accessExpiresAt,
    refreshToken: token.refreshToken && (await open(keys, token.refreshToken, `${connectionId}:refresh`)),
    refreshExpiresAt: token.refreshExpiresAt,
  }
}

const readToken = (connectionId: ConnectionId) =>
  db.select().from(connectionToken).where(eq(connectionToken.connectionId, connectionId)).get()

export type Refresh = (platform: Platform, tokens: TokenSet) => Promise<TokenSet>

/**
 * A working access token for an account, from whichever of its active connections whose grant holds every scope in
 * `need` (and whose user picked `feature`, since stored scopes can hold a grant the user switched off) expires last: connections carry
 * different features, so another one's token may lack them. None holding them is auth_invalid, as with no connection
 * at all.
 * Refreshes under a lease, because TikTok rotates refresh tokens and two concurrent refreshes would
 * leave one connection holding a dead token.
 */
export async function getAccessToken(
  accountId: SocialAccountId,
  refresh: Refresh,
  clock: () => number = Date.now,
  need: readonly string[] = [],
  feature?: ConnectFeature,
): Promise<string> {
  const candidate = await db
    .select({ connectionId: socialConnection.id, platform: socialConnection.platform, token: connectionToken })
    .from(socialConnection)
    .innerJoin(connectionToken, eq(connectionToken.connectionId, socialConnection.id))
    .where(
      and(
        eq(socialConnection.socialAccountId, accountId),
        eq(socialConnection.status, 'active'),
        // instr, not LIKE: every Meta scope has an underscore, which LIKE reads as a wildcard.
        ...need.map((s) => sql`instr(' ' || ${socialConnection.scopes} || ' ', ${` ${s} `}) > 0`),
        feature ? featureChosen(feature) : undefined,
      ),
    )
    // Ties (Meta tokens never expire) go to the newest grant.
    .orderBy(
      sql`${connectionToken.accessExpiresAt} IS NULL DESC`,
      desc(connectionToken.accessExpiresAt),
      desc(connectionToken.issuedAt),
    )
    .get()
  if (!candidate) throw new PlatformError('auth_invalid', { code: 'no_active_connection' })

  const connectionId = candidate.connectionId as ConnectionId
  const { platform, token } = candidate
  if (isFresh(platform, token, clock())) return (await openTokens(connectionId, token)).accessToken

  const now = clock()
  const lease = await db
    .update(connectionToken)
    .set({ refreshLeaseUntil: new Date(now + LEASE_MS) })
    .where(
      and(
        eq(connectionToken.connectionId, connectionId),
        or(isNull(connectionToken.refreshLeaseUntil), lt(connectionToken.refreshLeaseUntil, new Date(now))),
      ),
    )
    .returning({ connectionId: connectionToken.connectionId })
  if (lease.length === 0) return waitForRefresh(accountId, connectionId, token, refresh, clock, need, feature)

  let refreshed: TokenSet
  try {
    refreshed = await refresh(platform, await openTokens(connectionId, token))
  } catch (error) {
    if (error instanceof PlatformError && error.kind === 'auth_invalid') {
      await markNeedsReauth(connectionId)
      return getAccessToken(accountId, refresh, clock, need, feature)
    }
    await db
      .update(connectionToken)
      .set({ refreshLeaseUntil: null })
      .where(eq(connectionToken.connectionId, connectionId))
    throw error
  }
  await storeTokens(connectionId, refreshed, new Date(clock()))
  return refreshed.accessToken
}

async function waitForRefresh(
  accountId: SocialAccountId,
  connectionId: ConnectionId,
  stale: StoredToken,
  refresh: Refresh,
  clock: () => number,
  need: readonly string[],
  feature: ConnectFeature | undefined,
): Promise<string> {
  const deadline = clock() + LEASE_WAIT_MS
  while (clock() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, LEASE_POLL_MS))
    const current = await readToken(connectionId)
    if (!current) return getAccessToken(accountId, refresh, clock, need, feature)
    if (current.issuedAt.getTime() !== stale.issuedAt.getTime()) {
      return (await openTokens(connectionId, current)).accessToken
    }
  }
  const latest = await readToken(connectionId)
  if (!latest) return getAccessToken(accountId, refresh, clock, need, feature)
  return (await openTokens(connectionId, latest)).accessToken
}

/** A Meta connection's own token, for calls that need what this connection was granted (comment replies), rather than
 *  whichever connection to the account is newest. Null unless the connection is active. Meta tokens never expire, so
 *  there is nothing to refresh. */
export async function connectionAccessToken(connectionId: ConnectionId): Promise<string | null> {
  return (await connectionGrant(connectionId))?.accessToken ?? null
}

/** connectionAccessToken with when that token was stored, so a later "this token is dead" can be pinned to it
 *  (markTokenDead): a reconnect meanwhile stores a new one, which the old answer says nothing about. */
export async function connectionGrant(connectionId: ConnectionId): Promise<{ accessToken: string; issuedAt: number } | null> {
  const row = await db
    .select({ token: connectionToken })
    .from(socialConnection)
    .innerJoin(connectionToken, eq(connectionToken.connectionId, socialConnection.id))
    .where(and(eq(socialConnection.id, connectionId), eq(socialConnection.status, 'active'), inArray(socialConnection.platform, ['instagram', 'facebook'])))
    .get()
  return row ? { accessToken: (await openTokens(connectionId, row.token)).accessToken, issuedAt: row.token.issuedAt.getTime() } : null
}

/** The statement that marks a connection for reconnecting, only while it still holds the token issued at `issuedAt`.
 *  A database trigger deletes its tokens. Put it in the same batch as what the platform's answer is recorded on, and
 *  give the rows it returns to captureTokenRevoked. */
export function markTokenDead(connectionId: ConnectionId, issuedAt: number) {
  return db
    .update(socialConnection)
    .set({ status: 'needs_reauth', statusChangedAt: new Date() })
    .where(
      and(
        eq(socialConnection.id, connectionId),
        eq(socialConnection.status, 'active'),
        exists(
          db
            .select({ id: connectionToken.connectionId })
            .from(connectionToken)
            .where(and(eq(connectionToken.connectionId, socialConnection.id), eq(connectionToken.issuedAt, new Date(issuedAt)))),
        ),
      ),
    )
    .returning(CONNECTION_OWNER)
}

/**
 * The token that revokes the connection at the platform, if that cuts off no other active connection; null
 * otherwise, or when it has no token. TikTok's revoke disconnects the app from the whole account, so any other
 * active connection to the account depends on it. A Meta login's token covers every asset shared in it, so
 * another connection holding the same token (always one the same user made) does. Google's revoke ends everything the
 * Google account granted glendy, whichever channel it was for.
 * `leavingBrandId`: a brand whose connections all go, so none of them counts as depending on it.
 */
export async function revocableToken(connectionId: ConnectionId, leavingBrandId?: string): Promise<{ platform: Platform; token: string } | null> {
  const row = await db
    .select({ connection: socialConnection, token: connectionToken })
    .from(socialConnection)
    .innerJoin(connectionToken, eq(connectionToken.connectionId, socialConnection.id))
    .where(and(eq(socialConnection.id, connectionId), eq(socialConnection.status, 'active')))
    .get()
  if (!row) return null
  const { platform, socialAccountId, connectedByUserId } = row.connection
  const { accessToken, refreshToken } = await openTokens(connectionId, row.token)
  const sameAccount = eq(socialConnection.socialAccountId, socialAccountId)
  const others = await db
    .select({ connectionId: socialConnection.id, token: connectionToken })
    .from(socialConnection)
    .innerJoin(connectionToken, eq(connectionToken.connectionId, socialConnection.id))
    .where(
      and(
        ne(socialConnection.id, connectionId),
        leavingBrandId === undefined ? undefined : ne(socialConnection.brandId, leavingBrandId),
        eq(socialConnection.status, 'active'),
        platform === 'tiktok'
          ? sameAccount
          : platform === 'youtube'
            ? // shortcut: any other channel this user connected counts, because glendy doesn't know which Google account a
              // channel came from. Then the grant stays at Google until the last one goes. Another user's channel
              // from the same Google account loses access and needs a reconnect. Ask for `openid` to tell.
              or(sameAccount, and(eq(socialConnection.connectedByUserId, connectedByUserId), eq(socialConnection.platform, 'youtube')))
            : and(eq(socialConnection.connectedByUserId, connectedByUserId), inArray(socialConnection.platform, ['instagram', 'facebook'])),
      ),
    )
  if (platform === 'tiktok') return others.length ? null : { platform, token: accessToken }
  // The access token has usually expired by now.
  if (platform === 'youtube') return others.length ? null : { platform, token: refreshToken ?? accessToken }
  for (const other of others) {
    const theirs = await openTokens(other.connectionId as ConnectionId, other.token)
    if (theirs.accessToken === accessToken) return null
  }
  return { platform, token: accessToken }
}
