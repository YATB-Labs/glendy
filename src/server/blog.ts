import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { LOCALE_CODES } from '#/i18n/config'
import { getAllBlogPosts, getBlogPostBySlug, relatedBlogPosts, translateBlogPost, type BlogPost } from '#/lib/blog'

const lang = z.enum(LOCALE_CODES)

// The index and related lists don't show the body or FAQ.
const summary = async (post: BlogPost, language: z.infer<typeof lang>) => {
  const { faq: _faq, toc: _toc, ...rest } = await translateBlogPost(post, language)
  return rest
}

/** The blog index in a language, with the English of each post that has no translation. Public. */
export const listBlogPostsFn = createServerFn({ method: 'GET' })
  .validator(z.object({ lang }))
  .handler(({ data }) => Promise.all(getAllBlogPosts().map((post) => summary(post, data.lang))))

/** One blog post by slug with its related posts, in a language or else in English, or null. Public. */
export const getBlogPostFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string(), lang }))
  .handler(async ({ data }) => {
    const post = getBlogPostBySlug(data.slug)
    if (!post) return null
    // Picked by the English tags, so every language relates the same posts.
    const related = relatedBlogPosts(post, getAllBlogPosts())
    return { post: await translateBlogPost(post, data.lang), related: await Promise.all(related.map((p) => summary(p, data.lang))) }
  })
