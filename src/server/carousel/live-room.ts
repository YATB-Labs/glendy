// Per-carousel Hibernatable WebSocket Durable Object for live editor updates.
// Holds no document state: D1 remains the sole source of truth, and sockets only receive lightweight invalidation
// nudges so clients re-read through the existing operations.
import { DurableObject, env } from 'cloudflare:workers'
import type { CarouselLiveEvent } from '#/lib/carousel-live'

export class CarouselLive extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Answer client heartbeats without waking the Durable Object from hibernation.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  override fetch(request: Request): Response {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  publish(event: CarouselLiveEvent): void {
    const payload = JSON.stringify(event)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload)
      } catch {
        // Stale socket; hibernation will clean it up.
      }
    }
  }

  closeAll(code = 4004, reason = 'deleted'): void {
    const payload = JSON.stringify({ type: 'deleted' } satisfies CarouselLiveEvent)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload)
      } catch {
        // Ignore send errors on closing sockets.
      }
      try {
        ws.close(code, reason)
      } catch {
        // Already closed.
      }
    }
  }

  override webSocketMessage(): void {
    // Receive-only channel; pings are handled by setWebSocketAutoResponse.
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason)
    } catch {
      // Already closed.
    }
  }

  override webSocketError(ws: WebSocket): void {
    try {
      ws.close(1011, 'socket error')
    } catch {
      // Already closed.
    }
  }
}

const roomFor = (carouselId: string) =>
  (env.CAROUSEL_LIVE as DurableObjectNamespace<CarouselLive> | undefined)?.getByName(carouselId) ?? null

/** Best-effort broadcast to every open editor on this carousel. Never fails a write. */
export async function notifyCarousel(carouselId: string, event: CarouselLiveEvent): Promise<void> {
  const room = roomFor(carouselId)
  if (!room) return
  try {
    await room.publish(event)
  } catch {
    // A failed nudge never fails a committed write; clients catch up on reconnect.
  }
}

/** Closes all live sockets when a carousel is deleted. */
export async function closeCarouselLive(carouselId: string): Promise<void> {
  const room = roomFor(carouselId)
  if (!room) return
  try {
    await room.closeAll(4004, 'deleted')
  } catch {
    // Best-effort cleanup.
  }
}
