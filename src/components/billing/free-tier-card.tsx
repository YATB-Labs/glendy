import { UsageBar } from '#/components/billing/usage-bar'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { CALLS_PER_PLAN_UNIT } from '#/lib/billing'
import type { FreeWeeklyUsage } from '#/server/billing/agent-calls'

/** `mascot` is off when the plan card below already shows one. */
export function FreeTierCard({ free, mascot }: { free: FreeWeeklyUsage; mascot: boolean }) {
  const exhausted = free.used >= free.limit
  const { t, locale } = useI18n()
  const formatCalls = (calls: number) => calls.toLocaleString(locale)
  const reset = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(free.resetsAt))
  return (
    <section aria-labelledby="free-tier-heading" data-testid="free-tier-card" className={`mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-3">
        {mascot && <GlendyMark size={44} mood={exhausted ? 'error' : 'idle'} />}
        <h2 id="free-tier-heading" className="text-lg font-semibold">
          {t('billing.freeTitle')}
        </h2>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {t('billing.freeAllowance', { limit: formatCalls(free.limit) })}
        </span>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        {exhausted && (
          <p data-testid="free-tier-blocked" role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {t('billing.freeUsedUp', { limit: formatCalls(free.limit), calls: formatCalls(CALLS_PER_PLAN_UNIT) })}
          </p>
        )}
        <div>
          <p data-testid="free-tier-usage" className="text-sm font-medium text-zinc-900 tabular-nums">
            {t('billing.freeUsage', { used: formatCalls(free.used), limit: formatCalls(free.limit) })}
          </p>
          <UsageBar used={free.used} limit={free.limit} label={t('billing.freeUsageLabel')} full={exhausted} />
          <p data-testid="free-tier-reset" className="mt-2 text-sm text-zinc-600">
            {t('billing.freeResets', { date: reset })}
          </p>
          <p className="mt-1 text-xs text-zinc-500">{t('billing.freeShared')}</p>
        </div>
      </div>
    </section>
  )
}
