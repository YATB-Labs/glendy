// Managing a brand's connected accounts (docs/design/connected-accounts.md): list them with their health,
// reconnect one, disconnect one. functions.ts and the /api/auth/{platform}?connection= route are the adapters.
import { env } from 'cloudflare:workers'
import { and, asc, eq, exists, inArray, ne, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { ownedBrand, requireBrand, memberOf } from '#/server/brands'
import { db } from '#/server/db/client'
import { CONNECT_FEATURES, type ConnectFeature } from '#/lib/connect'
import { brand, OAUTH_RETURN_TOS, publishJob, socialAccount, socialConnection, socialConnectionFeature } from '#/server/db/schema'
import { captureServerException, captureUserEvent } from '#/server/posthog'
import { accountAvatarUrl } from '#/server/sync/avatars'
import { connectOptions, startConnect, startSync, youtubeEnabledForUser, type Actor } from './connect'
import { accessOf, availableFeatures, comboAvailable, connectionFeatures, defaultCombo, neededScopes } from './features'
import { commentAutoReplyEnabled, commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import { confirmRepliesSubscription } from '#/server/replies/subscription'
import { markDisconnected } from './connections'
import { metaRevoke } from './meta'
import { forgetConnectionReplies } from '#/server/replies/forget'
import { tiktokRevoke } from './tiktok'
import { revocableToken } from './tokens'
import type { ConnectionId, Platform, SocialAccountId } from './types'
import { youtubeRevoke } from './youtube'
import { forgetChannel } from './youtube-data'

/**
 * What Reconnect asks for: the connection's features the platform still offers, or, while the picker is off
 * (COMMENT_AUTO_REPLY_ENABLED, see connectOptions), the platform's default selection, as every reconnect did before it.
 */
export const reconnectAsk = (platform: Platform, features: readonly ConnectFeature[], repliesEnabled = commentAutoReplyEnabled()) =>
  repliesEnabled ? keptFeatures(platform, features, true) : (defaultCombo(platform) ?? [])

/** A connection's features that the platform still offers. */
export const keptFeatures = (platform: Platform, features: readonly ConnectFeature[], repliesEnabled = commentAutoReplyEnabled()) =>
  features.filter((f) => availableFeatures(platform, repliesEnabled).includes(f))

const REVOKE: Record<Platform, (token: string) => Promise<void>> = {
  tiktok: tiktokRevoke,
  instagram: metaRevoke,
  facebook: metaRevoke,
  youtube: youtubeRevoke,
}

type RevocableToken = NonNullable<Awaited<ReturnType<typeof revocableToken>>>

/** Revokes a token at its platform. A platform that refuses or is down doesn't stop the caller. */
async function revokeToken({ platform, token }: RevocableToken) {
  try {
    await REVOKE[platform](token)
    return true
  } catch (error) {
    console.error(`${platform} revoke failed`, String(error))
    return false
  }
}

/** The tokens to revoke when the whole brand goes: one for each grant that no other brand depends on. */
export async function brandTokens(brandId: string): Promise<RevocableToken[]> {
  const connections = await db
    .select({ id: socialConnection.id })
    .from(socialConnection)
    .where(and(eq(socialConnection.brandId, brandId), eq(socialConnection.status, 'active')))
  const tokens = await Promise.all(
    connections.map(({ id }) =>
      // A token sealed with a lost key can't be revoked, and must not keep the brand.
      revocableToken(id as ConnectionId, brandId).catch((error: unknown) => {
        captureServerException(error, 'server_function')
        return null
      }),
    ),
  )
  return [...new Map(tokens.filter((t) => t !== null).map((t) => [t.token, t])).values()]
}

export const revokeTokens = (tokens: RevocableToken[]) => Promise.all(tokens.map(revokeToken))

export const listAccountsInput = z.object({
  /** Defaults to the actor's active brand. */
  brandId: z.string().min(1).optional(),
})

/** The brand's live connections with what each needs. */
export async function listAccounts(actor: Actor, input: z.input<typeof listAccountsInput>) {
  const { brandId } = listAccountsInput.parse(input)
  const brand = await ownedBrand(actor, brandId)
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
      avatarKey: socialAccount.avatarKey,
      avatarUpdatedAt: socialAccount.avatarUpdatedAt,
      profileUrl: socialAccount.profileUrl,
      followerCount: socialAccount.followerCount,
      lastSyncedAt: socialAccount.lastSyncedAt,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, brand.id), ne(socialConnection.status, 'disconnected')))
    .orderBy(asc(socialConnection.createdAt))
  const [featuresOf, repliesEnabled, youtubeEnabled] = await Promise.all([
    connectionFeatures(rows),
    commentAutoReplyEnabledForUser(actor.userId),
    youtubeEnabledForUser(actor.userId),
  ])
  const accounts = rows.map(({ scopes, avatarKey, avatarUpdatedAt, ...row }) => {
    const granted = scopes.split(' ')
    const features = featuresOf.get(row.connectionId) ?? ['view']
    // Replies have their own state on /replies: a partial grant there turns replies off, not the account.
    // A feature no longer offered (TIKTOK_PUBLISH_ENABLED turned off) isn't asked for again, so it can't be missing.
    const checked = features.filter((f) => f !== 'replies' && availableFeatures(row.platform, repliesEnabled).includes(f))
    const missingScopes = neededScopes(row.platform, checked).filter((s) => !granted.includes(s))
    return {
      ...row,
      avatarUrl: accountAvatarUrl(row.accountId, avatarKey, avatarUpdatedAt),
      connectionId: row.connectionId as ConnectionId,
      features,
      /** Each feature's switch while the picker is on (COMMENT_AUTO_REPLY_ENABLED) and the connection active; else null. */
      access: repliesEnabled && row.status === 'active' ? accessOf(row.platform, features, granted) : null,
      /** Whether Reconnect can ask for the same features again. False when that selection has no Meta configuration
       *  any more or a flag turned part of it off: the person picks again instead. */
      reconnectable: comboAvailable(row.platform, reconnectAsk(row.platform, features, repliesEnabled), repliesEnabled),
      /** The picked features the grant doesn't cover, so the UI can say which. */
      missingFeatures: checked.filter((f) => neededScopes(row.platform, [f]).some((s) => !granted.includes(s))),
      health:
        row.status !== 'active' ? ('needs_reconnect' as const) : missingScopes.length ? ('missing_scopes' as const) : ('ok' as const),
      missingScopes,
    }
  })
  const options = connectOptions(repliesEnabled, youtubeEnabled)
  return { ok: true as const, brand: { id: brand.id, name: brand.name }, platforms: options.map((o) => o.platform), options, accounts }
}

