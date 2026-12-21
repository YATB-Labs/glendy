import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import type { PortalFlow } from '#/components/billing/active-plan/types'
import { ActivePlanA } from '#/components/billing/active-plan/variant-a'
import { ActivePlanB } from '#/components/billing/active-plan/variant-b'
import { ActivePlanC } from '#/components/billing/active-plan/variant-c'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { CALL_PLAN_UNIT_CENTS } from '#/lib/billing'
import { manageCallPlan, subscribeCallPlan } from '#/server/billing/functions'
import type { CallPlanView } from '#/server/billing/call-plan'

const UNIT_PRICE = `$${CALL_PLAN_UNIT_CENTS / 100}`
const VARIANTS = { a: ActivePlanA, b: ActivePlanB, c: ActivePlanC }

/** Subscribing goes to Stripe Checkout; everything after it goes to the Stripe Customer Portal. */
export function CallPlanCard({
  brandId,
  brandName,
  plan,
  variant,
}: {
  brandId: string
  brandName: string
  plan: CallPlanView | null
  variant: keyof typeof VARIANTS
}) {
  const startCheckout = useServerFn(subscribeCallPlan)
  const startPortal = useServerFn(manageCallPlan)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Both leave the page on success, so `pending` stays on until the browser navigates.
  async function subscribe() {
    setPending(true)
    setError(null)
    const result = await startCheckout({ data: { brandId } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError(
      result?.error === 'plan_unavailable'
        ? "Monthly plans aren't available right now. Try again later."
        : "Checkout didn't open. Try again in a moment.",
    )
  }
  async function openPortal(flow?: PortalFlow) {
    setPending(true)
    setError(null)
    const result = await startPortal({ data: { brandId, flow } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.portalUrl)
    setPending(false)
    setError("Billing portal didn't open. Try again in a moment.")
  }

  if (plan) {
    const ActivePlan = VARIANTS[variant]
    return (
      <div data-testid="call-plan-card" className="mt-5">
        <ActivePlan brandName={brandName} plan={plan} portal={{ open: (flow) => void openPortal(flow), pending, error }} />
      </div>
    )
  }

  return (
    <section aria-labelledby="call-plan-heading" data-testid="call-plan-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <h2 id="call-plan-heading" className="text-lg font-semibold">
        Monthly
      </h2>
      <p className="text-sm text-zinc-500">{UNIT_PRICE}/mo per 1M MCP calls</p>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        <div className="sm:max-w-sm">
          <Button type="button" onClick={() => void subscribe()} disabled={pending}>
            {pending ? 'Opening checkout…' : `Subscribe · ${UNIT_PRICE}/mo per 1M calls`}
          </Button>
        </div>
        <FormError message={error} />
      </div>
    </section>
  )
}

export function CallPlanReturned({ entitled, brandName, slow }: { entitled: boolean; brandName: string; slow: boolean }) {
  return entitled ? (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
      <GlendyMark size={36} mood="happy" />
      <span className="font-medium">The monthly plan is on for {brandName}.</span>
    </div>
  ) : (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
      <GlendyMark size={36} mood="thinking" />
      <span>
        <span className="font-medium text-zinc-900">Turning on the monthly plan</span> ·{' '}
        {slow ? 'This is taking longer than usual. Refresh in a minute.' : 'Confirming with Stripe…'}
      </span>
    </div>
  )
}
