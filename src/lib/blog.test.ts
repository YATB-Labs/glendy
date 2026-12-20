import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAllBlogPosts, getBlogPostBySlug, parseBlogPost, relatedBlogPosts, renderMarkdown } from './blog'

const fm = (extra = '', slug = 'hello-world') =>
  `---\ntitle: Hello\ndescription: A post\nslug: ${slug}\npublishedAt: 2026-12-20\nupdatedAt: 2026-12-21\nauthor: Thomas Kim\ncategory: guides\nogImage: /og-image.png\n${extra}---\n`

afterEach(() => vi.unstubAllEnvs())

describe('parseBlogPost', () => {
  it('parses fields, defaults and reading time', () => {
    const post = parseBlogPost('/content/blog/hello-world.md', `${fm()}\n${'word '.repeat(450)}`)
    expect(post).toMatchObject({
      title: 'Hello',
      slug: 'hello-world',
      publishedAt: '2026-12-20',
      tags: [],
      faq: [],
      draft: false,
      featured: false,
      category: 'guides',
      readingMinutes: 3,
    })
    expect(post.html).toContain('<p>')
  })

  it('rejects a missing required field', () => {
    const raw = fm().replace('title: Hello\n', '')
    expect(() => parseBlogPost('/content/blog/hello-world.md', raw)).toThrow(/hello-world\.md/)
  })

  it('rejects a slug that differs from the file name', () => {
    expect(() => parseBlogPost('/content/blog/other.md', fm())).toThrow(/other\.md/)
  })

  it('rejects a capitalized category, so one topic never splits into two filters', () => {
    expect(() => parseBlogPost('/content/blog/hello-world.md', fm().replace('category: guides', 'category: Guides'))).toThrow(/category/)
  })
})

describe('renderMarkdown', () => {
  it('renders # as h2 and never emits h1', () => {
    const html = renderMarkdown('# Title\n\n### Sub')
    expect(html).toContain('<h2 id="title">Title</h2>')
    expect(html).toContain('<h3 id="sub">Sub</h3>')
    expect(html).not.toContain('<h1')
  })

  it('gives h2 and h3 stable de-duplicated ids and a toc', () => {
    const post = parseBlogPost('/content/blog/hello-world.md', `${fm()}\n## Why it works\n\n### Why it works\n\n#### Skipped`)
    expect(post.html).toContain('<h2 id="why-it-works">')
    expect(post.html).toContain('<h3 id="why-it-works-2">')
    expect(post.toc).toEqual([
      { id: 'why-it-works', text: 'Why it works', depth: 2 },
      { id: 'why-it-works-2', text: 'Why it works', depth: 3 },
    ])
  })

  it('wraps tables for horizontal scroll', () => {
    expect(renderMarkdown('| a | b |\n| - | - |\n| 1 | 2 |')).toMatch(/<div class="blog-table"><table>[\s\S]*<\/table><\/div>/)
  })

  it('escapes raw HTML', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\nhi <script>x</script>')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
  })

  it('drops unsafe link and image URLs but keeps safe ones', () => {
    expect(renderMarkdown('[x](javascript:alert(1))')).not.toContain('href')
    expect(renderMarkdown('[x](<java\tscript:alert(1)>)')).not.toContain('href')
    expect(renderMarkdown('![x](data:text/html;base64,AAAA)')).not.toContain('<img')
    expect(renderMarkdown('[a](https://glendy.ai) [b](/blog) [c](#top)')).toContain('href="https://glendy.ai"')
    expect(renderMarkdown('[b](/blog)')).toContain('href="/blog"')
  })

  it('keeps image alt text and lazy loading', () => {
    expect(renderMarkdown('![A cat](/cat.png)')).toMatch(/<img src="\/cat.png" alt="A cat"[^>]*loading="lazy"/)
  })

  it('renders lists, code and blockquotes', () => {
    const html = renderMarkdown('- a\n\n1. b\n\n`x<y`\n\n```\n<b>\n```\n\n> quote')
    expect(html).toContain('<ul>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<code>x&lt;y</code>')
    expect(html).toContain('&lt;b&gt;')
    expect(html).toContain('<blockquote>')
  })
})

describe('drafts', () => {
  it('are hidden outside dev', () => {
    vi.stubEnv('DEV', false)
    expect(getAllBlogPosts().map((p) => p.slug)).not.toContain('sample-draft-post')
    expect(getBlogPostBySlug('sample-draft-post')).toBeNull()
  })

  it('show in dev', () => {
    vi.stubEnv('DEV', true)
    expect(getAllBlogPosts().map((p) => p.slug)).toContain('sample-draft-post')
    expect(getBlogPostBySlug('sample-draft-post')?.faq).toHaveLength(2)
  })
})

describe('relatedBlogPosts', () => {
  const p = (slug: string, category: string, tags: string[] = []) => ({ slug, category, tags })
  const all = [p('new', 'B'), p('tag', 'B', ['x']), p('cat', 'A'), p('self', 'A', ['x'])]

  it('ranks same category, then shared tags, then newest, and excludes the post', () => {
    expect(relatedBlogPosts(all[3], all, 3).map((x) => x.slug)).toEqual(['cat', 'tag', 'new'])
  })

  it('respects the limit', () => {
    expect(relatedBlogPosts(all[3], all, 1)).toHaveLength(1)
  })
})
