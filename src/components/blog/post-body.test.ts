import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { getAllBlogPosts } from '#/lib/blog'
import { PostBody, loadPostBody } from './post-body'

vi.stubEnv('DEV', true)
const posts = getAllBlogPosts()
vi.unstubAllEnvs()

const render = async (slug: string) => {
  await loadPostBody(slug)
  return renderToString(createElement(PostBody, { slug }))
}

describe('PostBody', () => {
  // Every post, drafts included, through the loader and component the route uses.
  it.each(posts.map((p) => [p.slug, p] as const))('renders %s in full on the server, with the ids its table of contents links to', async (slug, post) => {
    const html = await render(slug)
    expect(html).not.toContain('<h1')
    // No Suspense fallback: the whole post is in the server's HTML.
    expect(html).not.toContain('<!--$?-->')
    expect(html.match(/<h[23] id="[^"]+"/g)?.map((h) => h.slice(h.indexOf('"') + 1, -1))).toEqual(post.toc.map((e) => e.id))
  })

  it('renders an imported custom component and the built-in Video', async () => {
    const html = await render('sample-draft-post')
    expect(html).toContain('aria-label="Aspect ratio"')
    expect(html).toMatch(/<video[^>]+src="\/blog-media\/samples\/sample-clip.mp4"/)
  })
})
