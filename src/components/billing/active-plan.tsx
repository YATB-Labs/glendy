import { Link } from '@tanstack/react-router'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { planMonthlyCents } from '#/lib/billing'
import type { CallPlanView } from '#/server/billing/call-plan'

const CHIP = 'rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700 tabular-nums'

export function ActivePlan({
  plan,
  portal,
}: {
  /** Entitled (active or trialing, maybe canceling at period end) or needing payment (`entitled: false`). */
  plan: CallPlanView
  portal: { open: () => void; pending: boolean; error: string | null }
}) {
  const { t, locale } = useI18n()
  const end = plan.currentPeriodEnd && new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(plan.currentPeriodEnd)
  const canceling = plan.entitled && plan.cancelAtPeriodEnd && !!end
  const pill = !plan.entitled
    ? { label: t('billing.planPastDue'), tone: 'bg-red-50 text-red-800' }
    : canceling
      ? { label: t('billing.planCancels', { date: end }), tone: 'bg-amber-50 text-amber-900' }
      : { label: t('billing.planActive'), tone: 'bg-brand-50 text-brand-700' }
  const monthly = planMonthlyCents(plan.seats, plan.autoReplyAddon) / 100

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
        {!plan.entitled && (
          <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {t('billing.planPaymentFailed')}
          </p>
        )}

        <div className="flex items-center gap-4">
          <GlendyMark size={56} mood={plan.entitled ? 'happy' : 'error'} />
          <div>
            <p className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">{t(plan.entitled ? 'billing.planUnlimited' : 'billing.planUnlimitedOnHold')}</p>
            <p data-testid="call-plan-calls" className="mt-1 text-sm text-zinc-500 tabular-nums">
              {t('billing.planPeriodCalls', { count: plan.callsThisPeriod, calls: plan.callsThisPeriod.toLocaleString(locale) })}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {plan.billedPerMember && (
            <span data-testid="call-plan-seats" className={CHIP}>
              {t('billing.planSeats', { count: plan.seats })}
            </span>
          )}
          <span className={CHIP}>{t('billing.planPerMonth', { amount: monthly.toLocaleString(locale) })}</span>
          {plan.entitled && end && <span className={CHIP}>{t(canceling ? 'billing.planEnds' : 'billing.planRenews', { date: end })}</span>}
        </div>

        {plan.billedPerMember && (
          <p className="text-sm text-zinc-600">
            {t('billing.planTeamHint')}{' '}
            <Link to="/team" className="font-medium text-brand-700 underline-offset-2 hover:underline">
              {t('billing.planTeam')}
            </Link>
          </p>
        )}

        <div className="border-t border-zinc-100 pt-4">
          <Button type="button" size="sm" className="w-auto!" onClick={portal.open} disabled={portal.pending}>
            {t(plan.entitled ? 'billing.planManage' : 'billing.planUpdatePayment')}
          </Button>
        </div>
        <FormError message={portal.error} />
      </div>
    </section>
  )
}
