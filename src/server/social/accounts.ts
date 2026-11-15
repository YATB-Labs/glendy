// Managing a brand's connected accounts (docs/design/connected-accounts.md): list them with their health,
// reconnect one, disconnect one. functions.ts and the /api/auth/{platform}?connection= route are the adapters.
import { and, asc, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand, requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { OAUTH_RETURN_TOS, socialAccount, socialConnection } from '#/server/db/schema'
import { CODE_FLOW, connectablePlatforms, startConnect, type Actor } from './connect'
import { markDisconnected } from './connections'
import { metaRevoke } from './meta'
import { tiktokRevoke } from './tiktok'
import { revocableToken } from './tokens'
import type { ConnectionId, Platform } from './types'

const REVOKE: Record<Platform, (accessToken: string) => Promise<void>> = {
  tiktok: tiktokRevoke,
  instagram: metaRevoke,
  facebook: metaRevoke,
}

export const listAccountsInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
})

/** The brand's live connections with what each needs. `disconnect` says whether disconnecting is allowed. */
export async function listAccounts(actor: Actor, input: z.input<typeof listAccountsInput>) {
  const { brandId } = listAccountsInput.parse(input)
  const brand = await ownedBrand(actor.userId, brandId)
  if (!brand) return { ok: false as const, error: 'not_found' as const }
  const rows = await db
    .select({
      connectionId: socialConnection.id,
      // The account's own id, which filters its posts (listConvertiblePosts).
      accountId: socialAccount.id,
      platform: socialConnection.platform,
      status: socialConnection.status,
      scopes: socialConnection.scopes,
      handle: socialAccount.handle,
      displayName: socialAccount.displayName,
      avatarUrl: socialAccount.avatarUrl,
      profileUrl: socialAccount.profileUrl,
      followerCount: socialAccount.followerCount,
      lastSyncedAt: socialAccount.lastSyncedAt,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, brand.id), ne(socialConnection.status, 'disconnected')))
    .orderBy(asc(socialConnection.createdAt))
  const tiktoks = rows.filter((r) => r.platform === 'tiktok').length
  const accounts = rows.map(({ scopes, ...row }) => {
    const granted = scopes.split(' ')
    const missingScopes = CODE_FLOW[row.platform].scopes.filter((s) => !granted.includes(s))
    return {
      ...row,
      connectionId: row.connectionId as ConnectionId,
      health:
        row.status !== 'active' ? ('needs_reconnect' as const) : missingScopes.length ? ('missing_scopes' as const) : ('ok' as const),
      missingScopes,
      disconnect: row.platform === 'tiktok' && tiktoks === 1 ? ('last_tiktok' as const) : ('allowed' as const),
    }
  })
  return { ok: true as const, brand: { id: brand.id, name: brand.name }, platforms: connectablePlatforms(), accounts }
}

export type AccountList = Extract<Awaited<ReturnType<typeof listAccounts>>, { ok: true }>

const connectionInput = z.object({ brandId: z.string().min(1), connectionId: z.string().min(1) })

/** The brand's connection, if the actor owns the brand and the connection belongs to it. */
async function brandConnection(actor: Actor, input: z.infer<typeof connectionInput>) {
  if (!(await requireBrand(actor.userId, input.brandId))) return undefined
  return db
    .select({ id: socialConnection.id, platform: socialConnection.platform, status: socialConnection.status })
    .from(socialConnection)
    .where(and(eq(socialConnection.id, input.connectionId), eq(socialConnection.brandId, input.brandId)))
    .get()
}

export const startReconnectInput = connectionInput.extend({ returnTo: z.enum(OAUTH_RETURN_TOS).default('app') })

/** Starts the connect flow again for a connection's platform. Connecting the same account brings its row back
 *  to active with new tokens and scopes, and starts a sync. */
export async function startReconnect(actor: Actor, input: z.input<typeof startReconnectInput>) {
  const { returnTo, ...ids } = startReconnectInput.parse(input)
  const connection = await brandConnection(actor, ids)
  if (!connection || connection.status === 'disconnected') return { ok: false as const, error: 'not_found' as const }
  return startConnect(actor, { platform: connection.platform, brandId: ids.brandId, returnTo })
}

export const disconnectAccountInput = connectionInput

/**
 * Disconnects an account from the brand: its posts leave the brand's analytics, its tokens are deleted, and
 * the platform token is revoked when no other connection depends on it. The brand's last TikTok account can't
 * be disconnected. Idempotent: an already disconnected connection returns ok.
 */
export async function disconnectAccount(
  actor: Actor,
  input: z.input<typeof disconnectAccountInput>,
): Promise<{ ok: true; revoked: boolean } | { ok: false; error: 'not_found' | 'last_tiktok' }> {
  const ids = disconnectAccountInput.parse(input)
  const connection = await brandConnection(actor, ids)
  if (!connection) return { ok: false, error: 'not_found' }
  if (connection.status === 'disconnected') return { ok: true, revoked: false }
  const connectionId = connection.id as ConnectionId
  // Read before the status change: the trigger deletes the tokens with it.
  const token = await revocableToken(connectionId)
  if (!(await markDisconnected(ids.brandId, connectionId))) {
    const now = await brandConnection(actor, ids)
    if (!now) return { ok: false, error: 'not_found' }
    return now.status === 'disconnected' ? { ok: true, revoked: false } : { ok: false, error: 'last_tiktok' }
  }
  if (!token) return { ok: true, revoked: false }
  try {
    await REVOKE[token.platform](token.accessToken)
    return { ok: true, revoked: true }
  } catch (error) {
    // The local tokens are already gone, so the account is disconnected either way.
    console.error(`${token.platform} revoke failed`, String(error))
    return { ok: true, revoked: false }
  }
}
