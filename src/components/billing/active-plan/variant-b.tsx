import type { ActivePlanProps } from './types'

export function ActivePlanB({ plan }: ActivePlanProps) {
  return <p data-testid="call-plan-usage">{plan.used} / {plan.limit} calls</p>
}
