import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { getAllBlogPosts, getBlogPostBySlug } from '#/lib/blog'

/** The blog index. Public. Drops the body and FAQ, which the index does not show. */
export const listBlogPostsFn = createServerFn({ method: 'GET' }).handler(() =>
  getAllBlogPosts().map(({ html: _html, faq: _faq, ...post }) => post),
)

/** One blog post by slug, or null. Public. */
export const getBlogPostFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string() }))
  .handler(({ data }) => getBlogPostBySlug(data.slug))
