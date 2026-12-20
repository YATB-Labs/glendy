// The Unlimited plan on /billing: $20/month per brand, subscribe, cancel or resume at period end, and the Stripe portal.
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { shortDollars, UNLIMITED_PRICE_CENTS } from '#/lib/billing'
import { manageUnlimited, subscribeUnlimited, toggleUnlimitedCancel } from '#/server/billing/functions'
import type { UnlimitedPlanView } from '#/server/billing/unlimited'

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const PRICE = `${shortDollars(UNLIMITED_PRICE_CENTS)}/month`

export function UnlimitedCard({ brandId, plan }: { brandId: string; plan: UnlimitedPlanView | null }) {
  const router = useRouter()
  const startCheckout = useServerFn(subscribeUnlimited)
  const updateCancel = useServerFn(toggleUnlimitedCancel)
  const startPortal = useServerFn(manageUnlimited)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run<T extends { ok: boolean }>(call: () => Promise<T>, onOk: (result: T) => unknown, failure: string) {
    setPending(true)
    setError(null)
    const result = await call().catch(() => null)
    if (result?.ok) return onOk(result)
    setPending(false)
    setError(failure)
  }

  const subscribe = () =>
    run(
      () => startCheckout({ data: { brandId } }),
      (r) => r.ok && window.location.assign(r.checkoutUrl),
      "Checkout didn't open. Try again in a moment.",
    )
  const toggleCancel = (cancelAtPeriodEnd: boolean) =>
    run(
      () => updateCancel({ data: { brandId, cancelAtPeriodEnd } }),
      async () => {
        await router.invalidate()
        setPending(false)
      },
      "Couldn't update your plan. Try again in a moment.",
    )
  const portal = () =>
    run(
      () => startPortal({ data: { brandId } }),
      (r) => r.ok && window.location.assign(r.portalUrl),
      "Billing portal didn't open. Try again in a moment.",
    )

  const active = plan?.entitled ? plan : null
  const pill = active
    ? active.cancelAtPeriodEnd && active.currentPeriodEnd
      ? { label: `Cancels ${dateFmt.format(active.currentPeriodEnd)}`, tone: 'bg-amber-50 text-amber-900' }
      : { label: 'Active', tone: 'bg-brand-50 text-brand-700' }
    : plan
      ? { label: 'Past due', tone: 'bg-red-50 text-red-800' }
      : null

  return (
    <section aria-labelledby="unlimited-heading" data-testid="unlimited-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="unlimited-heading" className="text-lg font-semibold">
              Unlimited
            </h2>
            {pill && (
              <span data-testid="unlimited-status" className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.tone}`}>
                {pill.label}
              </span>
            )}
          </div>
          <p className="text-sm text-zinc-500">{PRICE} per brand · Unlimited external agent calls</p>
        </div>
        <p
          aria-hidden
          className={`font-display text-5xl leading-none font-bold ${active ? 'text-brand-600' : 'text-zinc-300'} motion-safe:transition-transform motion-safe:duration-500 motion-safe:hover:rotate-180`}
        >
          ∞
        </p>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        {active ? (
          <>
            {active.currentPeriodEnd && (
              <p className="text-sm text-zinc-700">
                {active.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {dateFmt.format(active.currentPeriodEnd)}
                {active.cancelAtPeriodEnd && ' · Prepaid calls take over after that'}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2.5">
              {active.cancelAtPeriodEnd ? (
                <Button type="button" size="sm" className="w-auto!" onClick={() => toggleCancel(false)} disabled={pending}>
                  Keep Unlimited
                </Button>
              ) : (
                <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => toggleCancel(true)} disabled={pending}>
                  Cancel plan
                </Button>
              )}
              <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={portal} disabled={pending}>
                Manage subscription
              </Button>
            </div>
          </>
        ) : plan ? (
          <>
            <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
              The last payment failed. Update your card to turn Unlimited back on. Prepaid calls are used meanwhile.
            </p>
            <div className="sm:max-w-sm">
              <Button type="button" onClick={portal} disabled={pending}>
                {pending ? 'Opening…' : 'Update payment'}
              </Button>
            </div>
          </>
        ) : (
          <div className="sm:max-w-sm">
            <Button type="button" onClick={subscribe} disabled={pending}>
              {pending ? 'Opening checkout…' : `Go Unlimited · ${PRICE}`}
            </Button>
          </div>
        )}
        <FormError message={error} />
      </div>
    </section>
  )
}

/** Banner after Stripe Checkout sends the creator back with `?unlimited=success`. */
export function UnlimitedReturned({ entitled, brandName, slow }: { entitled: boolean; brandName: string; slow: boolean }) {
  return entitled ? (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
      <GlendyMark size={36} mood="happy" />
      <span className="font-medium">Unlimited is on for {brandName}.</span>
    </div>
  ) : (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
      <GlendyMark size={36} mood="thinking" />
      <span>
        <span className="font-medium text-zinc-900">Turning on Unlimited</span> ·{' '}
        {slow ? 'This is taking longer than usual. Refresh in a minute.' : 'Confirming with Stripe…'}
      </span>
    </div>
  )
}
