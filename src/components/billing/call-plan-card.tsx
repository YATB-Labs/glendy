import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { ActivePlan } from '#/components/billing/active-plan'
import { useSubscribe } from '#/components/billing/use-subscribe'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { planMonthlyCents, SEAT_PRICE } from '#/lib/billing'
import { manageCallPlan } from '#/server/billing/functions'
import type { CallPlanView } from '#/server/billing/call-plan'

/** Subscribing goes to Stripe Checkout, and changes to the Stripe Customer Portal. `members` is how many people the plan is for. */
export function CallPlanCard({ brandId, plan, members }: { brandId: string; plan: CallPlanView | null; members: number }) {
  const { t, locale } = useI18n()
  const checkout = useSubscribe(brandId)
  const startPortal = useServerFn(manageCallPlan)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Leaves the page on success, so `pending` stays on until the browser navigates.
  async function openPortal() {
    setPending(true)
    setError(null)
    const result = await startPortal({ data: { brandId } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.portalUrl)
    setPending(false)
    setError(t(result?.error === 'payer_only' ? 'billing.cardPortalPayer' : 'billing.cardPortalFailed'))
  }

  if (plan) return <ActivePlan plan={plan} portal={{ open: () => void openPortal(), pending, error }} />

  return (
    <section aria-labelledby="call-plan-heading" data-testid="call-plan-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <h2 id="call-plan-heading" className="text-lg font-semibold">
        {t('billing.planMonthly')}
      </h2>
      <p className="text-sm text-zinc-500">{t('billing.cardSeatPrice', { price: SEAT_PRICE })}</p>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        <div className="sm:max-w-sm">
          <Button type="button" onClick={() => void checkout.subscribe()} disabled={checkout.pending}>
            {checkout.pending ? t('billing.cardOpening') : t('billing.cardSubscribeTeam', { count: members, total: `$${(planMonthlyCents(members) / 100).toLocaleString(locale)}` })}
          </Button>
        </div>
        <FormError message={checkout.error} />
      </div>
    </section>
  )
}

export function CallPlanReturned({ entitled, brandName, slow }: { entitled: boolean; brandName: string; slow: boolean }) {
  const { t } = useI18n()
  return entitled ? (
    <p role="status" className="mt-6 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700">
      {t('billing.returnedOn', { brand: brandName })}
    </p>
  ) : (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
      <GlendyMark size={36} mood="thinking" />
      <span>
        <span className="font-medium text-zinc-900">{t('billing.returnedTurningOn')}</span> ·{' '}
        {t(slow ? 'billing.returnedSlow' : 'billing.returnedConfirming')}
      </span>
    </div>
  )
}
