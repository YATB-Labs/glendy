// The public metrics, one copy for every visitor. src/server.ts answers these paths through the SharedPage entrypoint, the
// only part of the Worker that Workers Cache sits in front of (`exports` in wrangler.jsonc). Never turn that cache on for
// the whole Worker: it keeps a response without a Cache-Control for two hours, and signed-in pages have none.
import { readLocalizedPath } from '#/i18n/urls'

/** The request without anything about who sent it: no cookie, no session, no language, no query. Null for any other page. */
export function sharedRequest(request: Request): Request | null {
  const { origin, pathname } = new URL(request.url)
  const shared = pathname === '/api/open' || readLocalizedPath(pathname)?.page === '/open'
  return shared && (request.method === 'GET' || request.method === 'HEAD') ? new Request(origin + pathname, { method: request.method }) : null
}

/**
 * The numbers change once a day, at midnight UTC. Cloudflare keeps a copy for an hour, then for one more hour serves it
 * while it fetches the next, so new numbers show within about two hours. An error keeps the last copy up for a day. The
 * edge has its own header because `s-maxage` in Cache-Control turns stale-while-revalidate off there.
 */
export function sharedResponse(response: Response): Response {
  const headers = new Headers(response.headers)
  if (response.ok && !headers.has('set-cookie')) {
    headers.set('cache-control', 'public, max-age=300')
    headers.set('cloudflare-cdn-cache-control', 'public, max-age=3600, stale-while-revalidate=3600, stale-if-error=86400')
  } else headers.set('cache-control', 'no-store')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
