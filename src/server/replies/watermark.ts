// Who may send auto replies without the "sent with glendy.ai" watermark (docs/design/auto-replies.md, "Watermark"):
// the rule editor, saving a rule and every send ask here, so a lapsed plan brings the watermark back at the next send.
import { eq } from 'drizzle-orm'
import { isCallPlanEntitled } from '#/server/billing/call-plan'
import { agentCallsEnabled } from '#/server/billing/flags'
import { db } from '#/server/db/client'
import { agentCallSubscription } from '#/server/db/schema'

/** A brand may turn the watermark off with an entitled call plan, or always while billing is off (self-hosted). */
export async function canRemoveReplyWatermark(brandId: string, nowMs = Date.now()): Promise<boolean> {
  if (!agentCallsEnabled()) return true
  const plans = await db
    .select({ status: agentCallSubscription.status, currentPeriodEnd: agentCallSubscription.currentPeriodEnd })
    .from(agentCallSubscription)
    .where(eq(agentCallSubscription.brandId, brandId))
  return plans.some((plan) => isCallPlanEntitled(plan, nowMs))
}
