import { UsageBar } from '#/components/billing/usage-bar'
import { Button, CARD, FormError } from '#/components/ui'
import { CALL_PLAN_UNIT_CENTS, formatCalls } from '#/lib/billing'
import type { ActivePlanProps } from './types'

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const UNIT_DOLLARS = CALL_PLAN_UNIT_CENTS / 100
const ALERT = 'rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800'

/** Summary: one calm card, close to the pre-portal layout. */
export function ActivePlanA({ brandName, plan, portal }: ActivePlanProps) {
  const end = plan.currentPeriodEnd && dateFmt.format(plan.currentPeriodEnd)
  const canceling = plan.entitled && plan.cancelAtPeriodEnd && !!end
  const pill = !plan.entitled
    ? { label: 'Past due', tone: 'bg-red-50 text-red-800' }
    : canceling
      ? { label: `Cancels ${end}`, tone: 'bg-amber-50 text-amber-900' }
      : { label: 'Active', tone: 'bg-brand-50 text-brand-700' }
  const price = `${plan.quantity} × $${UNIT_DOLLARS} = $${(plan.quantity * UNIT_DOLLARS).toLocaleString('en-US')}/mo`
  const dateLabel = plan.entitled && end ? `${canceling ? 'Ends' : 'Renews'} ${end} · ` : ''
  const quietAdd = plan.entitled && !plan.blocked && !canceling

  return (
    <section aria-labelledby="call-plan-heading" data-testid="call-plan-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="call-plan-heading" className="text-lg font-semibold">
          Monthly
        </h2>
        <span data-testid="call-plan-status" className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.tone}`}>
          {pill.label}
        </span>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        {plan.blocked && (
          <p data-testid="call-plan-blocked" role="alert" className={ALERT}>
            {brandName} used all {formatCalls(plan.limit)} calls this period. Add calls to keep going.
          </p>
        )}
        {!plan.entitled && (
          <p role="alert" className={ALERT}>
            The last payment failed. Update your payment method to turn the plan back on. Free weekly calls apply meanwhile.
          </p>
        )}
        <div>
          <p data-testid="call-plan-usage" className="text-sm font-medium text-zinc-900 tabular-nums">
            {formatCalls(plan.used)} / {formatCalls(plan.limit)} calls
          </p>
          <UsageBar used={plan.used} limit={plan.limit} label="Calls used this period" full={plan.blocked} />
          <p className="mt-2 text-sm text-zinc-600 tabular-nums">
            {dateLabel}
            {price}
            {canceling && ' · Free weekly calls apply after that'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!plan.entitled ? (
            <Button type="button" size="sm" className="w-auto!" onClick={() => portal.open()} disabled={portal.pending}>
              Update payment
            </Button>
          ) : (
            <>
              {plan.blocked && (
                <Button type="button" size="sm" className="w-auto!" onClick={() => portal.open('update')} disabled={portal.pending}>
                  Add calls
                </Button>
              )}
              <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => portal.open()} disabled={portal.pending}>
                Manage subscription
              </Button>
              {quietAdd && (
                <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => portal.open('update')} disabled={portal.pending}>
                  Add calls
                </Button>
              )}
            </>
          )}
        </div>
        <FormError message={portal.error} />
      </div>
    </section>
  )
}