export type AccountList = Extract<Awaited<ReturnType<typeof listAccounts>>, { ok: true }>

/** An account's stored profile picture, if the actor owns a brand with a live connection or past publish job for it. */
export async function accountAvatar(actor: Actor, accountId: string) {
  const row = await db
    .select({ key: socialAccount.avatarKey })
    .from(socialAccount)
    .where(
      and(
        eq(socialAccount.id, accountId),
        or(
          exists(
            db
              .select({ one: sql`1` })
              .from(socialConnection)
              .innerJoin(brand, eq(brand.id, socialConnection.brandId))
              .where(
                and(
                  eq(socialConnection.socialAccountId, socialAccount.id),
                  memberOf(actor.userId),
                  ne(socialConnection.status, 'disconnected'),
                ),
              ),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(publishJob)
              .innerJoin(brand, eq(brand.id, publishJob.brandId))
              .where(and(eq(publishJob.socialAccountId, socialAccount.id), memberOf(actor.userId))),
          ),
        ),
      ),
    )
    .get()
  const object = row?.key ? await env.MEDIA.get(row.key) : null
  return object ? { ok: true as const, object } : { ok: false as const, error: 'not_found' as const }
}

const connectionInput = z.object({ brandId: z.string().min(1), connectionId: z.string().min(1) })

/** The brand's connection, if the actor owns the brand and the connection belongs to it. */
async function brandConnection(actor: Actor, input: z.infer<typeof connectionInput>) {
  if (!(await requireBrand(actor.userId, input.brandId))) return undefined
  return db
    .select({
      id: socialConnection.id,
      accountId: socialConnection.socialAccountId,
      platform: socialConnection.platform,
      status: socialConnection.status,
      scopes: socialConnection.scopes,
    })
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
  const [ownMap, repliesEnabled] = await Promise.all([
    connectionFeatures([{ ...connection, connectionId: connection.id }]),
    commentAutoReplyEnabledForUser(actor.userId),
  ])
  const own = ownMap.get(connection.id)
  const kept = features ?? (own && reconnectAsk(connection.platform, own, repliesEnabled))
  if (!kept?.length) return { ok: false as const, error: 'not_found' as const }
  return startConnect(actor, { platform: connection.platform, brandId: ids.brandId, returnTo, features: kept })
}

export const setFeatureInput = connectionInput.extend({
  feature: z.enum(CONNECT_FEATURES),
  on: z.boolean(),
  returnTo: z.enum(OAUTH_RETURN_TOS).default('app'),
})

/**
 * Switches one feature on a connection, as the Accounts switches do, while the picker is on (COMMENT_AUTO_REPLY_ENABLED).
 * Off, and on again while the latest grant still covers it, change only glendy's picks, each in one statement, so two
 * switches at once can't undo each other or leave no pick. On without the grant returns `authorizeUrl`: a reconnect
 * asking for the connection's offered picks plus this feature. Idempotent: a feature already in the asked state is ok.
 */
