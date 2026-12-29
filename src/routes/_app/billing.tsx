// Absent (404) while BILLING_ENABLED is off (self-hosted builds).
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { CallPlanCard, CallPlanReturned } from '#/components/billing/call-plan-card'
import { FreeTierCard } from '#/components/billing/free-tier-card'
import { TopupReturned, WalletCard } from '#/components/billing/wallet-card'
import { WatermarkCard } from '#/components/billing/watermark-addon'
import { useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { fetchBillingPage, recordCancel, refreshPlan } from '#/server/billing/functions'
import { switchTeam } from '#/server/team/functions'

export const Route = createFileRoute('/_app/billing')({
  validateSearch: z.object({
    brand: z.string().optional().catch(undefined),
    plan: z.enum(['success', 'canceled']).optional().catch(undefined),
    checkout: z.uuid().optional().catch(undefined),
    topup: z.string().min(1).optional().catch(undefined),
    portal: z.literal('returned').optional().catch(undefined),
  }),
  // A link to one team's billing, from an email or back from Stripe, also makes it the team the app shows.
  beforeLoad: async ({ search, location }) => {
    if (search.brand && (await switchTeam({ data: { brandId: search.brand } })).switched) throw redirect({ href: location.href, reloadDocument: true })
  },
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
    if (billing.ok) return { billing, managers: [] }
    if (billing.error !== 'forbidden') throw notFound()
    return { billing: null, managers: billing.managers ?? [] }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navBilling') }] }),
  component: BillingPage,
})

type Billing = Extract<Awaited<ReturnType<typeof fetchBillingPage>>, { ok: true }>

function BillingPage() {
  const { billing, managers } = Route.useLoaderData()
  return billing ? <Manage billing={billing} /> : <AskManagers names={managers} />
}

/** Billing's place for a member: who can open it. */
function AskManagers({ names }: { names: string[] }) {
  const { t, locale } = useI18n()
  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.navBilling')}</h1>
      <section className={`mt-6 flex flex-col items-center px-6 py-12 text-center ${CARD}`}>
        <GlendyMark size={64} mood="curious" />
        <h2 className="mt-4 text-lg font-semibold">{t('team.billingBlocked')}</h2>
        <p className="mt-1 text-sm text-zinc-600">{t('team.billingAsk', { names: new Intl.ListFormat(locale, { type: 'disjunction' }).format(names) })}</p>
      </section>
    </main>
  )
}

function Manage({ billing }: { billing: Billing }) {
  const search = Route.useSearch()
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
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.navBilling')}</h1>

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
      <WalletCard brandId={billing.calls.selectedBrandId} wallet={billing.wallet} />
    </main>
  )
}
