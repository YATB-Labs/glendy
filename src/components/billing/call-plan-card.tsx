import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { ActivePlan, type PortalFlow } from '#/components/billing/active-plan'
import { changeError } from '#/components/billing/change-error'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { CALL_PLAN_UNIT_CENTS } from '#/lib/billing'
import { manageCallPlan, raiseUnits, subscribeCallPlan } from '#/server/billing/functions'
import type { CallPlanView } from '#/server/billing/call-plan'

const UNIT_PRICE = `$${CALL_PLAN_UNIT_CENTS / 100}`

/** Subscribing goes to Stripe Checkout, and changes to the Stripe Customer Portal, except the ones it refuses (subscription-changes.ts). */
export function CallPlanCard({
  brandId,
  brandName,
  plan,
}: {
  brandId: string
  brandName: string
  plan: CallPlanView | null
}) {
  const { t } = useI18n()
  const startCheckout = useServerFn(subscribeCallPlan)
  const startPortal = useServerFn(manageCallPlan)
  const raise = useServerFn(raiseUnits)
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Both leave the page on success, so `pending` stays on until the browser navigates.
  async function subscribe() {
    setPending(true)
    setError(null)
    const result = await startCheckout({ data: { brandId } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError(t(result?.error === 'plan_unavailable' ? 'billing.cardUnavailable' : 'billing.cardCheckoutFailed'))
  }
  async function openPortal(flow?: PortalFlow) {
    setPending(true)
    setError(null)
    const result = await startPortal({ data: { brandId, flow } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.portalUrl)
    setPending(false)
    setError(t('billing.cardPortalFailed'))
  }

  async function addUnit(quantity: number) {
    setPending(true)
    setError(null)
    const result = await raise({ data: { brandId, quantity } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(t(changeError(result?.error)))
    setPending(false)
  }

  if (plan) {
    return (
      <ActivePlan
        brandName={brandName}
        plan={plan}
        portal={{ open: (flow) => void openPortal(flow), pending, error }}
        addUnit={plan.autoReplyAddon ? () => void addUnit(plan.quantity + 1) : null}
      />
    )
  }

  return (
    <section aria-labelledby="call-plan-heading" data-testid="call-plan-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <h2 id="call-plan-heading" className="text-lg font-semibold">
        {t('billing.planMonthly')}
      </h2>
      <p className="text-sm text-zinc-500">{t('billing.cardPrice', { price: UNIT_PRICE })}</p>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        <div className="sm:max-w-sm">
          <Button type="button" onClick={() => void subscribe()} disabled={pending}>
            {pending ? t('billing.cardOpening') : t('billing.cardSubscribe', { price: UNIT_PRICE })}
          </Button>
        </div>
        <FormError message={error} />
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
