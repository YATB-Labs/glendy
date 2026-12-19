// Billing page: renders enabled billing features (legacy AI wallet and BYOM stay gated behind feature flags).
// Absent (404) while BILLING_ENABLED is off (self-hosted builds).
import { createFileRoute, notFound } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ByomCard, ByomReturned, CardRow, LegacyActivityList, LegacyTopupReturned, WalletCard } from '#/components/billing/legacy-billing'
import { useRefreshWhile } from '#/components/carousel'
import { shortDollars } from '#/lib/billing'
import { fetchWalletBilling, fetchWalletTopup } from '#/server/billing/functions'

export const Route = createFileRoute('/_app/billing')({
  head: () => ({ meta: [{ title: 'Billing' }] }),
  validateSearch: z.object({
    brand: z.string().optional().catch(undefined),
    topup: z.string().optional().catch(undefined),
    canceled: z.string().optional().catch(undefined),
    byom: z.enum(['success', 'canceled']).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ id: search.topup ?? search.canceled }),
  loader: async ({ deps }) => {
    const billing = await fetchWalletBilling()
    if (!billing.ok) throw notFound()
    const back = deps.id && billing.wallet ? await fetchWalletTopup({ data: { topupId: deps.id } }) : null
    return { billing, back: back?.ok ? back.topup : null }
  },
  gcTime: 0,
  component: BillingPage,
})

function BillingPage() {
  const { billing, back } = Route.useLoaderData()
  const search = Route.useSearch()
  const canceled = search.canceled && back && (back.status === 'open' || back.status === 'expired') ? back : null
  const returned = search.topup && back ? back : null
  const byomSuccess = search.byom === 'success'
  const byomCanceled = search.byom === 'canceled'
  const [selectedCents, setSelectedCents] = useState<number>(canceled?.amountCents ?? 1000)
  const [gaveUp, setGaveUp] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), 60_000)
    return () => clearTimeout(timer)
  }, [])
  useRefreshWhile((returned?.status === 'open' || (byomSuccess && !billing.byom?.subscription?.entitled)) && !gaveUp, 1500)

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
      {returned && <LegacyTopupReturned topup={returned} slow={gaveUp} />}
      {!returned && byomSuccess && <ByomReturned entitled={Boolean(billing.byom?.subscription?.entitled)} slow={gaveUp} />}
      {canceled && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. {shortDollars(canceled.amountCents)} is still selected below.
        </p>
      )}
      {byomCanceled && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
          No charge. Choose a BYOM plan below whenever you're ready.
        </p>
      )}
      {billing.wallet && <WalletCard balanceMicros={billing.wallet.balanceMicros} selectedCents={selectedCents} setSelectedCents={setSelectedCents} />}
      {billing.byom && <ByomCard subscription={billing.byom.subscription} />}
      {billing.wallet?.card && <CardRow card={billing.wallet.card} />}
      {billing.wallet && <LegacyActivityList entries={billing.wallet.entries} pendingTopups={billing.wallet.pendingTopups} />}
    </main>
  )
}
