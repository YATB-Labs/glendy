import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { BlogCta, PostCard } from '#/components/blog-ui'
import { GlendyMark } from '#/components/glendy-mark'
import { OgLocales } from '#/components/og-locales'
import { INPUT } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { languageHead, listLanguages, localizedUrl } from '#/lib/seo'
import { listBlogPostsFn } from '#/server/blog'

export const Route = createFileRoute('/blog/')({
  loader: ({ context: { i18n } }) => listBlogPostsFn({ data: { lang: i18n.lang } }),
  head: ({ loaderData = [], match: { context: { i18n: { t, lang } } } }) => {
    const page = languageHead('/blog', lang, listLanguages(loaderData))
    const title = t('blogPage.pageTitle')
    const description = t('blogPage.description')
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        ...page.meta,
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { name: 'twitter:title', content: title },
        { name: 'twitter:description', content: description },
        {
          'script:ld+json': {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: title,
            description,
            inLanguage: lang,
            url: page.url,
            mainEntity: {
              '@type': 'Blog',
              name: t('blogPage.siteName'),
              url: page.url,
              blogPost: loaderData.map((p) => ({
                '@type': 'BlogPosting',
                headline: p.title,
                url: localizedUrl(`/blog/${p.slug}`, p.lang),
                inLanguage: p.lang,
                datePublished: p.publishedAt,
                dateModified: p.updatedAt,
                description: p.description,
              })),
            },
          },
        },
      ],
      links: page.links,
    }
  },
  component: BlogIndex,
})

function BlogIndex() {
  const posts = Route.useLoaderData()
  const { t } = useI18n()
  // Null shows every category.
  const [category, setCategory] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const categories = [null, ...new Set(posts.map((p) => p.category))]
  const needle = query.trim().toLowerCase()
  const matches = posts.filter(
    (p) =>
      (category === null || p.category === category) &&
      (!needle || `${p.title} ${p.description} ${p.tags.join(' ')}`.toLowerCase().includes(needle)),
  )
  const filtering = category !== null || needle !== ''
  const featured = filtering ? undefined : (matches.find((p) => p.featured) ?? matches[0])
  const rest = matches.filter((p) => p !== featured)

  return (
    <div className="mx-auto max-w-6xl px-4 pt-14 pb-20 sm:pt-20">
      <OgLocales langs={listLanguages(posts)} />
      <h1 className="font-display text-5xl font-extrabold tracking-tight text-balance sm:text-7xl">
        {t('blogPage.siteName')}
      </h1>

      {posts.length === 0 ? (
        <div className="mt-16 flex flex-col items-center gap-4 py-16 text-center">
          <GlendyMark size={96} mood="idle" alt="" />
          <p className="font-display text-xl font-semibold text-zinc-950">{t('blogPage.empty')}</p>
        </div>
      ) : (
        <>
          <div className="mt-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('blogPage.category')}>
              {categories.map((c) => (
                <button
                  key={c ?? ''}
                  type="button"
                  aria-pressed={c === category}
                  onClick={() => setCategory(c)}
                  className={`h-9 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${c === category ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 text-zinc-600 hover:border-zinc-400 hover:text-zinc-950'}`}
                >
                  {c ?? t('common.all')}
                </button>
              ))}
            </div>
            <input
              type="search"
              aria-label={t('blogPage.search')}
              placeholder={t('blogPage.searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={`${INPUT} sm:max-w-xs`}
            />
          </div>

          {matches.length === 0 ? (
            <p className="mt-16 text-center text-zinc-600">{t('blogPage.noMatches')}</p>
          ) : (
            <div className="mt-8 space-y-6">
              {featured && <PostCard post={featured} featured />}
              {rest.length > 0 && (
                <div className="grid gap-6 sm:grid-cols-2">
                  {rest.map((p) => (
                    <PostCard key={p.slug} post={p} />
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="mt-16">
            <BlogCta />
          </div>
        </>
      )}
    </div>
  )
}
