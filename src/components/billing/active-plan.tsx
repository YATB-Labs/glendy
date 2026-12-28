import { UsageBar } from '#/components/billing/usage-bar'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { AUTO_REPLY_ADDON_CENTS, CALL_PLAN_UNIT_CENTS, CALLS_PER_PLAN_UNIT } from '#/lib/billing'
import type { CallPlanView } from '#/server/billing/call-plan'

const UNIT_DOLLARS = CALL_PLAN_UNIT_CENTS / 100
const ALERT = 'rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800'
const CHIP = 'rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700 tabular-nums'

/** A Stripe Customer Portal deep link: `update` opens the units change; omitted opens the portal home. */
export type PortalFlow = 'update'

/** Calls left this period lead, and the mascot reacts to how much is left. */
export function ActivePlan({
  brandName,
  plan,
  portal,
  addUnit,
}: {
  brandName: string
  /** Entitled (active or trialing, maybe canceling at period end, maybe blocked at its limit) or needing payment (`entitled: false`). */
  plan: CallPlanView
  portal: { open: (flow?: PortalFlow) => void; pending: boolean; error: string | null }
  /** Adds a unit on the saved card. Only for a plan with the auto-reply add-on, whose units the portal can't change. */
  addUnit: (() => void) | null
}) {
  const { t, locale } = useI18n()
  const formatCalls = (calls: number) => calls.toLocaleString(locale)
  const end = plan.currentPeriodEnd && new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(plan.currentPeriodEnd)
  const canceling = plan.entitled && plan.cancelAtPeriodEnd && !!end
  const pill = !plan.entitled
    ? { label: t('billing.planPastDue'), tone: 'bg-red-50 text-red-800' }
    : canceling
      ? { label: t('billing.planCancels', { date: end }), tone: 'bg-amber-50 text-amber-900' }
      : { label: t('billing.planActive'), tone: 'bg-brand-50 text-brand-700' }
  const left = Math.max(0, plan.limit - plan.used)
  const mood = plan.blocked || !plan.entitled ? 'error' : plan.used / plan.limit > 0.8 ? 'thinking' : 'happy'
  const addPrimary = plan.blocked
  const addCalls = addUnit ?? (() => portal.open('update'))
  const addLabel = addUnit ? t('billing.planAddUnitCalls', { price: `$${UNIT_DOLLARS}`, calls: formatCalls(CALLS_PER_PLAN_UNIT) }) : t('billing.planAddCalls')
  const monthly = plan.quantity * UNIT_DOLLARS + (plan.autoReplyAddon ? AUTO_REPLY_ADDON_CENTS / 100 : 0)
  const quietAdd = plan.entitled && !plan.blocked && !canceling

  return (
    <section aria-labelledby="call-plan-heading" data-testid="call-plan-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="call-plan-heading" className="text-lg font-semibold">
          {t('billing.planMonthly')}
        </h2>
        <span data-testid="call-plan-status" className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.tone}`}>
          {pill.label}
        </span>
      </div>

      <div className="mt-5 space-y-4">
        {plan.blocked && (
          <p data-testid="call-plan-blocked" role="alert" className={ALERT}>
            {t('billing.planBlocked', { brand: brandName, limit: formatCalls(plan.limit) })}
          </p>
        )}
        {!plan.entitled && (
          <p role="alert" className={ALERT}>
            {t('billing.planPaymentFailed')}
          </p>
        )}

        <div className="flex items-center gap-4">
          <GlendyMark size={56} mood={mood} />
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-4xl font-semibold tracking-tight text-zinc-900 tabular-nums">{formatCalls(left)}</span>
            <span className="text-base text-zinc-600">{t(plan.entitled ? 'billing.planCallsLeft' : 'billing.planCallsOnHold')}</span>
          </p>
        </div>

        {/* UsageBar has no size prop; the arbitrary variant thickens its track here. */}
        <div className="[&_[role=progressbar]]:h-4">
          <UsageBar used={plan.used} limit={plan.limit} label={t('billing.planUsageLabel')} full={plan.blocked} />
          <p data-testid="call-plan-usage" className="mt-1.5 text-xs text-zinc-500 tabular-nums">
            {t('billing.planUsage', { used: formatCalls(plan.used), limit: formatCalls(plan.limit) })}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <span className={CHIP}>{t('billing.planUnitCalls', { quantity: plan.quantity, calls: formatCalls(CALLS_PER_PLAN_UNIT) })}</span>
          <span className={CHIP}>{t('billing.planPerMonth', { amount: monthly.toLocaleString(locale) })}</span>
          {plan.entitled && end && <span className={CHIP}>{t(canceling ? 'billing.planEnds' : 'billing.planRenews', { date: end })}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-zinc-100 pt-4">
          {!plan.entitled ? (
            <Button type="button" size="sm" className="w-auto!" onClick={() => portal.open()} disabled={portal.pending}>
              {t('billing.planUpdatePayment')}
            </Button>
          ) : (
            <>
              {addPrimary && (
                <Button type="button" size="sm" className="w-auto!" onClick={addCalls} disabled={portal.pending}>
                  {addLabel}
                </Button>
              )}
              <Button
                type="button"
                variant={addPrimary ? 'secondary' : 'primary'}
                size="sm"
                className="w-auto!"
                onClick={() => portal.open()}
                disabled={portal.pending}
              >
                {t('billing.planManage')}
              </Button>
              {quietAdd && (
                <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={addCalls} disabled={portal.pending}>
                  {addLabel}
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
