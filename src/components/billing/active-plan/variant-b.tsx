import type { ReactNode } from 'react'
import { UsageBar } from '#/components/billing/usage-bar'
import { Button, CARD, FormError } from '#/components/ui'
import { CALL_PLAN_UNIT_CENTS, formatCalls } from '#/lib/billing'
import type { ActivePlanProps } from './types'

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const UNIT_DOLLARS = CALL_PLAN_UNIT_CENTS / 100
const TONES = { neutral: 'bg-zinc-50 text-zinc-900', ending: 'bg-amber-50 text-amber-900', alert: 'bg-red-50 text-red-800' }

function Tile({ label, tone, children }: { label: string; tone: keyof typeof TONES; children: ReactNode }) {
  return (
    <div className={`rounded-2xl p-4 ${TONES[tone]}`}>
      <p className="text-xs font-medium tracking-wide uppercase opacity-70">{label}</p>
      <div className="mt-1.5">{children}</div>
    </div>
  )
}

/** Tiles: period usage, plan size, and the next date, each in its own tile; state tints the tile it concerns. */
export function ActivePlanB({ brandName, plan, portal }: ActivePlanProps) {
  const end = plan.currentPeriodEnd && dateFmt.format(plan.currentPeriodEnd)
  const canceling = plan.entitled && plan.cancelAtPeriodEnd && !!end
  const pill = !plan.entitled
    ? { label: 'Past due', tone: 'bg-red-50 text-red-800' }
    : canceling
      ? { label: `Cancels ${end}`, tone: 'bg-amber-50 text-amber-900' }
      : { label: 'Active', tone: 'bg-brand-50 text-brand-700' }
  const showAdd = plan.entitled && (plan.blocked || !canceling)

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

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Tile label="This period" tone={plan.blocked ? 'alert' : 'neutral'}>
          <p data-testid="call-plan-usage" className="text-sm font-semibold tabular-nums">
            {formatCalls(plan.used)} / {formatCalls(plan.limit)} calls
          </p>
          <UsageBar used={plan.used} limit={plan.limit} label="Calls used this period" full={plan.blocked} />
          {plan.blocked && (
            <p data-testid="call-plan-blocked" role="alert" className="mt-2 text-sm font-medium">
              {brandName} used every call this period.
            </p>
          )}
        </Tile>
        <Tile label="Plan" tone={plan.entitled ? 'neutral' : 'alert'}>
          <p className="text-sm font-semibold tabular-nums">{plan.quantity} × 1M calls</p>
          <p className="text-sm tabular-nums opacity-80">${(plan.quantity * UNIT_DOLLARS).toLocaleString('en-US')}/mo</p>
          {!plan.entitled && (
            <p role="alert" className="mt-2 text-sm font-medium">
              The last payment failed. Free weekly calls apply meanwhile.
            </p>
          )}
        </Tile>
        <Tile label={!plan.entitled ? 'Period ends' : canceling ? 'Ends' : 'Renews'} tone={canceling ? 'ending' : 'neutral'}>
          <p className="text-sm font-semibold tabular-nums">{end ?? 'Not set'}</p>
          {canceling && <p className="mt-2 text-sm">Free weekly calls apply after that.</p>}
        </Tile>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        {!plan.entitled ? (
          <Button type="button" size="sm" className="w-auto!" onClick={() => portal.open()} disabled={portal.pending}>
            Update payment
          </Button>
        ) : (
          <>
            {showAdd && (
              <Button type="button" size="sm" className="w-auto!" onClick={() => portal.open('update')} disabled={portal.pending}>
                Add calls
              </Button>
            )}
            <Button
              type="button"
              variant={showAdd ? 'secondary' : 'primary'}
              size="sm"
              className="w-auto!"
              onClick={() => portal.open()}
              disabled={portal.pending}
            >
              Manage subscription
            </Button>
          </>
        )}
      </div>
      <div className="mt-4 empty:hidden">
        <FormError message={portal.error} />
      </div>
    </section>
  )
}
