// Everyone in a brand with a plan has a paid seat: brand_member is the seat table, and Stripe's quantity is its row count.
// Being in the brand is what gives someone unlimited MCP calls there, so there is nothing to assign. Someone who joins or
// leaves changes the count, and syncSeats brings Stripe in line. It always sends the whole count, never +1 or -1, so a
// retry or two people joining at once end at the same number.
import { and, count, eq, inArray, sql } from 'drizzle-orm'
import { LIVE_STATUSES, planMonthlyCents } from '#/lib/billing'
import { db } from '#/server/db/client'
import { agentCallSubscription, brandMember } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import type { AgentCallsActor } from './agent-calls'
import { getCallPlan, syncCallPlanSubscription } from './call-plan'
import { billingEnabled } from './flags'
import { callPlanItem, getSubscription, updateSubscription } from './stripe'

export async function memberCount(brandId: string): Promise<number> {
  const row = await db.select({ n: count() }).from(brandMember).where(eq(brandMember.brandId, brandId)).get()
  return row?.n ?? 0
}

/** Plans billed per member whose saved quantity is not the brand's member count. A deleted brand has no members and nothing to sync. Plans sold per 100,000 calls wait for scripts/backfill-seats.ts. */
const drifted = (brandId?: string) =>
  db
    .select({ id: agentCallSubscription.stripeSubscriptionId, brandId: agentCallSubscription.brandId })
    .from(agentCallSubscription)
    .where(
      and(
        brandId === undefined ? undefined : eq(agentCallSubscription.brandId, brandId),
        eq(agentCallSubscription.billedPerMember, true),
        inArray(agentCallSubscription.status, [...LIVE_STATUSES]),
        sql`(SELECT count(*) FROM ${brandMember} WHERE ${brandMember.brandId} = ${agentCallSubscription.brandId}) NOT IN (0, ${agentCallSubscription.quantity})`,
      ),
    )

async function setQuantity(subscriptionId: string, brandId: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const syncedAtMs = Date.now()
    const sub = await getSubscription(subscriptionId)
    const members = await memberCount(brandId)
    const item = callPlanItem(sub)
    const live = (LIVE_STATUSES as readonly string[]).includes(sub.status)
    if (!live || !members || !item || item.quantity === members) {
      if (await syncCallPlanSubscription(sub, { syncedAtMs })) return
      throw new Error('The subscription was not saved')
    }
    // Stripe's default proration: who joins or leaves mid-period is settled on the next bill.
    await updateSubscription(sub.id, { items: [{ id: item.id, quantity: members }] })
  }
  throw new Error('The quantity kept changing')
}

/** Sets the quantity of the brand's plan to its member count. Never throws: joining or leaving must not depend on Stripe, and the cron tries again. */
export async function syncSeats(brandId?: string): Promise<void> {
  if (!billingEnabled()) return
  try {
    for (const plan of await drifted(brandId)) await setQuantity(plan.id, plan.brandId).catch((error) => report(plan.brandId, error))
  } catch (error) {
    report(brandId, error)
  }
}

function report(brandId: string | undefined, error: unknown) {
  console.error('Seat sync failed', { brandId, error: String(error) })
  captureServerException(error, 'worker')
}

/** Every brand whose plan is out of line, such as after Stripe did not answer. */
export const syncDriftedSeats = () => syncSeats()

export type SeatPlan = { members: number; monthlyCents: number; renewsAt: Date | null }

/** What the brand pays now, so the app can say what one more or one fewer person changes. Null when that changes nothing, or for someone who can't manage billing. */
export async function getSeatPlan(actor: AgentCallsActor, input: { brandId: string }): Promise<SeatPlan | null> {
  const result = await getCallPlan(actor, input)
  if (!result.ok || !result.plan?.entitled || !result.plan.billedPerMember) return null
  const { members, plan } = result
  return { members, monthlyCents: planMonthlyCents(members, plan.autoReplyAddon), renewsAt: plan.cancelAtPeriodEnd ? null : plan.currentPeriodEnd }
}
