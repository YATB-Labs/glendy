// Managing a brand's connected accounts (docs/design/connected-accounts.md): list them with their health,
// reconnect one, disconnect one. functions.ts and the /api/auth/{platform}?connection= route are the adapters.
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand, requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { CONNECT_FEATURES, type ConnectFeature } from '#/lib/connect'
import { OAUTH_RETURN_TOS, socialAccount, socialConnection, socialConnectionFeature } from '#/server/db/schema'
import { connectOptions, startConnect, type Actor } from './connect'
import { availableFeatures, comboAvailable, legacyFeatures, neededScopes } from './features'
import { markDisconnected } from './connections'
import { metaRevoke } from './meta'
import { forgetConnectionReplies } from '#/server/replies/forget'
import { tiktokRevoke } from './tiktok'
import { revocableToken } from './tokens'
import type { ConnectionId, Platform } from './types'

/** Each connection's picked features. A connection made before they were recorded gets legacyFeatures(). */
export async function connectionFeatures(rows: readonly { connectionId: string; platform: Platform; scopes: string }[]) {
  const ids = rows.map((r) => r.connectionId)
  const picked = ids.length
    ? await db.select().from(socialConnectionFeature).where(inArray(socialConnectionFeature.connectionId, ids))
    : []
  return new Map(
    rows.map((r) => {
      const own = picked.filter((p) => p.connectionId === r.connectionId).map((p) => p.feature)
      const features = own.length ? own : legacyFeatures(r.platform, r.scopes.split(' '))
      return [r.connectionId, CONNECT_FEATURES.filter((f) => features.includes(f))] as const
    }),
  )
}

/** A connection's features that the platform still offers. */
export const keptFeatures = (platform: Platform, features: readonly ConnectFeature[]) =>
  features.filter((f) => availableFeatures(platform).includes(f))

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
  const featuresOf = await connectionFeatures(rows)
  const accounts = rows.map(({ scopes, ...row }) => {
    const granted = scopes.split(' ')
    const features = featuresOf.get(row.connectionId) ?? ['view']
    // Replies have their own state on /replies: a partial grant there turns replies off, not the account.
    // A feature no longer offered (TIKTOK_PUBLISH_ENABLED turned off) isn't asked for again, so it can't be missing.
    const checked = features.filter((f) => f !== 'replies' && availableFeatures(row.platform).includes(f))
    const missingScopes = neededScopes(row.platform, checked).filter((s) => !granted.includes(s))
    return {
      ...row,
      connectionId: row.connectionId as ConnectionId,
      features,
      /** Whether Reconnect can ask for the same features again. False when that selection has no Meta configuration
       *  any more or a flag turned part of it off: the person picks again instead. */
      reconnectable: comboAvailable(row.platform, keptFeatures(row.platform, features)),
      /** The picked features the grant doesn't cover, so the UI can say which. */
      missingFeatures: checked.filter((f) => neededScopes(row.platform, [f]).some((s) => !granted.includes(s))),
      health:
        row.status !== 'active' ? ('needs_reconnect' as const) : missingScopes.length ? ('missing_scopes' as const) : ('ok' as const),
      missingScopes,
      disconnect: row.platform === 'tiktok' && tiktoks === 1 ? ('last_tiktok' as const) : ('allowed' as const),
    }
  })
  const options = connectOptions()
  return { ok: true as const, brand: { id: brand.id, name: brand.name }, platforms: options.map((o) => o.platform), options, accounts }
}

export type AccountList = Extract<Awaited<ReturnType<typeof listAccounts>>, { ok: true }>

const connectionInput = z.object({ brandId: z.string().min(1), connectionId: z.string().min(1) })

/** The brand's connection, if the actor owns the brand and the connection belongs to it. */
async function brandConnection(actor: Actor, input: z.infer<typeof connectionInput>) {
  if (!(await requireBrand(actor.userId, input.brandId))) return undefined
  return db
    .select({ id: socialConnection.id, platform: socialConnection.platform, status: socialConnection.status, scopes: socialConnection.scopes })
    .from(socialConnection)
    .where(and(eq(socialConnection.id, input.connectionId), eq(socialConnection.brandId, input.brandId)))
    .get()
}

export const startReconnectInput = connectionInput.extend({
  returnTo: z.enum(OAUTH_RETURN_TOS).default('app'),
  /** What to ask for this time. Without it, the features the connection already has. */
  features: z.array(z.enum(CONNECT_FEATURES)).min(1).max(CONNECT_FEATURES.length).optional(),
})

/** Starts the connect flow again for a connection's platform, asking for the same features unless told otherwise.
 *  Connecting the same account brings its row back to active with new tokens and scopes, and starts a sync. */
export async function startReconnect(actor: Actor, input: z.input<typeof startReconnectInput>) {
  const { returnTo, features, ...ids } = startReconnectInput.parse(input)
  const connection = await brandConnection(actor, ids)
  if (!connection || connection.status === 'disconnected') return { ok: false as const, error: 'not_found' as const }
  // A kept feature the platform no longer offers (a flag turned off) is left out; what remains must still be a
  // selection glendy can ask for exactly, or startConnect refuses it.
  const own = (await connectionFeatures([{ ...connection, connectionId: connection.id }])).get(connection.id)
  const kept = features ?? (own && keptFeatures(connection.platform, own))
  if (!kept?.length) return { ok: false as const, error: 'not_found' as const }
  return startConnect(actor, { platform: connection.platform, brandId: ids.brandId, returnTo, features: kept })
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
  if (connection.status === 'disconnected') {
    // A retried disconnect finishes what the first one may not have.
    await forgetConnectionReplies(connection.id)
    return { ok: true, revoked: false }
  }
  const connectionId = connection.id as ConnectionId
  // Read before the status change: the trigger deletes the tokens with it.
  const token = await revocableToken(connectionId)
  if (!(await markDisconnected(ids.brandId, connectionId))) {
    const now = await brandConnection(actor, ids)
    if (!now) return { ok: false, error: 'not_found' }
    if (now.status !== 'disconnected') return { ok: false, error: 'last_tiktok' }
    await forgetConnectionReplies(connectionId)
    return { ok: true, revoked: false }
  }
  // Comment text and usernames go with the account.
  await forgetConnectionReplies(connectionId)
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
