// Billing: brand-scoped external agent calls, pay-as-you-go ($1 per 1,000 calls, $5 minimum) or a monthly plan ($20/month
// per 1M calls, any number of units), Stripe test mode.
// Legacy AI wallet and BYOM subscription cards remain gated behind feature flags.
// Absent (404) while BILLING_ENABLED is off (self-hosted builds).
import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ByomCard, ByomReturned, CardRow, LegacyActivityList, LegacyTopupReturned, WalletCard } from '#/components/billing/legacy-billing'
import { CallPlanCard, CallPlanReturned } from '#/components/billing/call-plan-card'
import { useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, INPUT, Picker } from '#/components/ui'
import {
  CALL_PACK_PRESET_CENTS,
  centsToAgentCalls,
  dollars,
  formatCalls,
  MAX_CALL_PACK_CENTS,
  MIN_CALL_PACK_CENTS,
  shortDollars,
} from '#/lib/billing'
import type { AgentCallActivityItem, AgentCallPurchaseView, BrandCallsOverview } from '#/server/billing/agent-calls'
import { buyAgentCallPack, fetchAgentCallPurchase, fetchBillingPage, fetchWalletTopup } from '#/server/billing/functions'

export const Route = createFileRoute('/_app/billing')({
  head: () => ({ meta: [{ title: 'Billing' }] }),
  validateSearch: z.object({
    brand: z.string().optional().catch(undefined),
    purchase: z.string().optional().catch(undefined),
    topup: z.string().optional().catch(undefined),
    canceled: z.string().optional().catch(undefined),
    byom: z.enum(['success', 'canceled']).optional().catch(undefined),
    plan: z.enum(['success', 'canceled']).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({
    brandId: search.brand,
    purchaseId: search.purchase,
    topupId: search.topup,
    canceledId: search.canceled,
  }),
  loader: async ({ deps }) => {
    const billing = await fetchBillingPage({ data: { brandId: deps.brandId } })
    if (!billing.ok) throw notFound()
    const [purchaseBack, legacyTopupBack] = await Promise.all([
      billing.calls && (deps.purchaseId || deps.canceledId)
        ? fetchAgentCallPurchase({ data: { purchaseId: (deps.purchaseId ?? deps.canceledId) as string } })
        : Promise.resolve(null),
      billing.wallet && (deps.topupId || deps.canceledId)
        ? fetchWalletTopup({ data: { topupId: (deps.topupId ?? deps.canceledId) as string } })
        : Promise.resolve(null),
    ])
    return {
      billing,
      purchaseBack: purchaseBack?.ok ? purchaseBack.purchase : null,
      legacyTopupBack: legacyTopupBack?.ok ? legacyTopupBack.topup : null,
    }
  },
  gcTime: 0,
  component: BillingPage,
})

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const PILL =
  'h-9 rounded-full border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-200 aria-pressed:bg-brand-50 aria-pressed:text-brand-700'

function BillingPage() {
  const { billing, purchaseBack, legacyTopupBack } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()

  const returnedPurchase = search.purchase && purchaseBack ? purchaseBack : null
  const canceledPurchase = search.canceled && purchaseBack && (purchaseBack.status === 'open' || purchaseBack.status === 'expired') ? purchaseBack : null
  const returnedLegacyTopup = search.topup && legacyTopupBack ? legacyTopupBack : null
  const canceledLegacyTopup =
    !canceledPurchase && search.canceled && legacyTopupBack && (legacyTopupBack.status === 'open' || legacyTopupBack.status === 'expired')
      ? legacyTopupBack
      : null
  const byomSuccess = search.byom === 'success'
  const byomCanceled = search.byom === 'canceled'
  const planSuccess = search.plan === 'success' && Boolean(billing.calls)

  const [selectedLegacyCents, setSelectedLegacyCents] = useState<number>(canceledLegacyTopup?.amountCents ?? 1000)
  const [gaveUp, setGaveUp] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), 60_000)
    return () => clearTimeout(timer)
  }, [])

  const polling =
    (returnedPurchase?.status === 'open' ||
      returnedLegacyTopup?.status === 'open' ||
      (byomSuccess && !billing.byom?.subscription?.entitled) ||
      (planSuccess && !billing.plan?.entitled)) &&
    !gaveUp
  useRefreshWhile(polling, 1500)

  const savedCard = billing.calls?.card ?? billing.wallet?.card ?? null

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        {billing.calls && billing.calls.brands.length > 1 && (
          <div className="w-56">
            <Picker
              label="Brand"
              hideLabel
              compact
              value={billing.calls.selectedBrandId}
              options={billing.calls.brands.map((b) => ({
                value: b.brandId,
                label: `${b.brandName} · ${formatCalls(b.calls)}`,
              }))}
              onChange={(brandId) => void navigate({ to: '/billing', search: { brand: brandId } })}
            />
          </div>
        )}
      </div>

      {returnedPurchase && <PurchaseReturned purchase={returnedPurchase} slow={gaveUp} />}
      {canceledPurchase && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. {formatCalls(canceledPurchase.calls)} external agent calls ({shortDollars(canceledPurchase.amountCents)}) is still selected below.
        </p>
      )}
      {returnedLegacyTopup && <LegacyTopupReturned topup={returnedLegacyTopup} slow={gaveUp} />}
      {!returnedLegacyTopup && byomSuccess && <ByomReturned entitled={Boolean(billing.byom?.subscription?.entitled)} slow={gaveUp} />}
      {canceledLegacyTopup && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. {shortDollars(canceledLegacyTopup.amountCents)} is still selected below.
        </p>
      )}
      {planSuccess && billing.calls && (
        <CallPlanReturned entitled={Boolean(billing.plan?.entitled)} brandName={billing.calls.selectedBrandName} slow={gaveUp} />
      )}
      {search.plan === 'canceled' && billing.calls && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">No charge. The monthly plan is still available below.</p>
      )}
      {byomCanceled && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. Choose a BYOM plan below whenever you're ready.
        </p>
      )}

      {billing.calls && (
        <AgentCallsCard
          key={`${billing.calls.selectedBrandId}:${canceledPurchase?.amountCents ?? 'default'}`}
          overview={billing.calls}
          initialCents={canceledPurchase?.amountCents ?? MIN_CALL_PACK_CENTS}
          justPaid={returnedPurchase?.status === 'paid'}
          subscribed={Boolean(billing.plan?.entitled)}
        />
      )}
      {billing.calls && (
        <CallPlanCard
          key={`${billing.calls.selectedBrandId}:${billing.plan?.quantity ?? 0}`}
          brandId={billing.calls.selectedBrandId}
          brandName={billing.calls.selectedBrandName}
          plan={billing.plan}
        />
      )}

      {billing.wallet && (
        <WalletCard balanceMicros={billing.wallet.balanceMicros} selectedCents={selectedLegacyCents} setSelectedCents={setSelectedLegacyCents} />
      )}
      {billing.byom && <ByomCard subscription={billing.byom.subscription} />}
      {savedCard && <CardRow card={savedCard} />}
      {billing.calls && <AgentCallActivityList items={billing.calls.activity} pendingPurchases={billing.calls.pendingPurchases} />}
      {!billing.calls && billing.wallet && (
        <LegacyActivityList entries={billing.wallet.entries} pendingTopups={billing.wallet.pendingTopups} />
      )}
    </main>
  )
}

