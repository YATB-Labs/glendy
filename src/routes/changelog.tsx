import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { PILL, PILL_PRIMARY, ReleaseBody, ReleaseVideos } from '#/components/changelog'
import { OgLocales } from '#/components/og-locales'
import { SiteFooter } from '#/components/site-footer'
import { GlendyLogo } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { wordsIn } from '#/i18n/resolve'
import { CATEGORIES, formatReleaseDate, LAUNCH_VERSION, type Category } from '#/lib/changelog'
import { languageHead, listLanguages } from '#/lib/seo'
import { fetchChangelogPage } from '#/server/changelog-functions'

const FEED = '/changelog/rss.xml'

export const Route = createFileRoute('/changelog')({
  loader: ({ context: { i18n } }) => fetchChangelogPage({ data: { lang: i18n.lang } }),
  headers: ({ loaderData }) => ({ 'Cache-Control': loaderData?.some((r) => r.draft) ? 'private, no-store' : 'private, no-cache' }),
  head: ({ loaderData = [], match: { context: { i18n: { t, lang } } } }) => {
    const page = languageHead('/changelog', lang, listLanguages(loaderData))
    const title = t('changelogPage.heading')
    const description = t('changelogPage.description')
    return {
      meta: [
        { title: t('changelogPage.pageTitle') },
        { name: 'description', content: description },
        ...page.meta,
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { name: 'twitter:title', content: title },
        { name: 'twitter:description', content: description },
      ],
      links: [
        ...page.links,
        { rel: 'alternate', type: 'application/rss+xml', title: t('changelogPage.feedTitle'), href: FEED },
      ],
    }
  },
  component: Changelog,
})

function Changelog() {
  const { t, lang, locale } = useI18n()
  const releases = Route.useLoaderData()
  const usedCategories = CATEGORIES.filter((c) => releases.some((r) => r.category.includes(c)))
  const [category, setCategory] = useState<Category | null>(null)
  const shown = category ? releases.filter((r) => r.category.includes(category)) : releases

  return (
    <div className="min-h-dvh bg-white text-zinc-900">
      <OgLocales langs={listLanguages(releases)} />
      <header className="border-b border-zinc-100">
        <div className="mx-auto flex h-16 max-w-[1040px] items-center gap-2 px-5 sm:px-10">
          <GlendyLogo reloadDocument />
          <span className="text-lg text-zinc-400">{t('changelogPage.crumb')}</span>
          <nav aria-label={t('changelogPage.subscribe')} className="ms-auto flex gap-2">
            <a href={FEED} className={`${PILL} max-sm:hidden`}>
              {'RSS'}
            </a>
            <a href={FEED} className={PILL_PRIMARY}>
              {t('changelogPage.subscribe')}
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-5 pt-12 pb-16 sm:px-10">
        <h1 className="font-display text-4xl leading-tight font-bold tracking-tight text-zinc-950 sm:text-[44px]">{t('changelogPage.heading')}</h1>
        <p className="mt-3 max-w-[560px] text-[17px] leading-relaxed text-zinc-600">{t('changelogPage.description')}</p>

        {releases.length > 0 ? (
          <div role="group" aria-label={t('changelogPage.filter')} className="mt-8 flex flex-wrap gap-2">
            {[null, ...usedCategories].map((c) => (
              <button key={c ?? 'all'} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={PILL}>
                {c ?? t('common.all')}
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-8 text-zinc-600">{t('changelogPage.empty')}</p>
        )}

        <ol className="mt-10">
          {shown.map((release) => (
            <li key={release.slug} id={release.slug} className="grid scroll-mt-4 gap-4 border-t border-zinc-200 py-8 md:grid-cols-[150px_1fr] md:gap-7">
              <div className="md:sticky md:top-4 md:self-start">
                <time dateTime={release.date} className="block text-sm font-semibold text-zinc-950">
                  {formatReleaseDate(release.date, locale)}
                </time>
                {release.version === LAUNCH_VERSION && <p className="font-mono text-[13px] text-zinc-500">{release.version}</p>}
                <ul aria-label={t('changelogPage.categories')} className="mt-3 flex flex-wrap gap-1.5 md:flex-col md:items-start">
                  {release.category.map((c) => (
                    <li key={c} className="rounded-full border border-zinc-200 px-2 py-0.5 text-[11px] text-zinc-600">
                      {c}
                    </li>
                  ))}
                </ul>
              </div>
              <article className="min-w-0">
                <h2 {...wordsIn(release.lang, lang)} className="font-display text-[28px] leading-tight font-bold tracking-[-0.4px] text-zinc-950">
                  {release.title}
                  {release.draft ? <span className="ms-2 align-middle rounded-full border border-brand-200 bg-brand-50 px-2 py-0.5 text-xs font-semibold tracking-normal text-brand-700">{t('changelogPage.draft')}</span> : null}
                </h2>
                <p {...wordsIn(release.lang, lang)} className="mt-2 text-base leading-[1.6] text-zinc-600">{release.summary}</p>
                <ReleaseBody release={release} className="mt-4 text-[15px] leading-[1.7]" />
                <div className="mt-6 empty:hidden">
                  <ReleaseVideos release={release} />
                </div>
                {release.prNumbers.length > 0 && <p className="mt-6 text-xs text-zinc-500">{t('changelogPage.shippedIn', { prs: release.prNumbers.map((n) => `#${n}`).join(', ') })}</p>}
              </article>
            </li>
          ))}
        </ol>
      </main>
      <SiteFooter />
    </div>
  )
}
