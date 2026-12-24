import { Link } from '@tanstack/react-router'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { wordsIn } from '#/i18n/resolve'
import type { BlogPost } from '#/lib/blog'
import { formatBlogDate } from '#/lib/blog-format'

type BlogSummary = Omit<BlogPost, 'faq' | 'toc'>

export function PostCard({ post, featured = false, level = 2 }: { post: BlogSummary; featured?: boolean; level?: 2 | 3 }) {
  const { t, lang, locale } = useI18n()
  const Heading = `h${level}` as const
  const words = wordsIn(post.lang, lang)
  const className = `group flex flex-col gap-3 rounded-3xl border border-zinc-200 transition-colors hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${featured ? 'bg-brand-50 p-8 sm:p-12' : 'bg-white p-6 sm:p-8'}`
  const content = (
    <>
      <p className="text-sm text-zinc-500">
        <bdi>{post.category}</bdi> · {formatBlogDate(post.publishedAt, locale)} · {t('blogPage.minRead', { minutes: post.readingMinutes })}
      </p>
      <Heading
        className={`font-display font-extrabold tracking-tight text-balance text-zinc-950 group-hover:text-brand-700 ${featured ? 'max-w-3xl text-3xl sm:text-5xl' : 'text-xl sm:text-2xl'}`}
      >
        {/* On a span, so English lines up with the rest of a right-to-left card. */}
        <span {...words}>{post.title}</span>
      </Heading>
      <p className={`text-zinc-600 ${featured ? 'max-w-2xl text-lg' : ''}`}>
        <span {...words}>{post.description}</span>
      </p>
    </>
  )
  // A post without a translation opens at its English URL. The router would put this page's language on it.
  return post.lang === lang ? (
    <Link to="/blog/$slug" params={{ slug: post.slug }} className={className}>
      {content}
    </Link>
  ) : (
    <a href={`/blog/${post.slug}`} hrefLang={post.lang} className={className}>
      {content}
    </a>
  )
}

export function BlogCta() {
  const { t } = useI18n()
  return (
    <section className="flex flex-col items-start gap-6 rounded-3xl border border-zinc-200 bg-brand-50 p-8 sm:flex-row sm:items-center sm:justify-between sm:p-10">
      <div className="flex items-center gap-4">
        <GlendyMark size={56} mood="happy" />
        <p className="font-display text-2xl font-extrabold tracking-tight text-balance text-zinc-950">
          {t('blogPage.ctaHeadline')}
        </p>
      </div>
      <Link to="/signup" reloadDocument className={buttonClass('primary')}>
        {t('landing.ctaStart')}
      </Link>
    </section>
  )
}
