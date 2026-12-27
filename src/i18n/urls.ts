import { DEFAULT_LOCALE, type Locale } from './config'
import { isLocale } from './resolve'

// On the blog, the changelog and the open metrics the URL names the language: /blog is English and /es/blog Spanish. On every
// other page the visitor's choice does. The feed, /changelog/rss.xml, is one URL and English.
const PAGE = /^\/(?:blog(?:\/[^/?#]+)?|changelog|open)\/?(?:[?#].*)?$/

/** The language a blog, changelog or open metrics URL names, and the page without it. Null for every other page. */
export function readLocalizedPath(path: string): { lang: Locale; page: string } | null {
  if (PAGE.test(path)) return { lang: DEFAULT_LOCALE, page: path }
  const [, lang, page] = /^\/([^/]+)(\/.*)$/.exec(path) ?? []
  return isLocale(lang) && PAGE.test(page) ? { lang, page } : null
}

/** A blog, changelog or open metrics page's path in a language. Any other path stays as it is. */
export const localizePath = (path: string, lang: Locale) => (lang !== DEFAULT_LOCALE && PAGE.test(path) ? `/${lang}${path}` : path)

/** The routes know only /blog, /changelog and /open. This takes the language off a URL that comes in, and puts it on every link that goes out. */
export const localeRewrite = (lang: Locale) => ({
  input: ({ url }: { url: URL }) => {
    url.pathname = readLocalizedPath(url.pathname)?.page ?? url.pathname
    return url
  },
  output: ({ url }: { url: URL }) => {
    url.pathname = localizePath(url.pathname, lang)
    return url
  },
})

/** Where /en/blog and the like go: English lives at the URL without a language. Null for every other URL. */
export function englishRedirect(url: URL): string | null {
  const found = url.pathname.startsWith(`/${DEFAULT_LOCALE}/`) ? readLocalizedPath(url.pathname) : null
  if (!found) return null
  const target = new URL(url)
  target.pathname = found.page
  return target.toString()
}
