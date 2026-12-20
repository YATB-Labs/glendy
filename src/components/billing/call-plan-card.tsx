// The monthly call plan on /billing: $20/month per 1M MCP calls, a quantity picker to subscribe or add units, current
// usage against the limit, cancel or resume at period end, and the Stripe portal.
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, INPUT } from '#/components/ui'
import { CALL_PLAN_UNIT_CENTS, formatCalls, MAX_PLAN_QUANTITY, MIN_CALL_PACK_CENTS, shortDollars } from '#/lib/billing'
import { changeCallPlanQuantity, manageCallPlan, subscribeCallPlan, toggleCallPlanCancel } from '#/server/billing/functions'
import type { CallPlanView } from '#/server/billing/call-plan'

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const UNIT_PRICE = `$${CALL_PLAN_UNIT_CENTS / 100}`
const monthly = (units: number) => `$${(units * (CALL_PLAN_UNIT_CENTS / 100)).toLocaleString('en-US')}/mo`
const parseUnits = (draft: string) => {
  const n = Number(draft)
  return Number.isInteger(n) && n >= 1 && n <= MAX_PLAN_QUANTITY ? n : null
}

/** A −/number/+ stepper for whole units of 1M calls. The number can be typed, so any positive integer works. */
function UnitsStepper({ draft, onChange, disabled }: { draft: string; onChange: (draft: string) => void; disabled: boolean }) {
  const units = parseUnits(draft)
  const step = (by: number) => onChange(String(Math.min(MAX_PLAN_QUANTITY, Math.max(1, (units ?? 1) + by))))
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="secondary" size="sm" className="w-auto!" aria-label="Fewer units" disabled={disabled || (units ?? 1) <= 1} onClick={() => step(-1)}>
        −
      </Button>
      <div className="w-28">
        <input
          aria-label="Units of 1M calls"
          inputMode="numeric"
          value={draft}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 7))}
          className={`${INPUT} text-center font-semibold tabular-nums`}
        />
      </div>
      <Button type="button" variant="secondary" size="sm" className="w-auto!" aria-label="More units" disabled={disabled || (units ?? 0) >= MAX_PLAN_QUANTITY} onClick={() => step(1)}>
        +
      </Button>
    </div>
  )
}

