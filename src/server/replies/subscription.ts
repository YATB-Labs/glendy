// Meta's webhook subscription for an Instagram account with replies (docs/design/auto-replies.md, "Allow replies").
// Its own module because the connect callback calls it, and access.ts depends on the connect operations.
import { and, eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { socialAccount, socialConnection } from '#/server/db/schema'
import { grantedScopes, hasFeature } from '#/server/social/features'
import { metaSubscribeReplies } from '#/server/social/meta'
import { captureTokenRevoked, CONNECTION_OWNER } from '#/server/social/connections'
import { connectionAccessToken } from '#/server/social/tokens'
import { PlatformError, type ConnectionId } from '#/server/social/types'
import { commentAutoReplyEnabled } from './flag'

/**
 * Asks Meta to send the account's comments, messages and button taps (subscribed_apps), with the connection's own
 * token, and clears the marker the connect set (finishConnect) once Meta confirms. A failure leaves it set, so /replies
 * offers Try again; it never disconnects the account. Idempotent: with no marker there is nothing left to confirm, and a
 * clear only matches the marker this call read. True once confirmed.
 */
export async function confirmRepliesSubscription(connectionId: ConnectionId): Promise<boolean> {
  if (!commentAutoReplyEnabled()) return false
  const row = await db
    .select({
      igId: socialAccount.platformAccountId,
      status: socialConnection.status,
      scopes: socialConnection.scopes,
      pending: socialConnection.repliesSubscriptionPending,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.id, connectionId), eq(socialConnection.platform, 'instagram')))
    .get()
  if (!row || row.status !== 'active') return false
  if (!hasFeature('instagram', 'replies', await grantedScopes({ connectionId, platform: 'instagram', scopes: row.scopes }))) return false
  if (!row.pending) return true
  const token = await connectionAccessToken(connectionId)
  if (!token) return false
  try {
    if (!(await metaSubscribeReplies(token, row.igId))) return false
  } catch (error) {
    // Only the grant this call read: a reconnect meanwhile wrote a new token and marker, which this answer says nothing about.
    if (error instanceof PlatformError && error.kind === 'auth_invalid') {
      const revoked = await db
        .update(socialConnection)
        .set({ status: 'needs_reauth', statusChangedAt: new Date() })
        .where(
          and(
            eq(socialConnection.id, connectionId),
            eq(socialConnection.status, 'active'),
            eq(socialConnection.repliesSubscriptionPending, row.pending),
          ),
        )
        .returning(CONNECTION_OWNER)
      captureTokenRevoked(revoked)
    }
    console.error('Instagram replies subscription failed', error instanceof PlatformError ? { kind: error.kind, code: error.detail.code } : 'unknown')
    return false
  }
  // A newer connect may have set a newer marker meanwhile; it confirms itself.
  await db
    .update(socialConnection)
    .set({ repliesSubscriptionPending: null })
    .where(and(eq(socialConnection.id, connectionId), eq(socialConnection.repliesSubscriptionPending, row.pending)))
  return true
}

/** Where an Instagram connection stands for replies, derived on each read. */
export function repliesState(connection: { status: string; scopes: string; repliesSubscriptionPending: Date | null }) {
  if (connection.status !== 'active') return 'reconnect' as const
  if (!hasFeature('instagram', 'replies', connection.scopes.split(' '))) return 'off' as const
  return connection.repliesSubscriptionPending ? ('pending' as const) : ('on' as const)
}
