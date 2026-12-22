import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { PILL, PILL_PRIMARY, ReleaseBody, ReleaseVideos } from '#/components/changelog'
import { GlendyLogo } from '#/components/ui'
import { CATEGORIES, formatReleaseDate, type Category } from '#/lib/changelog'
import { siteConfig } from '#/lib/site'
import { fetchReleases } from '#/server/changelog-functions'

const title = `what's new in ${siteConfig.name}`
const description = 'Every release, with a short video and a full walkthrough from Thomas.'
const url = `${siteConfig.url}/changelog`
const FEED = '/changelog/rss.xml'

export const Route = createFileRoute('/changelog')({
  loader: () => fetchReleases({ data: {} }),
  head: () => ({
    meta: [
      { title: `Changelog | ${siteConfig.name}` },
      { name: 'description', content: description },
      { property: 'og:url', content: url },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { name: 'twitter:title', content: title },
      { name: 'twitter:description', content: description },
    ],
    links: [
      { rel: 'canonical', href: url },
      { rel: 'alternate', type: 'application/rss+xml', title: `${siteConfig.name} changelog`, href: FEED },
    ],
  }),
  component: Changelog,
})

function Changelog() {
  const releases = Route.useLoaderData()
  const usedCategories = CATEGORIES.filter((c) => releases.some((r) => r.category.includes(c)))
  const [category, setCategory] = useState<Category | null>(null)
  const shown = category ? releases.filter((r) => r.category.includes(category)) : releases

  return (
    <div className="min-h-dvh bg-white text-zinc-900">
      <header className="border-b border-zinc-100">
        <div className="mx-auto flex h-16 max-w-[1040px] items-center gap-2 px-5 sm:px-10">
          <GlendyLogo />
          <span className="text-lg text-zinc-400">/ changelog</span>
          <nav aria-label="Subscribe" className="ml-auto flex gap-2">
            <a href={FEED} className={`${PILL} max-sm:hidden`}>
              RSS
            </a>
            <a href={FEED} className={PILL_PRIMARY}>
              Subscribe
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-5 pt-12 pb-16 sm:px-10">
        <h1 className="font-display text-4xl leading-tight font-bold tracking-[-1px] text-zinc-950 sm:text-[44px]">{title}</h1>
        <p className="mt-3 max-w-[560px] text-[17px] leading-relaxed text-zinc-600">{description}</p>

        {releases.length > 0 ? (
          <div role="group" aria-label="Filter by category" className="mt-8 flex flex-wrap gap-2">
            {[null, ...usedCategories].map((c) => (
              <button key={c ?? 'all'} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={PILL}>
                {c ?? 'All'}
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-8 text-zinc-600">No releases yet.</p>
        )}

        <ol className="mt-10">
          {shown.map((release) => (
            <li key={release.slug} id={release.slug} className="grid scroll-mt-4 gap-4 border-t border-zinc-200 py-8 md:grid-cols-[150px_1fr] md:gap-7">
              <div className="md:sticky md:top-4 md:self-start">
                <time dateTime={release.date} className="block text-sm font-semibold text-zinc-950">
                  {formatReleaseDate(release.date)}
                </time>
                <p className="font-mono text-[13px] text-zinc-500">{release.version}</p>
                <ul aria-label="Categories" className="mt-3 flex flex-wrap gap-1.5 md:flex-col md:items-start">
                  {release.category.map((c) => (
                    <li key={c} className="rounded-full border border-zinc-200 px-2 py-0.5 text-[11px] text-zinc-600">
                      {c}
                    </li>
                  ))}
                </ul>
              </div>
              <article className="min-w-0">
                <h2 className="font-display text-[28px] leading-tight font-bold tracking-[-0.4px] text-zinc-950">{release.title}</h2>
                <p className="mt-2 text-base leading-[1.6] text-zinc-600">{release.summary}</p>
                <ReleaseBody body={release.body} className="mt-4 text-[15px] leading-[1.7]" />
                <div className="mt-6 empty:hidden">
                  <ReleaseVideos release={release} />
                </div>
                {release.prNumbers.length > 0 && <p className="mt-6 text-xs text-zinc-500">Shipped in {release.prNumbers.map((n) => `#${n}`).join(', ')}</p>}
              </article>
            </li>
          ))}
        </ol>
      </main>
    </div>
  )
}
