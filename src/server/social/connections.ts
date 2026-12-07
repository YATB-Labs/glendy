// OAuth state and every social_connection status change (docs/design/creator-profile-onboarding.md 4.2, 4.5).
import { and, asc, eq, exists, gt, ne, or } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { db } from '#/server/db/client'
import type { ConnectFeature } from '#/lib/connect'
import {
  oauthState,
  oauthStateFeature,
  socialAccount,
  socialConnection,
  socialConnectionFeature,
  type OAUTH_RETURN_TOS,
} from '#/server/db/schema'
import { commentAutoReplyEnabled } from '#/server/replies/flag'
import { FEATURE_SCOPES, connectionFeatures, hasFeature } from './features'
import { tokenUpsert } from './tokens'
import type { ConnectionId, Grant, Platform, PlatformProfile, SocialAccountId } from './types'

const STATE_TTL_MS = 10 * 60_000

export type ReturnTo = (typeof OAUTH_RETURN_TOS)[number]

export async function createOAuthState(input: {
  userId: string
  brandId: string
  platform: Platform
  returnTo: ReturnTo
  features: readonly ConnectFeature[]
}) {
  const { features, ...row } = input
  const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
  await db.batch([
    db.insert(oauthState).values({ state, ...row, expiresAt: new Date(Date.now() + STATE_TTL_MS) }),
    db.insert(oauthStateFeature).values(features.map((feature) => ({ state, feature }))),
  ])
  return state
}

/** Single use: the row is deleted as it is read, so a replayed callback finds nothing. Its features go with it, so
 *  they are read in the same batch, first. */
export async function consumeOAuthState(state: string) {
  const [features, [row]] = await db.batch([
    db.select({ feature: oauthStateFeature.feature }).from(oauthStateFeature).where(eq(oauthStateFeature.state, state)),
    db
      .delete(oauthState)
      .where(and(eq(oauthState.state, state), gt(oauthState.expiresAt, new Date())))
      .returning(),
  ])
  return row ? { ...row, features: features.map((f) => f.feature) } : null
}

/** The hub columns a profile fills, minus the platform account id, which never changes. */
/** `complete`: the profile was read with "View posts", so a null means the platform has none. A read limited to who
 *  the account is leaves the rest out, so it doesn't erase what a fuller grant stored on the shared hub. */
export function profileColumns(p: PlatformProfile, complete = true) {
  const columns = {
    appUserId: p.appUserId,
    handle: p.handle,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    bio: p.bio,
    profileUrl: p.profileUrl,
    isVerified: p.isVerified,
    followerCount: p.followerCount,
    followingCount: p.followingCount,
    likesCount: p.likesCount,
    postCount: p.postCount,
  }
  return complete ? columns : (Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== null)) as Partial<typeof columns>)
}

/**
 * Saves a successful connect: the hub account (created or refreshed), the brand's connection to it, its sealed
 * tokens and the features the user picked, in one atomic batch. Connecting an account the brand already has live
 * reuses that row. Its scopes become the new grant's while COMMENT_AUTO_REPLY_ENABLED is on, else the union of the old
 * ones and the new grant's, as before the picker; the features the user picked decide what each feature may use
 * (effectiveScopes).
 * Returns the hub account's id so the caller can start its sync.
 */
