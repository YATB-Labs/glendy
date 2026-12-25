import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nContext } from '#/i18n/react'
import { loadI18n } from '#/i18n/translate'
import { getAllBlogPosts, translateBlogPost, type BlogPost } from '#/lib/blog'
import { PostBody, loadPostBody } from './post-body'

vi.stubEnv('DEV', true)
const posts = getAllBlogPosts()
vi.unstubAllEnvs()

const translations = await Promise.all(posts.flatMap((post) => post.langs.filter((lang) => lang !== 'en').map((lang) => translateBlogPost(post, lang))))
const english = new Map(posts.map((post) => [post.slug, post]))

const render = async (post: BlogPost, lang = post.lang) => {
  await loadPostBody(post)
  return renderToString(createElement(I18nContext, { value: await loadI18n(lang) }, createElement(PostBody, { post })))
}

describe('PostBody', () => {
  // Every post and translation, drafts included, through the loader and component the route uses.
  it.each([...posts, ...translations].map((p) => [`${p.lang} ${p.slug}`, p] as const))('renders %s in full on the server, with the ids its table of contents links to', async (_, post) => {
    const html = await render(post)
    expect(html).not.toContain('<h1')
    // No Suspense fallback: the whole post is in the server's HTML.
    expect(html).not.toContain('<!--$?-->')
    expect(html.match(/<h[23] id="[^"]+"/g)?.map((h) => h.slice(h.indexOf('"') + 1, -1))).toEqual(post.toc.map((e) => e.id))
  })

  it.each(translations.map((p) => [`${p.lang} ${p.slug}`, p] as const))('gives the sections of %s the ids they have in English', (_, post) => {
    expect(post.toc.map((e) => e.id)).toEqual(english.get(post.slug)!.toc.map((e) => e.id))
    expect(post.toc.map((e) => e.text)).not.toEqual(english.get(post.slug)!.toc.map((e) => e.text))
  })

  it('keeps a link to a post in the page’s language, and 1080×1350 in order in Arabic', async () => {
    expect(await render(english.get('how-to-turn-a-tiktok-into-an-instagram-carousel')!, 'es')).toContain('href="/es/blog/instagram-video-vs-carousel-reach"')
    const arabic = translations.find((p) => p.lang === 'ar' && p.slug === 'instagram-carousel-size-specs-2026')!
    expect(await render(arabic)).toContain('\u20661080×1350\u2069')
    expect(arabic.title).toContain('\u20661080×1350\u2069')
  })

  it('renders an imported custom component and the built-in Video', async () => {
    const html = await render(english.get('sample-draft-post')!)
    expect(html).toContain('aria-label="Aspect ratio"')
    expect(html).toMatch(/<video[^>]+src="\/blog-media\/samples\/sample-clip.mp4"/)
  })
})
