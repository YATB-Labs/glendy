import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getAllBlogPosts, getBlogPostBySlug, relatedBlogPosts } from '#/lib/blog'

// The index and related lists don't show the body or FAQ.
const summary = ({ html: _html, faq: _faq, toc: _toc, ...post }: ReturnType<typeof getAllBlogPosts>[number]) => post

/** The blog index. Public. */
export const listBlogPostsFn = createServerFn({ method: 'GET' }).handler(() => getAllBlogPosts().map(summary))

/** One blog post by slug with its related posts, or null. Public. */
export const getBlogPostFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string() }))
  .handler(({ data }) => {
    const post = getBlogPostBySlug(data.slug)
    if (!post) return null
    return { post, related: relatedBlogPosts(post, getAllBlogPosts()).map(summary) }
  })
