import { createFileRoute } from '@tanstack/react-router'
import { siteConfig } from '#/lib/site'

// The public pages. Everything else needs a session.
const PAGES = ['/', '/changelog', '/privacy', '/terms']
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${PAGES.map((p) => `<url><loc>${siteConfig.url}${p}</loc></url>`).join('')}</urlset>
`

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: () => new Response(sitemap, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
