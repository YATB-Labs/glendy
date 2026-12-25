import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { BlogCta, PostCard } from '#/components/blog-ui'
import { PostBody, loadPostBody } from '#/components/blog/post-body'
import { OgLocales } from '#/components/og-locales'
import { useI18n } from '#/i18n/react'
import { wordsIn } from '#/i18n/resolve'
import { formatBlogDate } from '#/lib/blog-format'
import { languageHead, localizedUrl } from '#/lib/seo'
import { siteConfig } from '#/lib/site'
import { getBlogPostFn } from '#/server/blog'

const logo = `${siteConfig.url}/android-chrome-512x512.png`

export const Route = createFileRoute('/blog/$slug')({
  loader: async ({ params, context: { i18n } }) => {
    const found = await getBlogPostFn({ data: { slug: params.slug, lang: i18n.lang } })
    if (!found) throw notFound()
    await loadPostBody(found.post)
    return found
  },
  head: ({ loaderData, match: { context: { i18n: { t, lang } } } }) => {
    if (!loaderData) return {}
    const { post } = loaderData
    const { url, meta, links } = languageHead(`/blog/${post.slug}`, lang, post.langs)
    const title = `${post.title} | ${siteConfig.name}`
    const image = `${siteConfig.url}${post.ogImage}`
    return {
      meta: [
        { title },
        { name: 'description', content: post.description },
        { property: 'og:type', content: 'article' },
        ...meta,
        { property: 'og:title', content: post.title },
        { property: 'og:description', content: post.description },
        { property: 'og:image', content: image },
        { property: 'og:image:alt', content: post.title },
        { property: 'article:published_time', content: post.publishedAt },
        { property: 'article:modified_time', content: post.updatedAt },
        { name: 'twitter:title', content: post.title },
        { name: 'twitter:description', content: post.description },
        { name: 'twitter:image', content: image },
        {
          'script:ld+json': {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: post.title,
            description: post.description,
            inLanguage: post.lang,
            ...(post.tldr && { abstract: post.tldr }),
            image,
            datePublished: post.publishedAt,
            dateModified: post.updatedAt,
            author: { '@type': 'Person', name: post.author },
            publisher: { '@type': 'Organization', name: siteConfig.name, logo: { '@type': 'ImageObject', url: logo } },
            mainEntityOfPage: { '@type': 'WebPage', '@id': url },
            articleSection: post.category,
            keywords: post.tags.join(', '),
          },
        },
        {
          'script:ld+json': {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: siteConfig.name, item: siteConfig.url },
              { '@type': 'ListItem', position: 2, name: t('blogPage.navBlog'), item: localizedUrl('/blog', post.lang) },
              { '@type': 'ListItem', position: 3, name: post.title, item: url },
            ],
          },
        },
        ...(post.faq.length
          ? [
              {
                'script:ld+json': {
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  inLanguage: post.lang,
                  mainEntity: post.faq.map((f) => ({
                    '@type': 'Question',
                    name: f.question,
                    acceptedAnswer: { '@type': 'Answer', text: f.answer },
                  })),
                },
              },
            ]
          : []),
      ],
      links,
    }
  },
  component: BlogPostPage,
})

// Prose styling lives here as arbitrary variants, since the project has no typography plugin.
const PROSE = [
  'text-lg leading-relaxed text-zinc-700',
  '[&_h2]:mt-14 [&_h2]:scroll-mt-24 [&_h2]:font-display [&_h2]:text-3xl [&_h2]:font-extrabold [&_h2]:tracking-tight [&_h2]:text-zinc-950',
  '[&_h3]:mt-10 [&_h3]:scroll-mt-24 [&_h3]:font-display [&_h3]:text-xl [&_h3]:font-bold [&_h3]:text-zinc-950',
  '[&_p]:mt-5 [&_a]:font-medium [&_a]:text-brand-600 [&_a]:underline [&_a]:underline-offset-2 [&_a:hover]:text-brand-700',
  '[&_strong]:font-semibold [&_strong]:text-zinc-950',
  '[&_ul]:mt-5 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:ps-6 [&_ol]:mt-5 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:ps-6',
  '[&_:not(pre)>code]:rounded-md [&_:not(pre)>code]:bg-zinc-100 [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[0.9em] [&_:not(pre)>code]:text-zinc-900',
  '[&_pre]:mt-6 [&_pre]:overflow-x-auto [&_pre]:rounded-2xl [&_pre]:bg-zinc-950 [&_pre]:p-5 [&_pre]:text-sm [&_pre]:leading-relaxed [&_pre]:text-zinc-100',
  '[&_blockquote]:mt-6 [&_blockquote]:border-s-4 [&_blockquote]:border-brand-500 [&_blockquote]:ps-5 [&_blockquote]:text-zinc-600 [&_blockquote]:italic',
  '[&_img]:mt-8 [&_img]:rounded-2xl [&_img]:border [&_img]:border-zinc-200',
  '[&_.blog-table]:mt-6 [&_.blog-table]:overflow-x-auto [&_.blog-table]:rounded-2xl [&_.blog-table]:border [&_.blog-table]:border-zinc-200',
  '[&_table]:w-full [&_table]:text-start [&_table]:text-base [&_th]:border-b [&_th]:border-zinc-200 [&_th]:bg-zinc-50 [&_th]:px-4 [&_th]:py-3 [&_th]:font-semibold [&_th]:whitespace-nowrap [&_th]:text-zinc-950',
  '[&_td]:border-b [&_td]:border-zinc-100 [&_td]:px-4 [&_td]:py-3 [&_tr:last-child_td]:border-b-0',
].join(' ')

