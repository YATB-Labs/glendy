import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAllBlogPosts, getBlogPostBySlug, parseBlogPost, relatedBlogPosts, translateBlogPost } from './blog'

const fm = (extra = '', slug = 'hello-world') =>
  `---\ntitle: Hello\ndescription: A post\nslug: ${slug}\npublishedAt: 2026-12-20\nupdatedAt: 2026-12-21\nauthor: Thomas Kim\ncategory: guides\nogImage: /og-image.png\n${extra}---\n`

afterEach(() => vi.unstubAllEnvs())

describe('parseBlogPost', () => {
  it('parses fields, defaults and reading time', () => {
    const post = parseBlogPost('/content/blog/hello-world.mdx', `${fm()}\n${'word '.repeat(450)}`, [])
    expect(post).toMatchObject({
      title: 'Hello',
      slug: 'hello-world',
      publishedAt: '2026-12-20',
      tags: [],
      faq: [],
      featured: false,
      category: 'guides',
      draft: false,
      readingMinutes: 3,
    })
  })

  it('marks a post in content/blog/drafts as a draft', () => {
    expect(parseBlogPost('/content/blog/drafts/hello-world.mdx', fm(), []).draft).toBe(true)
  })

  it('rejects a missing required field', () => {
    const raw = fm().replace('title: Hello\n', '')
    expect(() => parseBlogPost('/content/blog/hello-world.mdx', raw, [])).toThrow(/hello-world\.mdx/)
  })

  it('rejects a slug that differs from the file name', () => {
    expect(() => parseBlogPost('/content/blog/other.mdx', fm(), [])).toThrow(/other\.mdx/)
  })

  it('rejects a capitalized category, so one topic never splits into two filters', () => {
    expect(() => parseBlogPost('/content/blog/hello-world.mdx', fm().replace('category: guides', 'category: Guides'), [])).toThrow(/category/)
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

describe('translateBlogPost', () => {
  const post = getBlogPostBySlug('instagram-carousel-size-specs-2026')!

  it('takes the words from the translation and everything else from the English post', async () => {
    const spanish = await translateBlogPost(post, 'es')
    expect(spanish).toMatchObject({ lang: 'es', slug: post.slug, category: post.category, updatedAt: post.updatedAt, readingMinutes: post.readingMinutes })
    expect(spanish.title).toContain('Instagram en 2026')
    expect(spanish).not.toHaveProperty('sourceHash')
  })

  it('stays English in a language without one', async () => expect(await translateBlogPost({ ...post, slug: 'no-translation' }, 'es')).toMatchObject({ lang: 'en', title: post.title }))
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
