import { Link } from '@tanstack/react-router'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass } from '#/components/ui'
import type { BlogPost } from '#/lib/blog'
import { formatBlogDate } from '#/lib/blog-format'
import { landingCopy } from '#/lib/site'

export type BlogSummary = Omit<BlogPost, 'html' | 'faq' | 'toc'>

export function PostMeta({ post }: { post: BlogSummary }) {
  return (
    <p className="text-sm text-zinc-500">
      {post.category} · {formatBlogDate(post.publishedAt)} · {post.readingMinutes} min read
    </p>
  )
}

export function PostCard({ post, featured = false, level = 2 }: { post: BlogSummary; featured?: boolean; level?: 2 | 3 }) {
  const Heading = `h${level}` as const
  return (
    <Link
      to="/blog/$slug"
      params={{ slug: post.slug }}
      className={`group flex flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white transition-colors hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${featured ? 'lg:flex-row' : ''}`}
    >
      <img
        src={post.ogImage}
        alt=""
        loading="lazy"
        className={`aspect-[1200/630] w-full border-b border-zinc-100 object-cover ${featured ? 'lg:w-3/5 lg:border-r lg:border-b-0' : ''}`}
      />
      <div className={`flex flex-1 flex-col gap-3 p-6 ${featured ? 'justify-center lg:p-10' : ''}`}>
        <PostMeta post={post} />
        <Heading
          className={`font-display font-extrabold tracking-tight text-balance text-zinc-950 group-hover:text-brand-600 ${featured ? 'text-3xl sm:text-4xl' : 'text-xl'}`}
        >
          {post.title}
        </Heading>
        <p className="text-zinc-600">{post.description}</p>
      </div>
    </Link>
  )
}

/** Sends readers to the landing page's waitlist form. */
export function BlogCta() {
  return (
    <section className="flex flex-col items-start gap-6 rounded-3xl border border-zinc-200 bg-brand-50 p-8 sm:flex-row sm:items-center sm:justify-between sm:p-10">
      <div className="flex items-center gap-4">
        <GlendyMark size={56} mood="happy" />
        <p className="font-display text-2xl font-extrabold tracking-tight text-balance text-zinc-950">
          Turn your next video into a carousel
        </p>
      </div>
      <a href="/#waitlist" className={buttonClass('primary')}>
        {landingCopy.waitlist.cta}
      </a>
    </section>
  )
}
