import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { DEFAULT_LOCALE, LOCALE_CODES, type Locale } from '#/i18n/config'
import { keepSizes } from '#/i18n/sizes'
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
/** A translation repeats the post's fields and names the English it was made from (`npm run content:source`). */
const translatedFrontmatter = frontmatter.extend({ sourceHash: z.string().regex(/^[0-9a-f]{12}$/) })

export type BlogPost = z.infer<typeof frontmatter> & {
  /** True for a post in content/blog/drafts/. */
  draft: boolean
  toc: TocEntry[]
  readingMinutes: number
  /** The language of its words: English when the page's language has no translation. */
  lang: Locale
  /** Every language it can be read in, English included. */
  langs: Locale[]
}

export function readingMinutes(md: string): number {
  return Math.max(1, Math.ceil(md.split(/\s+/).filter(Boolean).length / 200))
}

function readFile<T extends z.ZodType>(path: string, raw: string, schema: T) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (!match) throw new Error(`${path}: missing frontmatter`)
  const parsed = schema.safeParse(parseYaml(match[1]))
  if (!parsed.success) throw new Error(`${path}: invalid frontmatter: ${parsed.error.message}`)
  return { fields: parsed.data, body: match[2] }
}

/** A post from its file's text and the `toc` its compiled module exports (src/lib/blog-headings.ts). */
export function parseBlogPost(path: string, raw: string, toc: TocEntry[]): BlogPost {
  const { fields, body } = readFile(path, raw, frontmatter)
  const basename = path.split('/').pop()!.replace(/\.mdx$/, '')
  if (fields.slug !== basename) throw new Error(`${path}: slug "${fields.slug}" must match the file name`)
  const langs = LOCALE_CODES.filter((lang) => lang === DEFAULT_LOCALE || translationPath(fields.slug, lang) in translatedRaws)
  return { ...fields, draft: path.includes('/drafts/'), toc, readingMinutes: readingMinutes(body), lang: DEFAULT_LOCALE, langs }
}

/** A translation's frontmatter, checked. */
export const parseBlogTranslation = (path: string, raw: string) => readFile(path, raw, translatedFrontmatter).fields

const translationPath = (slug: string, lang: Locale) => `/content/blog/${slug}/${lang}.mdx`
// Loaded when a page in their language is, since every language of every post would slow the Worker's start.
const translatedRaws = import.meta.glob<string>(['/content/blog/*/*.mdx', '!/content/blog/drafts/*'], { query: '?raw', import: 'default' })
const translatedTocs = import.meta.glob<TocEntry[]>(['/content/blog/*/*.mdx', '!/content/blog/drafts/*'], { import: 'toc' })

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

/** The post with a language's words, or as it is, in English, when it has no translation. Everything but the words is the English post's. */
export async function translateBlogPost(post: BlogPost, lang: Locale): Promise<BlogPost> {
  const path = translationPath(post.slug, lang)
  if (!(path in translatedRaws)) return post
  const [raw, toc] = await Promise.all([translatedRaws[path](), translatedTocs[path]()])
  const { title, description, tldr, tags, faq } = parseBlogTranslation(path, keepSizes(raw, lang))
  return { ...post, title, description, tldr, tags, faq, toc, lang }
}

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