function BlogPostPage() {
  const { post, related } = Route.useLoaderData()
  const { t, lang, locale } = useI18n()
  const words = wordsIn(post.lang, lang)

  return (
    <div className="mx-auto max-w-6xl px-4 pt-10 pb-20">
      <OgLocales langs={post.langs} />
      <nav aria-label={t('blogPage.breadcrumb')} className="text-sm text-zinc-500">
        <ol className="flex flex-wrap items-center gap-x-2">
          <li>
            <Link to="/" reloadDocument className="hover:text-zinc-950">
              {siteConfig.name}
            </Link>
          </li>
          <li aria-hidden>/</li>
          <li>
            <Link to="/blog" className="hover:text-zinc-950">
              {t('blogPage.breadcrumbBlog')}
            </Link>
          </li>
          <li aria-hidden>/</li>
          <li aria-current="page" {...words} className="max-w-full truncate text-zinc-950">
            {post.title}
          </li>
        </ol>
      </nav>

      <div className="mt-10 lg:grid lg:grid-cols-[14rem_minmax(0,44rem)] lg:gap-14">
        {post.toc.length > 0 && (
          <aside className="hidden lg:block">
            <nav aria-label={t('blogPage.contents')} className="sticky top-8 text-sm">
              <p className="font-display font-bold text-zinc-950">{t('blogPage.onThisPage')}</p>
              <ul {...words} className="mt-3 space-y-2 border-s border-zinc-200">
                {post.toc.map((e) => (
                  <li key={e.id}>
                    <a
                      href={`#${e.id}`}
                      className={`block text-zinc-500 hover:text-zinc-950 ${e.depth === 3 ? 'ps-7' : 'ps-4'}`}
                    >
                      {e.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </aside>
        )}

        <article className={`wrap-break-word ${post.toc.length > 0 ? '' : 'lg:col-start-2'}`}>
          <header>
            <p className="text-sm font-medium text-brand-700">{post.category}</p>
            <h1 {...words} className="mt-3 font-display text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
              {post.title}
            </h1>
            <p className="mt-5 text-sm text-zinc-500">
              <bdi>{post.author}</bdi> · {siteConfig.name}
              <br />
              {t('blogPage.published', { date: formatBlogDate(post.publishedAt, locale) })}
              {post.updatedAt !== post.publishedAt && <> · {t('blogPage.updated', { date: formatBlogDate(post.updatedAt, locale) })}</>} ·{' '}
              {t('blogPage.minRead', { minutes: post.readingMinutes })}
            </p>
          </header>

          {post.tldr && (
            <aside className="mt-8 rounded-2xl border border-zinc-200 p-6">
              <h2 className="font-display text-sm font-bold tracking-wide text-brand-700 uppercase">{t('blogPage.tldr')}</h2>
              <p {...words} className="mt-2 text-lg text-zinc-950">{post.tldr}</p>
            </aside>
          )}

          <div {...words} className={`mt-8 ${PROSE}`}>
            <PostBody post={post} />
          </div>

          {post.tags.length > 0 && (
            <ul {...words} className="mt-12 flex flex-wrap gap-2">
              {post.tags.map((t) => (
                <li key={t} className="rounded-full border border-zinc-200 px-3 py-1 text-sm text-zinc-600">
                  {t}
                </li>
              ))}
            </ul>
          )}

          {post.faq.length > 0 && (
            <section className="mt-14">
              <h2 className="font-display text-3xl font-extrabold tracking-tight">{t('blogPage.faq')}</h2>
              <div {...words} className="mt-6 divide-y divide-zinc-200 border-y border-zinc-200">
                {post.faq.map((f) => (
                  <details key={f.question} className="group py-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-lg font-bold text-zinc-950 [&::-webkit-details-marker]:hidden">
                      {f.question}
                      <span aria-hidden className="text-zinc-400 transition-transform group-open:rotate-45 motion-reduce:transition-none">
                        +
                      </span>
                    </summary>
                    <p className="mt-3 text-zinc-700">{f.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}
        </article>
      </div>

      {related.length > 0 && (
        <section className="mt-20">
          <h2 className="font-display text-2xl font-extrabold tracking-tight">{t('blogPage.related')}</h2>
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((p) => (
              <PostCard key={p.slug} post={p} level={3} />
            ))}
          </div>
        </section>
      )}

      <div className="mt-16">
        <BlogCta />
      </div>
    </div>
  )
}
