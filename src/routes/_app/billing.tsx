// Legacy AI wallet and BYOM subscription cards remain gated behind feature flags.
// Absent (404) while BILLING_ENABLED is off (self-hosted builds).
import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ByomCard, ByomReturned, CardRow, LegacyActivityList, LegacyTopupReturned, WalletCard } from '#/components/billing/legacy-billing'
import { CallPlanCard, CallPlanReturned } from '#/components/billing/call-plan-card'
import { FreeTierCard } from '#/components/billing/free-tier-card'
import { useRefreshWhile } from '#/components/carousel'
import { Picker } from '#/components/ui'
import { shortDollars } from '#/lib/billing'
import { fetchBillingPage, fetchWalletTopup, refreshPlan } from '#/server/billing/functions'

export const Route = createFileRoute('/_app/billing')({
  head: () => ({ meta: [{ title: 'Billing' }] }),
  validateSearch: z.object({
    brand: z.string().optional().catch(undefined),
    topup: z.string().optional().catch(undefined),
    canceled: z.string().optional().catch(undefined),
    byom: z.enum(['success', 'canceled']).optional().catch(undefined),
    plan: z.enum(['success', 'canceled']).optional().catch(undefined),
    portal: z.literal('returned').optional().catch(undefined),
    // Temporary: compares the active-plan layouts.
    variant: z.enum(['a', 'b', 'c']).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({
    brandId: search.brand,
    topupId: search.topup,
    canceledId: search.canceled,
    portalReturned: search.portal === 'returned',
  }),
  loader: async ({ deps }) => {
    // Back from the Customer Portal before its webhook may have landed. On failure the page shows what is saved.
    if (deps.portalReturned && deps.brandId) await refreshPlan({ data: { brandId: deps.brandId } }).catch(() => null)
    const billing = await fetchBillingPage({ data: { brandId: deps.brandId } })
    if (!billing.ok) throw notFound()
    const legacyTopupBack =
      billing.wallet && (deps.topupId || deps.canceledId)
        ? await fetchWalletTopup({ data: { topupId: (deps.topupId ?? deps.canceledId) as string } })
        : null
    return { billing, legacyTopupBack: legacyTopupBack?.ok ? legacyTopupBack.topup : null }
  },
  gcTime: 0,
  component: BillingPage,
})

function BillingPage() {
  const { billing, legacyTopupBack } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()

  const returnedLegacyTopup = search.topup && legacyTopupBack ? legacyTopupBack : null
  const canceledLegacyTopup =
    search.canceled && legacyTopupBack && (legacyTopupBack.status === 'open' || legacyTopupBack.status === 'expired') ? legacyTopupBack : null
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
    (returnedLegacyTopup?.status === 'open' ||
      (byomSuccess && !billing.byom?.subscription?.entitled) ||
      (planSuccess && !billing.plan?.entitled)) &&
    !gaveUp
  useRefreshWhile(polling, 1500)

  const savedCard = billing.wallet?.card ?? null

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
                label: b.brandName,
              }))}
              onChange={(brandId) => void navigate({ to: '/billing', search: { brand: brandId } })}
            />
          </div>
        )}
      </div>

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

      {billing.calls && !billing.plan?.entitled && <FreeTierCard free={billing.calls.free} />}
      {billing.calls && (
        <CallPlanCard
          key={billing.calls.selectedBrandId}
          variant={search.variant ?? 'a'}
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
      {!billing.calls && billing.wallet && (
        <LegacyActivityList entries={billing.wallet.entries} pendingTopups={billing.wallet.pendingTopups} />
      )}
    </main>
  )
}
