// The landing page's "you bring, we give" section: the AI subscription a creator needs, beside the bill on the free plan.
import { GlendyMark } from '#/components/glendy-mark'
import { AgentLogos } from '#/components/landing-pricing'
import { useI18n } from '#/i18n/react'

const TOOLS = ['landing.needToolBoard', 'landing.needToolStyles', 'landing.needToolPosting'] as const

export function Need() {
  const { t, locale } = useI18n()
  const line = 'flex items-baseline justify-between gap-4'
  const label = 'text-sm font-semibold text-zinc-500'
  return (
    <section id="need" aria-labelledby="need-heading" className="scroll-mt-4 px-4 pb-20 sm:pb-24">
      <div className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-[minmax(0,1fr)_22rem] md:gap-16">
        <div className="max-md:text-center">
          <h2 id="need-heading" className="font-display text-3xl font-extrabold tracking-tight text-balance sm:text-5xl">
            {t('landing.needTitle')}
          </h2>
          <div className="mt-6 flex max-md:justify-center">
            <AgentLogos large />
          </div>
        </div>
        <div className="mx-auto w-full max-w-88 rotate-1 rounded-3xl border border-zinc-200 bg-white p-6 shadow-[0_24px_60px_-20px_rgb(30_60_160/0.4)]">
          <dl>
            <dt className={label}>{t('landing.needYouBring')}</dt>
            <dd className={`${line} mt-2`}>
              {t('landing.heroSubscription')} <span className="text-sm text-zinc-600">{t('landing.needPaid')}</span>
            </dd>
            <dt className={`${label} mt-4 flex items-center justify-between border-t border-dashed border-zinc-300 pt-4`}>
              {t('landing.needWeGive')} <GlendyMark size={32} mood="happy" />
            </dt>
            {TOOLS.map((tool) => (
              <dd key={tool} className={`${line} mt-2`}>
                {t(tool)} <span className="text-sm text-zinc-600">{t('landing.needIncluded')}</span>
              </dd>
            ))}
            <div className={`${line} mt-4 border-t border-dashed border-zinc-300 pt-4 font-display font-extrabold tracking-tight`}>
              <dt className="text-xl">{t('landing.needTotal')}</dt>
              <dd className="text-3xl text-brand-600 tabular-nums">
                {/* The mark (U+200E) keeps the $ of Arabic's "US$" after the US. */}
                {new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(0).replace('US$', 'US$\u200e')}
              </dd>
            </div>
          </dl>
          <p className="mt-1 font-medium text-pretty text-zinc-700">{t('landing.needFree')}</p>
        </div>
      </div>
    </section>
  )
}
