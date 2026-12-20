import { Marked } from 'marked'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'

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
  draft: z.boolean().default(false),
})

export type TocEntry = { id: string; text: string; depth: 2 | 3 }
export type BlogPost = z.infer<typeof frontmatter> & { html: string; toc: TocEntry[]; readingMinutes: number }

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

// Relative and scheme-less URLs pass; only these absolute schemes are allowed. Browsers drop tabs, newlines and other
// control characters from a URL, so test only its printable ASCII: `java\tscript:` is `javascript:`.
const safeUrl = (href: string) => {
  const url = href.replace(/[^\x21-\x7e]/g, '')
  return /^(?:https?:|mailto:)/i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url)
}

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'section'

// Filled by the heading renderer during one synchronous parse, then read back by render().
let toc: TocEntry[] = []

const marked = new Marked({
  gfm: true,
  renderer: {
    // Raw HTML in a post is shown as text, so a post cannot inject scripts.
    html: ({ text }) => escapeHtml(text),
    // The post title is the page's only h1.
    heading(this, { tokens, depth }) {
      const level = Math.min(Math.max(depth, 2), 6)
      const inner = this.parser.parseInline(tokens)
      if (level > 3) return `<h${level}>${inner}</h${level}>\n`
      const text = tokens.map((t) => ('text' in t ? t.text : t.raw)).join('')
      const base = slugify(text)
      let id = base
      for (let n = 2; toc.some((e) => e.id === id); n++) id = `${base}-${n}`
      toc.push({ id, text, depth: level as 2 | 3 })
      return `<h${level} id="${id}">${inner}</h${level}>\n`
    },
    link(this, { href, title, tokens }) {
      const text = this.parser.parseInline(tokens)
      if (!safeUrl(href)) return text
      return `<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${text}</a>`
    },
    image({ href, title, text }) {
      if (!safeUrl(href)) return ''
      return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''} loading="lazy">`
    },
  },
})

function render(md: string) {
  toc = []
  // Tables scroll sideways on small screens. Raw HTML is escaped, so these tags can only come from marked.
  const html = marked
    .parse(md, { async: false })
    .replace(/<table>/g, '<div class="blog-table"><table>')
    .replace(/<\/table>/g, '</table></div>')
  return { html, toc }
}

export const renderMarkdown = (md: string): string => render(md).html

export function readingMinutes(md: string): number {
  return Math.max(1, Math.ceil(md.split(/\s+/).filter(Boolean).length / 200))
}

export function parseBlogPost(path: string, raw: string): BlogPost {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (!match) throw new Error(`${path}: missing frontmatter`)
  const parsed = frontmatter.safeParse(parseYaml(match[1]))
  if (!parsed.success) throw new Error(`${path}: invalid frontmatter: ${parsed.error.message}`)
  const basename = path.split('/').pop()!.replace(/\.md$/, '')
  if (parsed.data.slug !== basename) throw new Error(`${path}: slug "${parsed.data.slug}" must match the file name`)
  const body = match[2]
  const { html, toc } = render(body)
  return { ...parsed.data, html, toc, readingMinutes: readingMinutes(body) }
}

const posts = Object.entries(
  import.meta.glob<string>('/content/blog/*.md', { query: '?raw', import: 'default', eager: true }),
)
  .map(([path, raw]) => parseBlogPost(path, raw))
  .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug))

// Read DEV at call time so tests can stub it. Drafts show in dev only.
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
