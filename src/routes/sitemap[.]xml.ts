import { createFileRoute } from '@tanstack/react-router'
import { getAllBlogPosts } from '#/lib/blog'
import { siteConfig } from '#/lib/site'

const paths = ['/', '/blog', ...getAllBlogPosts().map((p) => `/blog/${p.slug}`), '/changelog', '/privacy', '/terms']

const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((path) => `  <url><loc>${siteConfig.url}${path}</loc></url>\n`).join('')}</urlset>\n`

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: () => new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
