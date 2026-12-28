// Shared protocol and browser WebSocket client for live carousel updates (Durable Object fan-out).
// The socket carries only small invalidation nudges; authoritative reads still go through operations.
import { parseLiveActor, type LiveActor } from './agent-actor'

export type CarouselLiveEvent =
  | { type: 'doc'; revision: number; batchId: string; actor?: LiveActor; frameIds?: string[] }
  | { type: 'chat' }
  | { type: 'comments' }
  | { type: 'deleted' }

export function parseCarouselLiveEvent(raw: string): CarouselLiveEvent | null {
  if (raw === 'pong') return null
  try {
    const data = JSON.parse(raw) as unknown
    if (!data || typeof data !== 'object' || !('type' in data)) return null
    const typed = data as Record<string, unknown>
    if (typed.type === 'doc' && typeof typed.revision === 'number' && typeof typed.batchId === 'string') {
      const actor = parseLiveActor(typed.actor)
      const frameIds =
        Array.isArray(typed.frameIds) && typed.frameIds.every((id) => typeof id === 'string')
          ? (typed.frameIds as string[])
          : undefined
      return {
        type: 'doc',
        revision: typed.revision,
        batchId: typed.batchId,
        ...(actor && { actor }),
        ...(frameIds && { frameIds }),
      }
    }
    if (typed.type === 'chat') return { type: 'chat' }
    if (typed.type === 'comments') return { type: 'comments' }
    if (typed.type === 'deleted') return { type: 'deleted' }
    return null
  } catch {
    return null
  }
}

export type CarouselLiveHandlers = {
  onOpen: () => void
  onEvent: (event: CarouselLiveEvent) => void
  onStatus?: (connected: boolean) => void
}

const PING_MS = 30_000
const MAX_BACKOFF_MS = 10_000
const BASE_BACKOFF_MS = 500
const DELETED_CLOSE_CODE = 4004

export function carouselLiveUrl(carouselId: string, loc: Pick<Location, 'protocol' | 'host'> = location) {
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${loc.host}/api/carousels/${encodeURIComponent(carouselId)}/live`
}

/**
 * Opens an auto-reconnecting WebSocket to a carousel's live room. Calls `onOpen` on every open/reopen so the caller
 * can run a catch-up read, and `onEvent` for each nudge. Returns a cleanup function.
 */
export function connectCarouselLive(carouselId: string, handlers: CarouselLiveHandlers): () => void {
  let closed = false
  let ws: WebSocket | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let pingTimer: ReturnType<typeof setInterval> | null = null
  let attempts = 0
  let connected = false

  const setConnected = (next: boolean) => {
    if (connected === next) return
    connected = next
    handlers.onStatus?.(next)
  }

  const clearTimers = () => {
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    if (pingTimer) {
      clearInterval(pingTimer)
      pingTimer = null
    }
  }

  const scheduleReconnect = () => {
    if (closed || retryTimer) return
    const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempts)
    const jitter = Math.round(base * (0.75 + Math.random() * 0.5))
    attempts++
    retryTimer = setTimeout(() => {
      retryTimer = null
      connect()
    }, jitter)
  }

  const connect = () => {
    if (closed) return
    clearTimers()
    try {
      ws = new WebSocket(carouselLiveUrl(carouselId))
    } catch {
      setConnected(false)
      scheduleReconnect()
      return
    }
    const socket = ws
    socket.addEventListener('open', () => {
      if (closed || ws !== socket) return
      attempts = 0
      setConnected(true)
      handlers.onOpen()
      pingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('ping')
      }, PING_MS)
    })
    socket.addEventListener('message', (ev) => {
      if (closed || ws !== socket || typeof ev.data !== 'string') return
      const event = parseCarouselLiveEvent(ev.data)
      if (event) handlers.onEvent(event)
    })
    socket.addEventListener('close', (ev) => {
      if (ws === socket) ws = null
      clearTimers()
      setConnected(false)
      if (closed || ev.code === DELETED_CLOSE_CODE) return
      scheduleReconnect()
    })
    socket.addEventListener('error', () => {
      // The close event follows and triggers reconnect.
    })
  }

  const wake = () => {
    if (closed) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      if (ws.readyState === WebSocket.OPEN) handlers.onOpen()
      return
    }
    attempts = 0
    connect()
  }

  if (typeof window !== 'undefined') window.addEventListener('online', wake)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake)
  connect()

  return () => {
    closed = true
    clearTimers()
    if (typeof window !== 'undefined') window.removeEventListener('online', wake)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake)
    if (ws) {
      try {
        ws.close(1000, 'unmount')
      } catch {
        // Already closed.
      }
      ws = null
    }
  }
}
