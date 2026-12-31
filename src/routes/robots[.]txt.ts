import { createFileRoute } from '@tanstack/react-router'
import { siteConfig } from '#/lib/site'

// One group, so every named crawler gets the same rules as `*` (a crawler with its own group ignores the `*` group).
const crawlers = ['Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot', 'Applebot-Extended', 'Google-Extended', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', '*']
const allow = ['/', '/api/showcase/']
const disallow = ['/api/', '/login', '/signup', '/onboarding', '/oauth/', '/render/', '/dev/', '/accounts', '/billing', '/brand', '/calendar', '/carousels', '/mcp', '/posts', '/publish', '/replies', '/styles', '/support', '/uploads', '/changelog-draft-media/']

const body = [
  '# Public pages only: the signed-in app and its APIs are off limits.',
  ...crawlers.map((c) => `User-agent: ${c}`),
  ...allow.map((p) => `Allow: ${p}`),
  ...disallow.map((p) => `Disallow: ${p}`),
  '',
  `Sitemap: ${siteConfig.url}/sitemap.xml`,
  '',
].join('\n')

export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: () => new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