export async function setFeature(
  actor: Actor,
  input: z.input<typeof setFeatureInput>,
): Promise<{ ok: true; authorizeUrl?: string } | { ok: false; error: 'not_found' | 'required' | 'last_feature' | 'unavailable' | 'rate_limited' }> {
  const { feature, on, returnTo, ...ids } = setFeatureInput.parse(input)
  if (!(await commentAutoReplyEnabledForUser(actor.userId))) return { ok: false, error: 'not_found' }
  const connection = await brandConnection(actor, ids)
  if (!connection || connection.status !== 'active') return { ok: false, error: 'not_found' }
  const id = connection.id
  const picks = async () => (await connectionFeatures([{ ...connection, connectionId: id }])).get(id) ?? []
  const picked = await picks()
  const row = accessOf(connection.platform, picked, connection.scopes.split(' ')).find((a) => a.feature === feature)
  if (!row) return { ok: false, error: 'not_found' }
  // A connection from before the picker has no rows; it gets its inferred picks first, or one change would replace them.
  // A query builder, not db.run: D1's batch prepares each item, which raw SQL can't be.
  const materialize = db
    .insert(socialConnectionFeature)
    .select(
      sql`SELECT ${id}, value FROM json_each(${JSON.stringify(picked)})
          WHERE NOT EXISTS (SELECT 1 FROM ${socialConnectionFeature} WHERE connection_id = ${id})`,
    )
    .onConflictDoNothing()
  if (!on) {
    if (row.required) return { ok: false, error: 'required' }
    if (!picked.includes(feature)) return { ok: true }
    const other = alias(socialConnectionFeature, 'other')
    const [, deleted] = await db.batch([
      materialize,
      db
        .delete(socialConnectionFeature)
        .where(
          and(
            eq(socialConnectionFeature.connectionId, id),
            eq(socialConnectionFeature.feature, feature),
            exists(
              db
                .select({ one: sql`1` })
                .from(other)
                .where(and(eq(other.connectionId, id), ne(other.feature, feature), inArray(other.feature, availableFeatures(connection.platform)))),
            ),
          ),
        )
        .returning({ feature: socialConnectionFeature.feature }),
    ])
    if (deleted.length || !(await picks()).includes(feature)) return { ok: true }
    return { ok: false, error: 'last_feature' }
  }
  if (row.state === 'on') return { ok: true }
  if (row.allow === 'local') {
    await db.batch([
      materialize,
      db.insert(socialConnectionFeature).values({ connectionId: id, feature }).onConflictDoNothing(),
      // As a connect does, in the same batch: Meta must confirm comment notifications before replies count as on.
      ...(feature === 'replies'
        ? [
            db
              .update(socialConnection)
              .set({ repliesSubscriptionPending: new Date() })
              .where(and(eq(socialConnection.id, id), eq(socialConnection.status, 'active'))),
          ]
        : []),
    ])
    if (feature === 'view') await startSync(connection.accountId as SocialAccountId)
    if (feature === 'replies') await confirmRepliesSubscription(id as ConnectionId).catch(() => false)
    return { ok: true }
  }
  if (row.allow !== 'platform') return { ok: false, error: 'unavailable' }
  const kept = keptFeatures(connection.platform, picked)
  const started = await startReconnect(actor, { ...ids, returnTo, features: [...new Set([...kept, feature])] })
  return started.ok ? { ok: true, authorizeUrl: started.authorizeUrl } : { ok: false, error: started.error }
}

export const disconnectAccountInput = connectionInput

/**
 * Disconnects an account from the brand: its posts leave the brand's analytics, its tokens are deleted, and
 * the platform token is revoked when no other connection depends on it. Idempotent: an already disconnected connection
 * returns ok. A YouTube channel no brand is connected to is deleted with its connections, so then a retry is `not_found`.
 */
export async function disconnectAccount(
  actor: Actor,
  input: z.input<typeof disconnectAccountInput>,
): Promise<{ ok: true; revoked: boolean } | { ok: false; error: 'not_found' }> {
  const ids = disconnectAccountInput.parse(input)
  const connection = await brandConnection(actor, ids)
  if (!connection) return { ok: false, error: 'not_found' }
  const forget = async () => {
    // Comment text and usernames go with the account.
    await forgetConnectionReplies(connection.id)
    if (connection.platform === 'youtube') await forgetChannel(ids.brandId, connection.accountId as SocialAccountId)
  }
  if (connection.status === 'disconnected') {
    // A retried disconnect finishes what the first one may not have.
    await forget()
    return { ok: true, revoked: false }
  }
  const connectionId = connection.id as ConnectionId
  // Read before the status change: the trigger deletes the tokens with it.
  const token = await revocableToken(connectionId)
  if (!(await markDisconnected(ids.brandId, connectionId))) {
    // A concurrent disconnect got there first.
    await forget()
    return { ok: true, revoked: false }
  }
  captureUserEvent(actor.userId, { event: 'social_account_disconnected', properties: { platform: connection.platform, reason: 'user_requested' } })
  // Before the deletes: the tokens are gone, so a retry after a failed delete couldn't revoke.
  const revoked = token !== null && (await revokeToken(token))
  await forget()
  return { ok: true, revoked }
}
