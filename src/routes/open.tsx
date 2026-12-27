import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { useSyncExternalStore, type ReactNode } from 'react'
import { DayBars } from '#/components/day-bars'
import { SiteFooter } from '#/components/site-footer'
import { CARD, GlendyLogo, buttonClass } from '#/components/ui'
import { DEFAULT_LOCALE } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { ago } from '#/lib/format'
import { languageHead } from '#/lib/seo'
import type { OpenMetrics } from '#/server/open-metrics'
import { fetchOpenMetrics } from '#/server/open-metrics-functions'

export const Route = createFileRoute('/open')({
  loader: async () => {
    const result = await fetchOpenMetrics()
    if (!result.ok) throw notFound()
    return { metrics: result.metrics, now: Date.now() }
  },
  head: ({ match: { context: { i18n: { t, lang } } } }) => {
    const page = languageHead('/open', lang, [DEFAULT_LOCALE])
    const title = t('openMetrics.heading')
    const description = t('openMetrics.description')
    return {
      meta: [
        { title: t('openMetrics.pageTitle') },
        { name: 'description', content: description },
        ...page.meta,
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { name: 'twitter:title', content: title },
        { name: 'twitter:description', content: description },
      ],
      links: page.links,
    }
  },
  component: Open,
})

function Stat({ label, value, sub, tag, wide, children }: { label: string; value: string; sub?: string; tag?: string; wide?: boolean; children?: ReactNode }) {
  return (
    <div className={`min-w-0 p-[1.125rem] sm:p-6 ${wide ? 'col-span-2 md:col-span-1' : ''} ${CARD}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-zinc-600">{label}</h2>
        {tag && <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{tag}</span>}
      </div>
      <p className="mt-1.5 font-display text-3xl leading-tight font-extrabold tracking-tight text-zinc-950 sm:text-[40px]">{value}</p>
      {sub && <p className="mt-1 text-[13px] text-zinc-500">{sub}</p>}
      {children}
    </div>
  )
}

const noUpdates = () => () => {}
const thisMinute = () => Math.floor(Date.now() / 60_000) * 60_000

function Open() {
  const { t, locale } = useI18n()
  const { metrics, now: renderedAt } = Route.useLoaderData()
  // Hydration repeats the server's words. The page may have been cached for hours, so then the browser's clock takes over.
  const now = useSyncExternalStore(noUpdates, thisMinute, () => renderedAt)
  // Compact from a million, so a big number still fits a half-width card on a phone.
  const number = (value: number) => new Intl.NumberFormat(locale, value >= 1_000_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value)
  const since = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(metrics.since))
  const revenue = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(metrics.mrrCents / 100)
  const series = (key: Exclude<keyof OpenMetrics['days'][number], 'day'>) => metrics.days.map((d) => ({ day: d.day, value: d[key] }))
  const byCreators = (count: number) => t('openMetrics.byCreators', { count, number: number(count) })
  const { autoReplies, autoRepliesInternal } = metrics
  const allOwn = autoReplies > 0 && autoRepliesInternal >= autoReplies
  const ownAccount = allOwn ? t('openMetrics.allOwnAccount') : autoRepliesInternal > 0 ? t('openMetrics.someOwnAccount', { number: number(autoRepliesInternal) }) : undefined

  return (
    <div className="min-h-dvh bg-white text-zinc-900">
      <header className="border-b border-zinc-100">
        <div className="mx-auto flex h-16 max-w-[1040px] items-center gap-2 px-5 sm:px-10">
          <GlendyLogo reloadDocument />
          <span className="text-lg text-zinc-400">{t('openMetrics.crumb')}</span>
          <Link to="/signup" reloadDocument className={`ms-auto ${buttonClass('primary', 'sm')}`}>
            {t('openMetrics.getStarted')}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-5 pt-9 pb-16 sm:px-10 sm:pt-12">
        <h1 className="font-display text-4xl leading-tight font-bold tracking-tight text-zinc-950 sm:text-[44px]">{t('openMetrics.heading')}</h1>
        <p className="mt-3 flex items-center gap-2.5 text-sm text-zinc-600">
          <span aria-hidden className="size-2 rounded-full bg-brand-500 ring-4 ring-brand-100" />
          {t('openMetrics.updated', { ago: ago(new Date(metrics.updatedAt), locale, now) })}
        </p>

        <div className={`mt-8 grid items-end gap-4 p-6 sm:p-8 md:grid-cols-[1fr_1.5fr] md:gap-8 ${CARD}`}>
          <div>
            <h2 className="text-sm font-medium text-zinc-600">{t('openMetrics.signups')}</h2>
            <p className="mt-2 font-display text-7xl leading-none font-extrabold tracking-tight text-zinc-950 sm:text-[88px]">{number(metrics.signups)}</p>
            <p className="mt-2 text-[13px] text-zinc-500">{t('openMetrics.sinceLaunch', { date: since })}</p>
          </div>
          <DayBars label={t('openMetrics.signupsPerDay')} days={series('signups')} height="h-28" />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 md:mt-5 md:grid-cols-3 md:gap-5">
          <Stat label={t('openMetrics.payingCustomers')} value={number(metrics.payingCustomers)} sub={t('openMetrics.revenue', { amount: revenue })} />
          <Stat label={t('openMetrics.mcpCalls')} value={number(metrics.mcpCalls)} sub={t('openMetrics.mcpCallsBy')} />
          <Stat label={t('openMetrics.posts')} value={number(metrics.posts)} sub={byCreators(metrics.postCreators)} wide />
          <Stat label={t('openMetrics.carousels')} value={number(metrics.carousels)} sub={byCreators(metrics.carouselCreators)} wide>
            <DayBars label={t('openMetrics.carouselsPerDay')} days={series('carousels')} />
          </Stat>
          <Stat label={t('openMetrics.activeCreators')} value={number(metrics.weeklyActiveCreators)} sub={t('openMetrics.lastSevenDays')} wide>
            <DayBars label={t('openMetrics.activeCreatorsPerDay')} days={series('activeCreators')} />
          </Stat>
          <Stat label={t('openMetrics.autoReplies')} value={number(autoReplies)} sub={ownAccount} tag={allOwn ? t('openMetrics.inTesting') : undefined} wide>
            <DayBars label={t('openMetrics.autoRepliesPerDay')} days={series('autoReplies')} />
          </Stat>
        </div>

        <details open className="mt-14 border-t border-zinc-200 pt-5">
          <summary className="cursor-pointer font-display text-lg font-bold text-zinc-950">{t('openMetrics.howWeCount')}</summary>
          <ul className="mt-3.5 list-disc space-y-1.5 ps-5 text-[15px] text-zinc-600">
            <li>{t('openMetrics.countOwnAccounts')}</li>
            <li>{t('openMetrics.countPaying')}</li>
            <li>{t('openMetrics.countMcpCalls', { date: since })}</li>
            <li>{t('openMetrics.countCarousels')}</li>
            <li>{t('openMetrics.countAutoReplies')}</li>
            <li>{t('openMetrics.countDaily')}</li>
          </ul>
        </details>
      </main>
      <SiteFooter />
    </div>
  )
}
