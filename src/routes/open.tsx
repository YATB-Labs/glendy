import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { DayBars } from '#/components/day-bars'
import { OgLocales } from '#/components/og-locales'
import { SiteFooter } from '#/components/site-footer'
import { CARD, GlendyLogo, buttonClass } from '#/components/ui'
import { LOCALE_CODES } from '#/i18n/config'
import type { PlainKey } from '#/i18n/translate'
import { useI18n } from '#/i18n/react'
import { ago } from '#/lib/format'
import { RANGES, changeText, type RangeId } from '#/lib/open-metrics'
import { languageHead } from '#/lib/seo'
import { fetchOpenMetrics } from '#/server/open-metrics-functions'

export const Route = createFileRoute('/open')({
  loader: async () => {
    const result = await fetchOpenMetrics()
    if (!result.ok) throw notFound()
    return { metrics: result.metrics, now: Date.now() }
  },
  head: ({ match: { context: { i18n: { t, lang } } } }) => {
    const page = languageHead('/open', lang, LOCALE_CODES)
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

const RANGE_LABEL = { day: 'openMetrics.day', week: 'openMetrics.week', month: 'openMetrics.month', '30d': 'openMetrics.days30', '90d': 'openMetrics.days90', all: 'openMetrics.all' } as const satisfies Record<RangeId, PlainKey>

type Compared = { value: number | null; previous: number | null }

/** How a number moved since the period before. Nothing when there is none. */
function Change({ value, previous, format }: Compared & { format?: Intl.NumberFormatOptions }) {
  const { t, locale } = useI18n()
  if (value === null || previous === null) return null
  const text = changeText(value, previous, locale, format)
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-zinc-500">
      {text ? (
        <>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${value > previous ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-700'}`}>{text}</span>
          {t('openMetrics.from', { number: new Intl.NumberFormat(locale, format).format(previous) })}
        </>
      ) : (
        t('openMetrics.noChange')
      )}
    </span>
  )
}

function Stat({ label, sub, wide, children, ...count }: Compared & { label: string; sub: ReactNode; wide?: boolean; children?: ReactNode }) {
  const { locale } = useI18n()
  const { value } = count
  // Compact from a million, so a big number still fits a half-width card on a phone.
  const number = value === null ? '–' : new Intl.NumberFormat(locale, value >= 1_000_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value)
  return (
    <div className={`min-w-0 p-[1.125rem] sm:p-6 ${wide ? 'col-span-2 md:col-span-1' : ''} ${CARD}`}>
      <h2 className="text-sm font-medium text-zinc-600">{label}</h2>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="font-display text-3xl leading-tight font-extrabold tracking-tight text-zinc-950 sm:text-[40px]">{number}</p>
        <Change {...count} />
      </div>
      <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-zinc-500">{sub}</div>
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
  const [chosen, setChosen] = useState<RangeId>('all')
  const range = metrics.ranges[chosen]
  // Only an open range can be chosen, and all time always is.
  if ('opensOn' in range) return null
  const number = (value: number) => new Intl.NumberFormat(locale).format(value)
  const dollars = { style: 'currency', currency: 'USD', maximumFractionDigits: 0 } as const
  // The formatter adds the years itself to a period that crosses into a new one.
  const dates = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const launch = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(metrics.since))
  const period = ({ from, to }: { from: string; to: string }) => dates.formatRange(new Date(from), new Date(to))
  const caption =
    chosen === 'all'
      ? t('openMetrics.sinceLaunch', { date: launch })
      : range.previous
        ? t('openMetrics.compared', { period: period(range), previous: period(range.previous) })
        : t('openMetrics.nothingEarlier', { period: period(range) })
  const closed = RANGES.flatMap((id) => ('opensOn' in metrics.ranges[id] ? [{ id, opensOn: metrics.ranges[id].opensOn }] : []))
  const byCreators = (count: number) => t('openMetrics.byCreators', { count, number: number(count) })
  const chart = (key: 'signups' | 'carousels' | 'activeCreators' | 'autoReplies') => ({
    from: range.from,
    daysPerBar: range.daysPerBar,
    bars: range.bars.map((bar) => ({ from: bar.from, to: bar.to, value: bar[key] })),
  })

  return (
    <div className="min-h-dvh bg-white text-zinc-900">
      <OgLocales langs={LOCALE_CODES} />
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

        <fieldset className="mt-8 grid grid-cols-3 rounded-3xl bg-zinc-100 p-1 sm:inline-grid sm:grid-cols-6 sm:rounded-full">
          <legend className="sr-only">{t('openMetrics.range')}</legend>
          {RANGES.map((id) => (
            <label
              key={id}
              className="relative flex h-10 cursor-pointer items-center justify-center rounded-full px-4 text-sm font-medium whitespace-nowrap text-zinc-600 hover:text-zinc-900 has-checked:bg-white has-checked:text-zinc-900 has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-brand-500 has-disabled:cursor-not-allowed has-disabled:text-zinc-400"
            >
              <input
                type="radio"
                name="range"
                className="sr-only"
                checked={id === chosen}
                disabled={'opensOn' in metrics.ranges[id]}
                aria-describedby={'opensOn' in metrics.ranges[id] ? `opens-${id}` : undefined}
                onChange={() => setChosen(id)}
              />
              {t(RANGE_LABEL[id])}
            </label>
          ))}
        </fieldset>
        <p aria-live="polite" className="mt-3 text-sm text-zinc-600">
          {caption}
        </p>
        {closed.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-x-4 text-[13px] text-zinc-500">
            {closed.map(({ id, opensOn }) => (
              <li key={id} id={`opens-${id}`}>
                {t('openMetrics.opensOn', { range: t(RANGE_LABEL[id]), date: dates.format(new Date(opensOn)) })}
              </li>
            ))}
          </ul>
        )}

        <div className={`mt-5 grid items-end gap-4 p-6 sm:p-8 md:grid-cols-[1fr_1.5fr] md:gap-8 ${CARD}`}>
          <div>
            <h2 className="text-sm font-medium text-zinc-600">{t('openMetrics.signups')}</h2>
            <p className="my-2 font-display text-7xl leading-none font-extrabold tracking-tight text-zinc-950 sm:text-[88px]">{number(range.signups.value)}</p>
            <Change {...range.signups} />
          </div>
          <DayBars key={chosen} {...chart('signups')} label={t('openMetrics.signupsChart')} height="h-28" />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 md:mt-5 md:grid-cols-3 md:gap-5">
          <Stat
            {...range.payingCustomers}
            label={t('openMetrics.payingCustomers')}
            sub={
              <>
                {t('openMetrics.revenue', { amount: new Intl.NumberFormat(locale, dollars).format(range.mrrCents.value / 100) })}
                <Change value={range.mrrCents.value / 100} previous={range.mrrCents.previous === null ? null : range.mrrCents.previous / 100} format={dollars} />
              </>
            }
          />
          <Stat {...range.mcpCalls} label={t('openMetrics.mcpCalls')} sub={t(range.mcpCalls.value === null ? 'openMetrics.mcpCallsUnknown' : 'openMetrics.mcpCallsBy')} />
          <Stat {...range.posts} label={t('openMetrics.posts')} sub={byCreators(range.postCreators)} wide />
          <Stat {...range.carousels} label={t('openMetrics.carousels')} sub={byCreators(range.carouselCreators)} wide>
            <DayBars key={chosen} {...chart('carousels')} label={t('openMetrics.carouselsChart')} />
          </Stat>
          <Stat {...range.activeCreators} label={t('openMetrics.activeCreators')} sub={t('openMetrics.activeCreatorsDid')} wide>
            <DayBars key={chosen} {...chart('activeCreators')} label={t('openMetrics.activeCreatorsChart')} />
          </Stat>
          <Stat {...range.autoReplies} label={t('openMetrics.autoReplies')} sub={null} wide>
            <DayBars key={chosen} {...chart('autoReplies')} label={t('openMetrics.autoRepliesChart')} />
          </Stat>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