export async function finishConnect(input: {
  userId: string
  brandId: string
  platform: Platform
  profile: PlatformProfile
  grant: Grant
  features: readonly ConnectFeature[]
  repliesEnabled?: boolean
}): Promise<{ outcome: 'connected' | 'already_connected'; accountId: SocialAccountId; connectionId: ConnectionId; turnedOn: ConnectFeature[] }> {
  const { userId, brandId, platform, profile, grant, features, repliesEnabled = commentAutoReplyEnabled() } = input
  const now = new Date()
  const existingAccount = await db
    .select({ id: socialAccount.id })
    .from(socialAccount)
    .where(and(eq(socialAccount.platform, platform), eq(socialAccount.platformAccountId, profile.platformAccountId)))
    .get()
  const accountId = (existingAccount?.id ?? crypto.randomUUID()) as SocialAccountId
  const live = existingAccount
    ? await db
        .select()
        .from(socialConnection)
        .where(
          and(
            eq(socialConnection.brandId, brandId),
            eq(socialConnection.socialAccountId, accountId),
            ne(socialConnection.status, 'disconnected'),
          ),
        )
        .get()
    : undefined
  const connectionId = (live?.id ?? crypto.randomUUID()) as ConnectionId
  // The picked features this grant turns on that weren't on before, so the page the person returns to can say so.
  const before = live?.status === 'active' ? ((await connectionFeatures([{ connectionId: live.id, platform, scopes: live.scopes }])).get(live.id) ?? []) : []
  const wasOn = (f: ConnectFeature) => before.includes(f) && hasFeature(platform, f, live?.scopes.split(' ') ?? [])
  const turnedOn = features.filter((f) => hasFeature(platform, f, grant.scopes) && !wasOn(f))
  // While the flag is on, the latest grant is the truth: the connection keeps one token, and a permission the person
  // unticked this time must show as off. With it off, the union, as before the picker. Comment replies are never
  // carried over either way: only Meta's latest grant can turn them on.
  const carried = repliesEnabled
    ? []
    : (live?.scopes.split(' ') ?? []).filter((s) => !(FEATURE_SCOPES.instagram.replies as readonly string[]).includes(s))
  const scopes = [...new Set([...carried, ...grant.scopes])].filter(Boolean).join(' ')
  const accountFields = profileColumns(profile)
  const complete = hasFeature(platform, 'view', grant.scopes)
  // Set with the grant, in the same batch, so no crash can leave a replies grant that looks subscribed: only Meta's
  // confirmation clears it (src/server/replies/subscription.ts). A grant without replies has nothing to confirm.
  const repliesSubscriptionPending =
    platform === 'instagram' && features.includes('replies') && hasFeature('instagram', 'replies', grant.scopes) ? now : null

  const { statement: saveTokens } = await tokenUpsert(connectionId, grant.tokens, now)
  await db.batch([
    db
      .insert(socialAccount)
      .values({ id: accountId, platform, platformAccountId: profile.platformAccountId, ...accountFields })
      .onConflictDoUpdate({
        target: [socialAccount.platform, socialAccount.platformAccountId],
        set: { ...profileColumns(profile, complete), updatedAt: now },
      }),
    live
      ? db
          .update(socialConnection)
          .set({
            status: 'active',
            scopes,
            repliesSubscriptionPending,
            updatedAt: now,
            ...(live.status === 'active' ? {} : { statusChangedAt: now }),
          })
          .where(eq(socialConnection.id, connectionId))
      : db.insert(socialConnection).values({
          id: connectionId,
          brandId,
          socialAccountId: accountId,
          platform,
          status: 'active',
          scopes,
          repliesSubscriptionPending,
          connectedByUserId: userId,
          statusChangedAt: now,
        }),
    saveTokens,
    db.delete(socialConnectionFeature).where(eq(socialConnectionFeature.connectionId, connectionId)),
    db.insert(socialConnectionFeature).values(features.map((feature) => ({ connectionId, feature }))),
  ])
  return { outcome: live?.status === 'active' ? 'already_connected' : 'connected', accountId, connectionId, turnedOn }
}

/** The platform rejected this connection's token. A database trigger deletes its tokens. */
export async function markNeedsReauth(connectionId: ConnectionId, now = new Date()) {
  await db
    .update(socialConnection)
    .set({ status: 'needs_reauth', statusChangedAt: now })
    .where(and(eq(socialConnection.id, connectionId), eq(socialConnection.status, 'active')))
}

/**
 * Disconnects a brand's live connection, unless it is the brand's last TikTok one: one statement, so two
 * concurrent disconnects can't both pass the check. A database trigger deletes its tokens. False when nothing
 * changed: the connection is gone, already disconnected, or the brand's last TikTok.
 */
export async function markDisconnected(brandId: string, connectionId: ConnectionId, now = new Date()) {
  const other = alias(socialConnection, 'other')
  const anotherTiktok = db
    .select({ id: other.id })
    .from(other)
    .where(
      and(eq(other.brandId, brandId), eq(other.platform, 'tiktok'), ne(other.status, 'disconnected'), ne(other.id, connectionId)),
    )
  const changed = await db
    .update(socialConnection)
    .set({ status: 'disconnected', statusChangedAt: now, updatedAt: now })
    .where(
      and(
        eq(socialConnection.id, connectionId),
        eq(socialConnection.brandId, brandId),
        ne(socialConnection.status, 'disconnected'),
        or(ne(socialConnection.platform, 'tiktok'), exists(anotherTiktok)),
      ),
    )
    .returning({ id: socialConnection.id })
  return changed.length > 0
}

/** The brand's connections that still show in the UI: everything except disconnected ones. */
export function listLiveConnections(brandId: string) {
  return db
    .select({
      id: socialConnection.id,
      platform: socialConnection.platform,
      status: socialConnection.status,
      handle: socialAccount.handle,
      displayName: socialAccount.displayName,
      avatarUrl: socialAccount.avatarUrl,
      followerCount: socialAccount.followerCount,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, brandId), ne(socialConnection.status, 'disconnected')))
    .orderBy(asc(socialConnection.createdAt))
}
