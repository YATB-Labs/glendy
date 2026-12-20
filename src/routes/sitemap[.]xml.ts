import { createFileRoute } from '@tanstack/react-router'
import { siteConfig } from '#/lib/site'

const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', '/changelog', '/privacy', '/terms'].map((path) => `  <url><loc>${siteConfig.url}${path}</loc></url>\n`).join('')}</urlset>\n`

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: () => new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
