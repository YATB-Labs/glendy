import { createFileRoute } from '@tanstack/react-router'
import { DEFAULT_LOCALE, LOCALE_CODES, type Locale } from '#/i18n/config'
import { getAllBlogPosts } from '#/lib/blog'
import { siteConfig } from '#/lib/site'
import { languageHead, listLanguages } from '#/lib/seo'
import { listReleases } from '#/server/changelog'

type Page = { path: string; langs: Locale[] }

const only = (path: string): Page => ({ path, langs: [DEFAULT_LOCALE] })

/** One <url> per language a page exists in, each with the same links to all of them as the page's own head. */
const entries = ({ path, langs }: Page) =>
  langs
    .map((lang) => {
      const { url, links } = languageHead(path, lang, langs)
      const alternates = links.flatMap((l) => ('hrefLang' in l ? `<xhtml:link rel="alternate" hreflang="${l.hrefLang}" href="${l.href}"/>` : []))
      return `  <url><loc>${url}</loc>${alternates.join('')}</url>\n`
    })
    .join('')

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => {
        const posts = getAllBlogPosts()
        const pages = [only('/'), { path: '/blog', langs: listLanguages(posts) }, ...posts.map((p) => ({ path: `/blog/${p.slug}`, langs: p.langs })), { path: '/changelog', langs: listLanguages(await listReleases()) }, only('/docs/api'), only('/privacy'), only('/terms'), ...(siteConfig.openMetricsSince ? [{ path: '/open', langs: LOCALE_CODES }] : [])]
        const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${pages.map(entries).join('')}</urlset>\n`
        return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
      },
    },
  },
})
