import { createFileRoute } from '@tanstack/react-router'
import { releases, type Block, type Span } from '#/lib/changelog'
import { siteConfig } from '#/lib/site'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const spansHtml = (spans: Span[]) => spans.map((s) => (s.style === 'code' ? `<code>${escape(s.text)}</code>` : s.style === 'bold' ? `<strong>${escape(s.text)}</strong>` : escape(s.text))).join('')
const blockHtml = (block: Block) => (block.kind === 'list' ? `<ul>${block.items.map((item) => `<li>${spansHtml(item)}</li>`).join('')}</ul>` : `<p>${spansHtml(block.spans)}</p>`)
const pubDate = (date: string) => new Date(`${date}T00:00:00Z`).toUTCString()

const page = `${siteConfig.url}/changelog`
const items = releases.map((r) => {
  const link = `${page}#${r.slug}`
  // Escaped text never holds "]]>", so the CDATA section can't end early.
  const html = `<p>${escape(r.summary)}</p>${r.body.map(blockHtml).join('')}`
  return `<item><title>${escape(r.title)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${pubDate(r.date)}</pubDate>${r.category.map((c) => `<category>${escape(c)}</category>`).join('')}<description><![CDATA[${html}]]></description></item>`
})
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${siteConfig.name} changelog</title><link>${page}</link><atom:link href="${page}/rss.xml" rel="self" type="application/rss+xml"/><description>Every release in ${siteConfig.name}.</description><language>en-us</language>${releases[0] ? `<lastBuildDate>${pubDate(releases[0].date)}</lastBuildDate>` : ''}${items.join('')}</channel></rss>
`

// The changelog's feed, newest first, built once from the bundled entries.
export const Route = createFileRoute('/changelog_/rss.xml')({
  server: {
    handlers: {
      GET: () => new Response(feed, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
