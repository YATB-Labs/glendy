// The auto replies page (docs/design/auto-replies.md): the brand's Instagram accounts. functions.ts is the adapter.
import { and, asc, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { socialAccount, socialConnection } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import type { ConnectionId } from '#/server/social/types'
import { commentAutoReplyEnabled } from './flag'

export const repliesOverviewInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
})

/** The brand's live Instagram connections. `not_found` while the flag is off, as if the feature didn't exist. */
export async function getRepliesOverview(actor: Actor, input: z.input<typeof repliesOverviewInput>) {
  if (!commentAutoReplyEnabled()) return { ok: false as const, error: 'not_found' as const }
  const { brandId } = repliesOverviewInput.parse(input)
  const brand = await ownedBrand(actor.userId, brandId)
  if (!brand) return { ok: false as const, error: 'not_found' as const }
  const accounts = await db
    .select({
      connectionId: socialConnection.id,
      status: socialConnection.status,
      handle: socialAccount.handle,
      avatarUrl: socialAccount.avatarUrl,
    })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.brandId, brand.id), eq(socialConnection.platform, 'instagram'), ne(socialConnection.status, 'disconnected')))
    .orderBy(asc(socialConnection.createdAt))
  return {
    ok: true as const,
    brand: { id: brand.id, name: brand.name },
    accounts: accounts.map((a) => ({ ...a, connectionId: a.connectionId as ConnectionId })),
  }
}

export type RepliesOverview = Extract<Awaited<ReturnType<typeof getRepliesOverview>>, { ok: true }>
