import { createFileRoute } from '@tanstack/react-router'
import { parseBody, type Block, type Release, type Span } from '#/lib/changelog'
import { siteConfig } from '#/lib/site'
import { listReleases } from '#/server/changelog'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
// A feed reader has no base URL, so a link's or an image's path is made absolute.
const spansHtml = (spans: Span[]): string =>
  spans
    .map((s) => {
      if ('href' in s) return `<a href="${escape(s.href.startsWith('/') ? siteConfig.url + s.href : s.href)}">${spansHtml(s.label)}</a>`
      return s.style === 'code' ? `<code>${escape(s.text)}</code>` : s.style === 'bold' ? `<strong>${escape(s.text)}</strong>` : escape(s.text)
    })
    .join('')
const imageHtml = ({ src, alt, width, height }: Extract<Block, { kind: 'image' }>) =>
  `<p><img src="${escape(siteConfig.url + src)}" alt="${escape(alt)}"${width ? ` width="${width}" height="${height}"` : ''}></p>`
const blockHtml = (block: Block) => {
  if (block.kind === 'image') return imageHtml(block)
  if (block.kind === 'list') return `<ul>${block.items.map((item) => `<li>${spansHtml(item)}</li>`).join('')}</ul>`
  return `<p>${spansHtml(block.spans)}</p>`
}
const pubDate = (date: string) => new Date(`${date}T00:00:00Z`).toUTCString()

const page = `${siteConfig.url}/changelog`
const item = (r: Release) => {
  const link = `${page}#${r.slug}`
  // Escaped text never holds "]]>", so the CDATA section can't end early.
  const html = `<p>${escape(r.summary)}</p>${parseBody(r.body).map(blockHtml).join('')}`
  return `<item><title>${escape(r.title)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><pubDate>${pubDate(r.date)}</pubDate>${r.category.map((c) => `<category>${escape(c)}</category>`).join('')}<description><![CDATA[${html}]]></description></item>`
}
const feed = (releases: Release[]) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${siteConfig.name} changelog</title><link>${page}</link><atom:link href="${page}/rss.xml" rel="self" type="application/rss+xml"/><description>Every release in ${siteConfig.name}.</description><language>en-us</language>${releases[0] ? `<lastBuildDate>${pubDate(releases[0].date)}</lastBuildDate>` : ''}${releases.map(item).join('')}</channel></rss>
`

// The changelog's feed, newest first.
export const Route = createFileRoute('/changelog_/rss.xml')({
  server: {
    handlers: {
      GET: async () => new Response(feed(await listReleases()), { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
