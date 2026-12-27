import { describe, expect, it } from 'vitest'
import { englishRedirect, localeRewrite, localizePath, readLocalizedPath } from './urls'

describe('the language in a URL', () => {
  it.each([
    ['/blog', 'en', '/blog'],
    ['/blog/a-post', 'en', '/blog/a-post'],
    ['/es/blog', 'es', '/blog'],
    ['/zh-Hans/blog/a-post', 'zh-Hans', '/blog/a-post'],
    ['/ar/changelog', 'ar', '/changelog'],
    ['/open', 'en', '/open'],
    ['/es/open', 'es', '/open'],
  ])('%s is %s', (path, lang, page) => {
    expect(readLocalizedPath(path)).toEqual({ lang, page })
    expect(localizePath(page, lang as 'es')).toBe(path)
  })

  // An unknown language, a page that follows the visitor's choice, and the feed.
  it.each(['/', '/xx/blog', '/es', '/es/pricing', '/es/es/blog', '/es/changelog/rss.xml', '/changelog/rss.xml', '/blogs', '/opened', '/api/open', '/constructor/blog'])('%s names none', (path) => {
    expect(readLocalizedPath(path)).toBeNull()
    expect(localizePath(path, 'es')).toBe(path)
  })

  it('keeps the query and the section of a link', () => expect(localizePath('/changelog#one', 'es')).toBe('/es/changelog#one'))

  it('comes off for the router and goes back on for its links, and only there', () => {
    const { input, output } = localeRewrite('es')
    expect(input({ url: new URL('https://a.test/es/blog/x?q=1') }).href).toBe('https://a.test/blog/x?q=1')
    expect(output({ url: new URL('https://a.test/blog/x?q=1') }).href).toBe('https://a.test/es/blog/x?q=1')
    expect(output({ url: new URL('https://a.test/signup') }).href).toBe('https://a.test/signup')
  })

  it('sends /en/… to the URL without a language', () => {
    expect(englishRedirect(new URL('https://a.test/en/blog/x?q=1'))).toBe('https://a.test/blog/x?q=1')
    for (const path of ['/blog', '/es/blog', '/en', '/en/privacy']) expect(englishRedirect(new URL(path, 'https://a.test'))).toBeNull()
  })
})
