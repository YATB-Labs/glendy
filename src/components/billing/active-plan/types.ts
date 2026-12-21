// Contract between the Monthly card and the three active-plan layouts under comparison (a, b, c on /billing?variant=).
import type { CallPlanView } from '#/server/billing/call-plan'

/** A Stripe Customer Portal deep link: `update` opens the units change; omitted opens the portal home. */
export type PortalFlow = 'update'

export type ActivePlanProps = {
  brandName: string
  /** Entitled (active or trialing, maybe canceling at period end, maybe blocked at its limit) or needing payment (`entitled: false`). */
  plan: CallPlanView
  portal: { open: (flow?: PortalFlow) => void; pending: boolean; error: string | null }
}
