// Dec 16 BYOM subscription UI, rendered on /billing only when BYOM_ENABLED is on.
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError } from '#/components/ui'
import { BYOM_INTERVALS, BYOM_PRICE_CENTS, shortDollars, type ByomInterval } from '#/lib/billing'
import { openByomPortal, subscribeByom, toggleByomCancel } from '#/server/billing/functions'
import type { ByomSubscriptionView } from '#/server/billing/subscription'

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const PILL =
  'h-9 min-w-14 rounded-full border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-200 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'

export function ByomReturned({ entitled, slow }: { entitled: boolean; slow: boolean }) {
  if (entitled) {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
        <GlendyMark size={36} mood="happy" />
        <span className="font-medium">BYOM is active. Your external agent calls are unlimited.</span>
      </div>
    )
  }
  return (
    <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
      <GlendyMark size={36} mood="thinking" />
      <span>
        <span className="font-medium text-zinc-900">Activating BYOM</span> ·{' '}
        {slow ? 'Paid. This is taking longer than usual — refresh in a minute.' : 'Confirming with Stripe…'}
      </span>
    </div>
  )
}

export function ByomCard({ subscription }: { subscription: ByomSubscriptionView | null }) {
  const router = useRouter()
  const startCheckout = useServerFn(subscribeByom)
  const updateCancel = useServerFn(toggleByomCancel)
  const startPortal = useServerFn(openByomPortal)
  const [interval, setInterval] = useState<ByomInterval>('month')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const priceLabel = (iv: ByomInterval) => `${shortDollars(BYOM_PRICE_CENTS[iv])}/${iv === 'month' ? 'month' : 'year'}`

  async function subscribe() {
    setPending(true)
    setError(null)
    const result = await startCheckout({ data: { interval } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError(result && !result.ok && result.error === 'already_subscribed' ? 'You already have a BYOM plan.' : "Checkout didn't open. Try again in a moment.")
  }

  async function onToggleCancel(cancelAtPeriodEnd: boolean) {
    setPending(true)
    setError(null)
    const result = await updateCancel({ data: { cancelAtPeriodEnd } }).catch(() => null)
    setPending(false)
    if (result?.ok) return router.invalidate()
    setError("Couldn't update your plan right now. Try again in a moment.")
  }

  async function onPortal() {
    setPending(true)
    setError(null)
    const result = await startPortal().catch(() => null)
    if (result?.ok) return window.location.assign(result.portalUrl)
    setPending(false)
    setError("Billing portal didn't open. Try again in a moment.")
  }

  return (
    <section aria-labelledby="byom-heading" data-testid="byom-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="byom-heading" className="text-lg font-semibold">
            Bring your own model
          </h2>
          <p className="text-sm text-zinc-500">Unlimited external agent calls with your own agent</p>
        </div>
        {subscription?.entitled && (
          <span
            data-testid="byom-status-pill"
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              subscription.cancelAtPeriodEnd ? 'bg-amber-50 text-amber-900' : 'bg-brand-50 text-brand-700'
            }`}
          >
            {subscription.cancelAtPeriodEnd ? 'Canceling' : 'Active'}
          </span>
        )}
        {subscription && !subscription.entitled && (
          <span data-testid="byom-status-pill" className="rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-800">
            Payment needed
          </span>
        )}
      </div>

      {subscription?.entitled ? (
        <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
          <p className="text-sm text-zinc-700">
            <span className="font-semibold text-zinc-900">{priceLabel(subscription.interval)}</span>
            {subscription.currentPeriodEnd && (
              <>
                {' · '}
                {subscription.cancelAtPeriodEnd ? 'Ends ' : 'Renews '}
                {dateFmt.format(subscription.currentPeriodEnd)}
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {subscription.cancelAtPeriodEnd ? (
              <Button type="button" size="sm" className="w-auto!" onClick={() => onToggleCancel(false)} disabled={pending}>
                {pending ? 'Updating…' : 'Keep plan'}
              </Button>
            ) : (
              <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => onToggleCancel(true)} disabled={pending}>
                {pending ? 'Updating…' : 'Cancel plan'}
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={onPortal} disabled={pending}>
              Manage billing
            </Button>
          </div>
          <FormError message={error} />
        </div>
      ) : subscription ? (
        <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
          <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
            Your last BYOM payment failed, so unlimited external agent calls are paused. Update your payment method to restore access.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button" onClick={onPortal} disabled={pending}>
              {pending ? 'Opening portal…' : 'Update payment'}
            </Button>
          </div>
          <FormError message={error} />
        </div>
      ) : (
        <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            {BYOM_INTERVALS.map((iv) => (
              <button
                key={iv}
                type="button"
                aria-pressed={interval === iv}
                onClick={() => {
                  setInterval(iv)
                  setError(null)
                }}
                className={PILL}
              >
                {priceLabel(iv)}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:max-w-xs">
            <Button type="button" onClick={subscribe} disabled={pending}>
              {pending ? 'Opening checkout…' : `Subscribe · ${priceLabel(interval)}`}
            </Button>
            <FormError message={error} />
          </div>
        </div>
      )}
    </section>
  )
}
