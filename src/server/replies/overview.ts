// The auto replies page (docs/design/auto-replies.md): the brand's Instagram accounts. functions.ts is the adapter.
import { and, asc, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { socialAccount, socialConnection } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { keptFeatures } from '#/server/social/accounts'
import { accessOf, comboAvailable, connectionFeatures, effectiveScopes } from '#/server/social/features'
import type { ConnectionId } from '#/server/social/types'
import { accountAvatarUrl } from '#/server/sync/avatars'
import { allowRepliesFeatures } from './access'
import { commentAutoReplyEnabledForUser } from './flag'
import { brandRules } from './rules'
import { canManage } from '#/lib/team'
import { repliesState } from './subscription'
import { canRemoveReplyWatermark } from './watermark'

export const repliesOverviewInput = z.object({
  /** Defaults to the actor's active brand. */
  brandId: z.string().min(1).optional(),
})

/** The brand's live Instagram connections, each with its replies state, what "Allow replies" asks for, and whether
 *  Reconnect can ask for its own selection again. `not_found` while the flag is off, as if the feature didn't exist. */
export async function getRepliesOverview(actor: Actor, input: z.input<typeof repliesOverviewInput>) {
  if (!(await commentAutoReplyEnabledForUser(actor.userId))) return { ok: false as const, error: 'not_found' as const }
  const { brandId } = repliesOverviewInput.parse(input)
  const brand = await ownedBrand(actor, brandId)
  if (!brand) return { ok: false as const, error: 'not_found' as const }
  const accounts = await db
    .select({
      connectionId: socialConnection.id,
      accountId: socialAccount.id,
      status: socialConnection.status,
      scopes: socialConnection.scopes,
      repliesSubscriptionPending: socialConnection.repliesSubscriptionPending,
      handle: socialAccount.handle,
      avatarKey: socialAccount.avatarKey,
      avatarUpdatedAt: socialAccount.avatarUpdatedAt,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, brand.id), eq(socialConnection.platform, 'instagram'), ne(socialConnection.status, 'disconnected')))
    .orderBy(asc(socialConnection.createdAt))
  const [featuresOf, rules, canRemoveWatermark] = await Promise.all([
    connectionFeatures(accounts.map((a) => ({ ...a, platform: 'instagram' as const }))),
    brandRules(brand.id),
    canRemoveReplyWatermark(brand.id),
  ])
  return {
    ok: true as const,
    brand: { id: brand.id, name: brand.name },
    /** Whether the brand's rules may go out without the watermark: the auto-reply add-on, or billing off. */
    canRemoveWatermark,
    /** Whether the actor may buy that add-on. */
    canManageBilling: canManage(brand.role),
    accounts: accounts.map(({ scopes, repliesSubscriptionPending, ...a }) => {
      const features = featuresOf.get(a.connectionId) ?? []
      return {
        connectionId: a.connectionId as ConnectionId,
        handle: a.handle,
        avatarUrl: accountAvatarUrl(a.accountId, a.avatarKey, a.avatarUpdatedAt),
        replies: repliesState({ status: a.status, scopes: effectiveScopes('instagram', scopes.split(' '), features).join(' '), repliesSubscriptionPending }),
        /** Whether the person asked for replies: a grant without them reads "off" either way. */
        askedForReplies: features.includes('replies'),
        allowFeatures: allowRepliesFeatures(features),
        /** Replies' switch on the account (accessOf), for an active connection: `off` turns on without asking Meta. */
        access: a.status === 'active' ? (accessOf('instagram', features, scopes.split(' ')).find((x) => x.feature === 'replies') ?? null) : null,
        reconnectable: comboAvailable('instagram', keptFeatures('instagram', features)),
        rules: rules.filter((r) => r.connectionId === a.connectionId),
      }
    }),
  }
}

export type RepliesOverview = Extract<Awaited<ReturnType<typeof getRepliesOverview>>, { ok: true }>
