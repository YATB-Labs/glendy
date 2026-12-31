// Everyone in a brand with a plan has a paid seat: brand_member is the seat table, and Stripe's quantity is its row count.
// Being in the brand is what gives someone unlimited MCP calls there, so there is nothing to assign. Someone who joins or
// leaves changes the count, and syncSeats brings Stripe in line. It always sends the whole count, never +1 or -1, so a
// retry or two people joining at once end at the same number.
import { and, count, eq, inArray, sql } from 'drizzle-orm'
import { ENTITLED_STATUSES, LIVE_STATUSES, planMonthlyCents, SEAT_PRICE_CENTS } from '#/lib/billing'
import { db } from '#/server/db/client'
import { agentCallSubscription, brandMember } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import type { AgentCallsActor } from './agent-calls'
import { getCallPlan, syncCallPlanSubscription } from './call-plan'
import { billingEnabled } from './flags'
import { callPlanItem, getSubscription, paymentRefused, updateSubscription } from './stripe'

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
    const items = [{ id: item.id, quantity: members }]
    // Someone who joins is charged for at once, for the rest of the period. Stripe's default puts the rest on the next bill:
    // the credit for someone who leaves, and a past due plan, which a small paid invoice would turn active with its real
    // one unpaid.
    const charge = members > (item.quantity ?? 0) && (ENTITLED_STATUSES as readonly string[]).includes(sub.status)
    try {
      await updateSubscription(sub.id, charge ? { items, proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' } : { items })
    } catch (error) {
      if (!charge || !paymentRefused(error)) throw error
      // They have joined already, so the seat is added and its days go on the next bill. Trying the card again every few
      // minutes, or putting the whole team past due over one seat, would be worse.
      await updateSubscription(sub.id, { items })
    }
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

export type SeatPlan = {
  members: number
  monthlyCents: number
  /** What one more person costs now, for the rest of the period and before discounts. */
  joinCents: number
  /** Null for a plan that is set to end. */
  renewsAt: Date | null
}

/** What the brand pays now, so the app can say what one more or one fewer person changes. Null when that changes nothing, or for someone who can't manage billing. */
export async function getSeatPlan(actor: AgentCallsActor, input: { brandId: string }): Promise<SeatPlan | null> {
  const result = await getCallPlan(actor, input)
  if (!result.ok || !result.plan?.entitled || !result.plan.billedPerMember) return null
  const { members, plan } = result
  const [start, end] = [plan.currentPeriodStart?.getTime() ?? 0, plan.currentPeriodEnd?.getTime() ?? 0]
  const left = end > start ? Math.min(Math.max((end - Date.now()) / (end - start), 0), 1) : 1
  return { members, monthlyCents: planMonthlyCents(members, plan.autoReplyAddon), joinCents: Math.round(SEAT_PRICE_CENTS * left), renewsAt: plan.cancelAtPeriodEnd ? null : plan.currentPeriodEnd }
}
