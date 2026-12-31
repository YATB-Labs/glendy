// Allowing comment replies on an Instagram connection (docs/design/auto-replies.md, "Allow replies"): the separate
// consent for the comment and message permissions, and Try again for Meta's webhook subscription (subscription.ts).
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { CONNECT_FEATURES, type ConnectFeature } from '#/lib/connect'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { socialConnection } from '#/server/db/schema'
import { startReconnect } from '#/server/social/accounts'
import type { Actor } from '#/server/social/connect'
import { comboAvailable, connectionFeatures, grantedScopes, hasFeature, repliesAvailable } from '#/server/social/features'
import type { ConnectionId } from '#/server/social/types'
import { commentAutoReplyEnabledForUser } from './flag'
import { confirmRepliesSubscription } from './subscription'

export const repliesConnectionInput = z.object({ brandId: z.string().min(1), connectionId: z.string().min(1) })

/** The brand's live Instagram connection, if the actor owns the brand. */
async function instagramConnection(actor: Actor, input: z.infer<typeof repliesConnectionInput>) {
  if (!(await requireBrand(actor.userId, input.brandId))) return undefined
  return db
    .select({ id: socialConnection.id, platform: socialConnection.platform, status: socialConnection.status, scopes: socialConnection.scopes })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.id, input.connectionId),
        eq(socialConnection.brandId, input.brandId),
        eq(socialConnection.platform, 'instagram'),
        ne(socialConnection.status, 'disconnected'),
      ),
    )
    .get()
}

/** What "Allow replies" asks Meta for: exactly the connection's own features plus replies. Null when that selection has
 *  no configuration (or the flag is off): glendy never asks for a broader one, so the person picks under Accounts on /accounts. */
export function allowRepliesFeatures(own: readonly ConnectFeature[]) {
  const wanted = [...new Set([...own, 'replies' as const])]
  return comboAvailable('instagram', wanted) ? CONNECT_FEATURES.filter((f) => wanted.includes(f)) : null
}

/** Starts the consent for the comment and message permissions on an Instagram connection, keeping what it already
 *  has. The client sends the person to `authorizeUrl`; the callback returns to /replies. */
export async function allowReplies(actor: Actor, input: z.input<typeof repliesConnectionInput>) {
  const ids = repliesConnectionInput.parse(input)
  const enabled = await commentAutoReplyEnabledForUser(actor.userId)
  if (!repliesAvailable(enabled)) return { ok: false as const, error: 'not_found' as const }
  const connection = await instagramConnection(actor, ids)
  if (!connection) return { ok: false as const, error: 'not_found' as const }
  const own = (await connectionFeatures([{ connectionId: connection.id, platform: 'instagram', scopes: connection.scopes }])).get(connection.id)
  const features = allowRepliesFeatures(own ?? [])
  if (!features) return { ok: false as const, error: 'not_found' as const }
  return startReconnect(actor, { ...ids, returnTo: 'replies', features })
}

/** "Try again" for a subscription Meta didn't confirm. `not_found` unless replies are on and granted. */
export async function retryRepliesSubscription(
  actor: Actor,
  input: z.input<typeof repliesConnectionInput>,
): Promise<{ ok: true; confirmed: boolean } | { ok: false; error: 'not_found' }> {
  const ids = repliesConnectionInput.parse(input)
  if (!(await commentAutoReplyEnabledForUser(actor.userId))) return { ok: false, error: 'not_found' }
  const connection = await instagramConnection(actor, ids)
  if (
    !connection ||
    connection.status !== 'active' ||
    !hasFeature('instagram', 'replies', await grantedScopes({ connectionId: connection.id, platform: 'instagram', scopes: connection.scopes }))
  ) {
    return { ok: false, error: 'not_found' }
  }
  return { ok: true, confirmed: await confirmRepliesSubscription(connection.id as ConnectionId) }
}
