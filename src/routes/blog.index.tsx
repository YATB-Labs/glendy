import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { BlogCta, PostCard } from '#/components/blog-ui'
import { GlendyMark } from '#/components/glendy-mark'
import { INPUT } from '#/components/ui'
import { blogUrl } from '#/lib/blog-format'
import { siteConfig } from '#/lib/site'
import { listBlogPostsFn } from '#/server/blog'

const description = `Guides for creators on turning videos into carousels and growing on Instagram and TikTok, from ${siteConfig.name}.`

export const Route = createFileRoute('/blog/')({
  loader: () => listBlogPostsFn(),
  head: ({ loaderData }) => {
    const title = `Blog | ${siteConfig.name}`
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        { property: 'og:url', content: blogUrl() },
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
            url: blogUrl(),
            mainEntity: {
              '@type': 'Blog',
              name: `${siteConfig.name} blog`,
              url: blogUrl(),
              blogPost: (loaderData ?? []).map((p) => ({
                '@type': 'BlogPosting',
                headline: p.title,
                url: blogUrl(`/${p.slug}`),
                datePublished: p.publishedAt,
                dateModified: p.updatedAt,
                description: p.description,
              })),
            },
          },
        },
      ],
      links: [{ rel: 'canonical', href: blogUrl() }],
    }
  },
  component: BlogIndex,
})

const ALL = 'All'

function BlogIndex() {
  const posts = Route.useLoaderData()
  const [category, setCategory] = useState(ALL)
  const [query, setQuery] = useState('')

  const categories = [ALL, ...new Set(posts.map((p) => p.category))]
  const needle = query.trim().toLowerCase()
  const matches = posts.filter(
    (p) =>
      (category === ALL || p.category === category) &&
      (!needle || `${p.title} ${p.description} ${p.tags.join(' ')}`.toLowerCase().includes(needle)),
  )
  const filtering = category !== ALL || needle !== ''
  const featured = filtering ? undefined : (matches.find((p) => p.featured) ?? matches[0])
  const rest = matches.filter((p) => p !== featured)

  return (
    <div className="mx-auto max-w-6xl px-4 pt-14 pb-20 sm:pt-20">
      <h1 className="font-display text-5xl font-extrabold tracking-tight text-balance sm:text-7xl">
        {siteConfig.name} blog
      </h1>

      {posts.length === 0 ? (
        <div className="mt-16 flex flex-col items-center gap-4 py-16 text-center">
          <GlendyMark size={96} mood="idle" alt="" />
          <p className="font-display text-xl font-semibold text-zinc-950">No posts yet</p>
        </div>
      ) : (
        <>
          <div className="mt-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Category">
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={c === category}
                  onClick={() => setCategory(c)}
                  className={`h-9 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${c === category ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 text-zinc-600 hover:border-zinc-400 hover:text-zinc-950'}`}
                >
                  {c}
                </button>
              ))}
            </div>
            <input
              type="search"
              aria-label="Search posts"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={`${INPUT} sm:max-w-xs`}
            />
          </div>

          {matches.length === 0 ? (
            <p className="mt-16 text-center text-zinc-600">No posts match your search. Clear the filters to see all posts.</p>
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
