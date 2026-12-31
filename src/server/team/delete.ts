// Deleting a brand (docs/design/team-membership.md, "Deleting").
import { env, waitUntil } from 'cloudflare:workers'
import { and, eq, inArray, not, notExists, notInArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { ENTITLED_STATUSES, TERMINAL_STATUSES } from '#/lib/billing'
import { isTeamName } from '#/lib/team'
import { refreshCallPlan } from '#/server/billing/call-plan'
import { memberOf, requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { agentCallSubscription, brand } from '#/server/db/schema'
import { brandTokens, revokeTokens } from '#/server/social/accounts'

export const deleteBrandInput = z.object({
  /** Never defaults to the active brand, so nobody deletes one they didn't name. */
  brandId: z.string().min(1),
  /** The brand's name, typed by the person who deletes it. */
  confirmName: z.string(),
})

type DeleteBrandError = 'not_found' | 'forbidden' | 'name_mismatch' | 'active_subscription' | 'plan_unknown'

/** The brand's plans that Stripe can still charge for: all but those that ended and those that end with the period already paid for. */
const chargingPlans = (brandId: string) =>
  db
    .select({ one: sql`1` })
    .from(agentCallSubscription)
    .where(
      and(
        eq(agentCallSubscription.brandId, brandId),
        notInArray(agentCallSubscription.status, [...TERMINAL_STATUSES]),
        not(and(inArray(agentCallSubscription.status, [...ENTITLED_STATUSES]), eq(agentCallSubscription.cancelAtPeriodEnd, true))!),
      ),
    )

/**
 * Deletes a brand with everything in it, for its owners. There is no way back. Every table that belongs to a brand
 * cascades from it, so its scheduled posts, API access and invites end with this one statement. What Stripe charged stays.
 */
export async function deleteBrand(
  actor: { userId: string },
  input: z.input<typeof deleteBrandInput>,
): Promise<{ ok: true; brandId: string } | { ok: false; error: DeleteBrandError }> {
  const { brandId, confirmName } = deleteBrandInput.parse(input)
  const row = await requireBrand(actor.userId, brandId)
  if (!row) return { ok: false, error: 'not_found' }
  if (row.role !== 'owner') return { ok: false, error: 'forbidden' }
  if (!isTeamName(confirmName, row.name)) return { ok: false, error: 'name_mismatch' }
  // From Stripe, because a plan that was just resumed there can still look cancelled here.
  const plan = await refreshCallPlan(actor, { brandId })
  if (!plan.ok && plan.error === 'refresh_failed') return { ok: false, error: 'plan_unknown' }
  if (await chargingPlans(brandId).get()) return { ok: false, error: 'active_subscription' }

  // Before the delete, so that files are never left behind. It waits, and does nothing if the brand is still there.
  await env.BRAND_CLEANUP.create({ params: { brandId } })
  // The tokens go with the brand. Read last, so that another brand has little time to start depending on one.
  const tokens = await brandTokens(brandId)
  // Checks the name, the role and the plan again, since each can change after the checks above.
  const deleted = await db
    .delete(brand)
    .where(and(eq(brand.id, brandId), eq(brand.name, row.name), memberOf(actor.userId, ['owner']), notExists(chargingPlans(brandId))))
    .returning({ id: brand.id })
  if (!deleted.length) {
    const now = await requireBrand(actor.userId, brandId)
    if (!now) return { ok: false, error: 'not_found' }
    if (now.name !== row.name) return { ok: false, error: 'name_mismatch' }
    return { ok: false, error: (await chargingPlans(brandId).get()) ? 'active_subscription' : 'forbidden' }
  }
  waitUntil(revokeTokens(tokens))
  return { ok: true, brandId }
}
