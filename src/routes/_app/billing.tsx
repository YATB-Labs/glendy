// Absent (404) while BILLING_ENABLED is off (self-hosted builds).
import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { CallPlanCard, CallPlanReturned } from '#/components/billing/call-plan-card'
import { FreeTierCard } from '#/components/billing/free-tier-card'
import { TopupReturned, WalletCard } from '#/components/billing/wallet-card'
import { WatermarkCard } from '#/components/billing/watermark-addon'
import { useRefreshWhile } from '#/components/carousel'
import { Picker } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { fetchBillingPage, recordCancel, refreshPlan } from '#/server/billing/functions'

export const Route = createFileRoute('/_app/billing')({
  validateSearch: z.object({
    brand: z.string().optional().catch(undefined),
    plan: z.enum(['success', 'canceled']).optional().catch(undefined),
    checkout: z.uuid().optional().catch(undefined),
    topup: z.string().min(1).optional().catch(undefined),
    portal: z.literal('returned').optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({
    brandId: search.brand,
    topupId: search.topup,
    portalReturned: search.portal === 'returned',
    canceledCheckoutId: search.plan === 'canceled' ? search.checkout : undefined,
  }),
  loader: async ({ deps }) => {
    // Back from the Customer Portal before its webhook may have landed. On failure the page shows what is saved.
    if (deps.portalReturned && deps.brandId) await refreshPlan({ data: { brandId: deps.brandId } }).catch(() => null)
    if (deps.canceledCheckoutId && deps.brandId) {
      await recordCancel({ data: { brandId: deps.brandId, checkoutId: deps.canceledCheckoutId } }).catch(() => null)
    }
    const billing = await fetchBillingPage({ data: { brandId: deps.brandId, topupId: deps.topupId } })
    if (!billing.ok) throw notFound()
    return { billing }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navBilling') }] }),
  component: BillingPage,
})

function BillingPage() {
  const { billing } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const { t } = useI18n()

  const planSuccess = search.plan === 'success'

  const [gaveUp, setGaveUp] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), 60_000)
    return () => clearTimeout(timer)
  }, [])

  const { topupStatus } = billing.wallet
  const polling = ((planSuccess && !billing.plan?.entitled) || topupStatus === 'open') && !gaveUp
  useRefreshWhile(polling, 1500)

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t('common.navBilling')}</h1>
        {billing.calls.brands.length > 1 && (
          <div className="w-56">
            <Picker
              label={t('billing.brand')}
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

      {planSuccess && (
        <CallPlanReturned entitled={Boolean(billing.plan?.entitled)} brandName={billing.calls.selectedBrandName} slow={gaveUp} />
      )}
      {search.plan === 'canceled' && (
        <p className="mt-6 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">{t('billing.noCharge')}</p>
      )}

      {topupStatus && <TopupReturned status={topupStatus} slow={gaveUp} />}

      {!billing.plan?.entitled && <FreeTierCard free={billing.calls.free} mascot={!billing.plan} />}
      <CallPlanCard
        key={billing.calls.selectedBrandId}
        brandId={billing.calls.selectedBrandId}
        brandName={billing.calls.selectedBrandName}
        plan={billing.plan}
      />
      {billing.autoReplies && (
        <WatermarkCard
          key={`replies-${billing.calls.selectedBrandId}`}
          brandId={billing.calls.selectedBrandId}
          plan={billing.plan}
          sample={{ name: billing.calls.selectedBrandName, text: t('replies.defaultReplyThanks') }}
        />
      )}
      <WalletCard wallet={billing.wallet} />
    </main>
  )
}