function PurchaseReturned({ purchase, slow }: { purchase: AgentCallPurchaseView; slow: boolean }) {
  const callsLabel = `${formatCalls(purchase.calls)} external agent calls`
  if (purchase.status === 'paid') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-700">
        <GlendyMark size={36} mood="happy" />
        <span className="font-medium">{callsLabel} added.</span>
      </div>
    )
  }
  if (purchase.status === 'open') {
    return (
      <div role="status" className="mt-6 flex items-center gap-3 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
        <GlendyMark size={36} mood="thinking" />
        <span>
          <span className="font-medium text-zinc-900">Adding {callsLabel}</span> ·{' '}
          {slow ? 'Paid. This is taking longer than usual — refresh in a minute.' : 'Confirming with Stripe…'}
        </span>
      </div>
    )
  }
  if (purchase.status === 'processing') {
    return (
      <p className="mt-6 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Your bank is confirming {callsLabel}. They land on this brand as soon as it clears.
      </p>
    )
  }
  if (purchase.status === 'failed') {
    return (
      <p role="alert" className="mt-6 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        Your bank couldn't finish paying for {callsLabel}. Nothing was charged.
      </p>
    )
  }
  return null
}

function AgentCallsCard({
  overview,
  initialCents,
  justPaid,
  subscribed,
}: {
  overview: BrandCallsOverview
  initialCents: number
  justPaid: boolean
  subscribed: boolean
}) {
  const startCheckout = useServerFn(buyAgentCallPack)
  const isPreset = (CALL_PACK_PRESET_CENTS as readonly number[]).includes(initialCents)
  const [selectedCents, setSelectedCents] = useState<number>(initialCents)
  const [customOpen, setCustomOpen] = useState<boolean>(!isPreset)
  const [customDraft, setCustomDraft] = useState<string>(String(Math.round(initialCents / 100)))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const displayCents = customOpen ? (Number(customDraft) || 0) * 100 : selectedCents
  const displayCalls = displayCents > 0 ? centsToAgentCalls(displayCents) : 0
  const validAmount = Number.isInteger(displayCents) && displayCents >= MIN_CALL_PACK_CENTS && displayCents <= MAX_CALL_PACK_CENTS
  const mood = justPaid ? 'happy' : overview.balance === 0 && !subscribed ? 'error' : 'idle'

  function pickPreset(cents: number) {
    setCustomOpen(false)
    setSelectedCents(cents)
    setCustomDraft(String(cents / 100))
    setError(null)
  }

  function onCustomChange(raw: string) {
    const digits = raw.replace(/\D/g, '')
    setCustomDraft(digits)
    const wholeDollars = Number(digits)
    if (Number.isFinite(wholeDollars) && wholeDollars > 0) {
      setSelectedCents(Math.min(MAX_CALL_PACK_CENTS, Math.max(MIN_CALL_PACK_CENTS, wholeDollars * 100)))
    }
    setError(null)
  }

  async function checkout() {
    if (!validAmount) {
      setError(`Choose a whole-dollar amount between ${shortDollars(MIN_CALL_PACK_CENTS)} and ${shortDollars(MAX_CALL_PACK_CENTS)}.`)
      return
    }
    setPending(true)
    setError(null)
    const result = await startCheckout({ data: { brandId: overview.selectedBrandId, amountCents: displayCents } }).catch(() => null)
    if (result?.ok) return window.location.assign(result.checkoutUrl)
    setPending(false)
    setError("Checkout didn't open. Try again in a moment.")
  }

  return (
    <section aria-labelledby="agent-calls-heading" className={`mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex items-center gap-4">
        <GlendyMark size={44} mood={mood} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="agent-calls-heading" className="text-lg font-semibold">
              Pay-as-you-go
            </h2>
            {overview.brands.length > 1 && (
              <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700">{overview.selectedBrandName}</span>
            )}
          </div>
          <p className="text-sm text-zinc-500">$1 per 1,000 external agent calls · $5 minimum · Never expire</p>
        </div>
        <div className="text-right">
          <p className="font-display text-4xl font-bold tabular-nums" data-testid="agent-calls-balance">
            {formatCalls(overview.balance)}
          </p>
          <p className="text-xs text-zinc-500">{subscribed ? 'backup calls' : 'calls left'}</p>
        </div>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          {CALL_PACK_PRESET_CENTS.map((cents) => (
            <button
              key={cents}
              type="button"
              aria-pressed={!customOpen && selectedCents === cents}
              onClick={() => pickPreset(cents)}
              className={PILL}
            >
              {shortDollars(cents)} · {formatCalls(centsToAgentCalls(cents))}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={customOpen}
            onClick={() => {
              setCustomOpen(true)
              setCustomDraft(String(Math.round(selectedCents / 100)))
            }}
            className={PILL}
          >
            Custom
          </button>
        </div>

        {customOpen && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-zinc-500">$</span>
            <div className="w-28">
              <input
                aria-label="Custom dollar amount"
                inputMode="numeric"
                value={customDraft}
                onChange={(e) => onCustomChange(e.target.value)}
                placeholder="5"
                className={`${INPUT} font-semibold tabular-nums`}
              />
            </div>
            <span className="text-xs text-zinc-500 tabular-nums">
              {displayCalls > 0 ? `${formatCalls(displayCalls)} external agent calls · ` : ''}
              {shortDollars(MIN_CALL_PACK_CENTS)}–{shortDollars(MAX_CALL_PACK_CENTS)}
            </span>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:max-w-sm">
          <Button type="button" onClick={checkout} disabled={pending || !validAmount}>
            {pending
              ? 'Opening checkout…'
              : validAmount
                ? `Buy ${formatCalls(displayCalls)} external agent calls · ${shortDollars(displayCents)}`
                : 'Choose at least $5 (5,000 calls)'}
          </Button>
          <FormError message={error} />
        </div>
      </div>
    </section>
  )
}

function AgentCallActivityList({
  items,
  pendingPurchases,
}: {
  items: AgentCallActivityItem[]
  pendingPurchases: AgentCallPurchaseView[]
}) {
  const empty = items.length === 0 && pendingPurchases.length === 0
  return (
    <section aria-labelledby="activity-heading" className="mt-8">
      <h2 id="activity-heading" className="text-base font-semibold">
        Activity
      </h2>
      {empty ? (
        <div className="mt-3 flex items-center gap-3.5 rounded-[20px] border-2 border-dashed border-zinc-200 p-4">
          <GlendyMark size={44} />
          <div className="text-sm">
            <p className="font-semibold">No activity yet</p>
            <p className="text-zinc-600">Purchases and external agent calls appear here.</p>
          </div>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100">
          {pendingPurchases.map((p) => (
            <li key={`pending-${p.id}`} className="flex items-center gap-4 py-3 text-sm tabular-nums">
              <div className="min-w-0 flex-1">
                <span className="flex items-center gap-2 font-medium">
                  {formatCalls(p.calls)} external agent calls
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${p.status === 'failed' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}
                  >
                    {p.status === 'failed' ? 'Failed' : 'Bank confirming'}
                  </span>
                </span>
              </div>
              <span className="hidden text-zinc-500 sm:block">{dateFmt.format(p.createdAt)}</span>
              <span className="font-mono text-zinc-600">{dollars(p.amountCents)}</span>
            </li>
          ))}
          {items.map((item) => {
            const key = item.kind === 'daily_usage' ? `day-${item.day}` : item.id
            const credit = item.calls > 0
            const title =
              item.kind === 'starter_grant'
                ? 'Starter grant'
                : item.kind === 'purchase'
                  ? 'External agent calls pack'
                  : item.kind === 'adjustment'
                    ? 'Adjustment'
                    : 'External agent calls'
            const detail =
              item.kind === 'starter_grant'
                ? 'One-time free calls'
                : item.kind === 'purchase' && item.amountCents !== null
                  ? shortDollars(item.amountCents)
                  : null
            const receiptUrl = item.kind === 'purchase' ? item.receiptUrl : null
            const signed = `${credit ? '+' : '-'}${formatCalls(Math.abs(item.calls))}`
            return (
              <li
                key={key}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 text-sm tabular-nums sm:grid-cols-[minmax(0,1fr)_110px_100px_64px]"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900">{title}</p>
                  {detail && <p className="truncate text-xs text-zinc-500">{detail}</p>}
                </div>
                <span className="hidden text-zinc-500 sm:block">{dateFmt.format(item.createdAt)}</span>
                <span className={`text-right font-mono font-medium ${credit ? 'text-emerald-700' : 'text-zinc-900'}`}>{signed}</span>
                {receiptUrl ? (
                  <a href={receiptUrl} target="_blank" rel="noreferrer" className="text-right font-medium text-brand-700 hover:underline">
                    Receipt
                  </a>
                ) : (
                  <span className="hidden sm:block" />
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
