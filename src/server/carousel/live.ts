// HTTP WebSocket upgrade adapter for /api/carousels/:id/live.
// Authenticates the caller (browser session with Origin check, or MCP Bearer token) and verifies carousel ownership
// before forwarding the upgrade to the carousel's CarouselLive Durable Object.
import { env } from 'cloudflare:workers'
import { authenticateMcpRequest } from '#/server/mcp/http'
import { verifiedUserFromHeaders } from '#/server/session'
import { owned } from './carousels'

const LIVE_PATH = /^\/api\/carousels\/([^/]+)\/live$/

/** Extracts the carouselId if `pathname` is the live WebSocket route, else null. */
export function matchCarouselLivePath(pathname: string): string | null {
  const match = LIVE_PATH.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return false
  const requestOrigin = new URL(request.url).origin
  if (origin === requestOrigin) return true
  const appUrl = env.BETTER_AUTH_URL as string | undefined
  if (appUrl) {
    try {
      if (origin === new URL(appUrl).origin) return true
    } catch {
      // Ignore malformed BETTER_AUTH_URL.
    }
  }
  return false
}

export async function handleCarouselLiveRequest(request: Request, carouselId: string): Promise<Response> {
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket upgrade', { status: 426, headers: { upgrade: 'websocket' } })
  }

  let userId: string | null = null
  const mcpActor = await authenticateMcpRequest(request)
  if (mcpActor) {
    userId = mcpActor.userId
  } else {
    if (!isAllowedOrigin(request)) {
      return new Response('Forbidden origin', { status: 403 })
    }
    const user = await verifiedUserFromHeaders(request.headers, { fresh: true })
    if (user) userId = user.id
  }

  if (!userId) return new Response('Unauthorized', { status: 401 })

  const row = await owned({ userId }, carouselId)
  if (!row) return new Response('Not found', { status: 404 })

  const ns = env.CAROUSEL_LIVE as DurableObjectNamespace | undefined
  if (!ns) return new Response('Live updates unavailable', { status: 503 })
  return ns.getByName(carouselId).fetch(request)
}