export function CallPlanCard({ brandId, brandName, plan }: { brandId: string; brandName: string; plan: CallPlanView | null }) {
  const router = useRouter()
  const startCheckout = useServerFn(subscribeCallPlan)
  const updateQuantity = useServerFn(changeCallPlanQuantity)
  const updateCancel = useServerFn(toggleCallPlanCancel)
  const startPortal = useServerFn(manageCallPlan)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState(String(plan?.quantity ?? 1))

  const active = plan?.entitled ? plan : null
  const units = parseUnits(draft)

  async function run<T extends { ok: boolean }>(call: () => Promise<T>, onOk: (result: T) => unknown, failure: (result: T | null) => string) {
    setPending(true)
    setError(null)
    const result = await call().catch(() => null)
    if (result?.ok) return onOk(result)
    setPending(false)
    setError(failure(result))
  }

  const refreshed = async () => {
    await router.invalidate()
    setPending(false)
  }
  const subscribe = () =>
    units &&
    run(
      () => startCheckout({ data: { brandId, quantity: units } }),
      (r) => r.ok && window.location.assign(r.checkoutUrl),
      () => "Checkout didn't open. Try again in a moment.",
    )
  const update = () =>
    units &&
    run(
      () => updateQuantity({ data: { brandId, quantity: units } }),
      refreshed,
      (r) =>
        r && !r.ok && r.error === 'below_usage'
          ? `You've used ${formatCalls(active?.used ?? 0)} calls this month, so the minimum is ${r.minQuantity} units.`
          : r && !r.ok && r.error === 'payment_failed'
            ? 'Your card was declined. Update your payment method, then try again.'
            : "Couldn't update your plan. Try again in a moment.",
    )
  const toggleCancel = (cancelAtPeriodEnd: boolean) =>
    run(
      () => updateCancel({ data: { brandId, cancelAtPeriodEnd } }),
      refreshed,
      () => "Couldn't update your plan. Try again in a moment.",
    )
  const portal = () =>
    run(
      () => startPortal({ data: { brandId } }),
      (r) => r.ok && window.location.assign(r.portalUrl),
      () => "Billing portal didn't open. Try again in a moment.",
    )

  const pill = active
    ? active.cancelAtPeriodEnd && active.currentPeriodEnd
      ? { label: `Cancels ${dateFmt.format(active.currentPeriodEnd)}`, tone: 'bg-amber-50 text-amber-900' }
      : { label: 'Active', tone: 'bg-brand-50 text-brand-700' }
    : plan
      ? { label: 'Past due', tone: 'bg-red-50 text-red-800' }
      : null

  return (
    <section aria-labelledby="call-plan-heading" data-testid="call-plan-card" className={`mt-5 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="call-plan-heading" className="text-lg font-semibold">
          Monthly
        </h2>
        {pill && (
          <span data-testid="call-plan-status" className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.tone}`}>
            {pill.label}
          </span>
        )}
      </div>
      <p className="text-sm text-zinc-500">{UNIT_PRICE}/mo per 1M MCP calls</p>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        {active ? (
          <>
            {active.blocked ? (
              <div data-testid="call-plan-blocked" role="alert" className="flex items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
                <GlendyMark size={36} mood="error" />
                <span className="font-medium">
                  {brandName} used all {formatCalls(active.limit)} monthly MCP calls and has no pay-as-you-go calls left. Add a unit (+{UNIT_PRICE}/mo per 1M)
                  or buy a pack (from {shortDollars(MIN_CALL_PACK_CENTS)}).
                </span>
              </div>
            ) : (
              active.atLimit && (
                <div data-testid="call-plan-spillover" role="status" className="flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
                  <GlendyMark size={36} mood="thinking" />
                  <span>
                    <span className="font-medium">Monthly calls used up.</span> MCP calls now use your {formatCalls(active.prepaidCalls)} pay-as-you-go
                    calls. Add a unit below or buy more calls above.
                  </span>
                </div>
              )
            )}
            <div>
              <p data-testid="call-plan-usage" className="text-sm font-medium text-zinc-900 tabular-nums">
                {formatCalls(active.used)} / {formatCalls(active.limit)} calls
              </p>
              <div
                role="progressbar"
                aria-label="Calls used this month"
                aria-valuemin={0}
                aria-valuemax={active.limit}
                aria-valuenow={Math.min(active.used, active.limit)}
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-zinc-100"
              >
                <div
                  className={`h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500 ${active.blocked ? 'bg-red-600' : 'bg-brand-500'}`}
                  style={{ width: `${Math.min(100, (active.used / active.limit) * 100)}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-zinc-600">
                {active.currentPeriodEnd && `${active.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${dateFmt.format(active.currentPeriodEnd)} · `}
                {UNIT_PRICE} × {active.quantity}/mo
                {active.cancelAtPeriodEnd && ' · Prepaid calls take over after that'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <UnitsStepper draft={draft} onChange={setDraft} disabled={pending} />
              <Button type="button" size="sm" className="w-auto!" onClick={update} disabled={pending || !units || units === active.quantity}>
                {units && units !== active.quantity ? `Update · ${monthly(units)}` : 'Update'}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {active.cancelAtPeriodEnd ? (
                <Button type="button" size="sm" className="w-auto!" onClick={() => toggleCancel(false)} disabled={pending}>
                  Keep plan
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
              The last payment failed. Update your card to turn the plan back on. Prepaid calls are used meanwhile.
            </p>
            <div className="sm:max-w-sm">
              <Button type="button" onClick={portal} disabled={pending}>
                {pending ? 'Opening…' : 'Update payment'}
              </Button>
            </div>
          </>
        ) : (
          <>
            <UnitsStepper draft={draft} onChange={setDraft} disabled={pending} />
            <p className="text-sm text-zinc-600 tabular-nums">
              {units ? `${UNIT_PRICE} × ${formatCalls(units)}/mo · ${formatCalls(units)} million calls/mo` : 'Enter a whole number of units.'}
            </p>
            <div className="sm:max-w-sm">
              <Button type="button" onClick={subscribe} disabled={pending || !units}>
                {pending ? 'Opening checkout…' : units ? `Subscribe · ${monthly(units)}` : 'Subscribe'}
              </Button>
            </div>
          </>
        )}
        <FormError message={error} />
      </div>
    </section>
  )
}

/** Banner after Stripe Checkout sends the creator back with `?plan=success`. */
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
