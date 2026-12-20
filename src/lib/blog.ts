import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import type { TocEntry } from './blog-headings'

const frontmatter = z.strictObject({
  title: z.string().min(1),
  description: z.string().min(1),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  publishedAt: z.iso.date(),
  updatedAt: z.iso.date(),
  author: z.string().min(1),
  /** The direct answer, shown in a box near the top and sent as the Article's abstract. */
  tldr: z.string().min(1).optional(),
  // Lowercase, so one topic never shows as two filter pills.
  category: z.string().regex(/^[a-z0-9]+(?: [a-z0-9]+)*$/),
  featured: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  // A path under public/, 1200x630 to match the size the root head declares.
  ogImage: z.string().startsWith('/'),
  faq: z.array(z.strictObject({ question: z.string().min(1), answer: z.string().min(1) })).default([]),
})

/** `draft` is true for a post in content/blog/drafts/. */
export type BlogPost = z.infer<typeof frontmatter> & { draft: boolean; toc: TocEntry[]; readingMinutes: number }

export function readingMinutes(md: string): number {
  return Math.max(1, Math.ceil(md.split(/\s+/).filter(Boolean).length / 200))
}

/** A post from its file's text and the `toc` its compiled module exports (src/lib/blog-headings.ts). */
export function parseBlogPost(path: string, raw: string, toc: TocEntry[]): BlogPost {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (!match) throw new Error(`${path}: missing frontmatter`)
  const parsed = frontmatter.safeParse(parseYaml(match[1]))
  if (!parsed.success) throw new Error(`${path}: invalid frontmatter: ${parsed.error.message}`)
  const basename = path.split('/').pop()!.replace(/\.mdx$/, '')
  if (parsed.data.slug !== basename) throw new Error(`${path}: slug "${parsed.data.slug}" must match the file name`)
  return { ...parsed.data, draft: path.includes('/drafts/'), toc, readingMinutes: readingMinutes(match[2]) }
}

// Drafts are globbed in dev only, so a production build never contains them.
const tocs = {
  ...import.meta.glob<TocEntry[]>('/content/blog/*.mdx', { import: 'toc', eager: true }),
  ...(import.meta.env.DEV ? import.meta.glob<TocEntry[]>('/content/blog/drafts/*.mdx', { import: 'toc', eager: true }) : {}),
}
const raws = {
  ...import.meta.glob<string>('/content/blog/*.mdx', { query: '?raw', import: 'default', eager: true }),
  ...(import.meta.env.DEV ? import.meta.glob<string>('/content/blog/drafts/*.mdx', { query: '?raw', import: 'default', eager: true }) : {}),
}
const posts = Object.entries(raws)
  .map(([path, raw]) => parseBlogPost(path, raw, tocs[path]))
  .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug))

// Read DEV at call time so tests can stub it.
const visible = () => posts.filter((p) => !p.draft || import.meta.env.DEV)

export const getAllBlogPosts = (): BlogPost[] => visible()
export const getBlogPostBySlug = (slug: string): BlogPost | null => visible().find((p) => p.slug === slug) ?? null

/** Up to `limit` other posts: same category first, then shared tags, then newest. `posts` is newest first. */
export function relatedBlogPosts<T extends Pick<BlogPost, 'slug' | 'category' | 'tags'>>(post: T, posts: T[], limit = 3): T[] {
  const score = (p: T) => (p.category === post.category ? 100 : 0) + p.tags.filter((t) => post.tags.includes(t)).length
  return posts
    .filter((p) => p.slug !== post.slug)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => score(b.p) - score(a.p) || a.i - b.i)
    .slice(0, limit)
    .map(({ p }) => p)
}
