// Live carousel sync for the editor: one WebSocket channel (CarouselLive Durable Object) drives both MCP edits and
// built-in Glendy chat/take updates, with single-flight coalesced reads through the existing operations.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { LiveActor } from '#/lib/agent-actor'
import type { CarouselDoc } from '#/lib/carousel-doc'
import { connectCarouselLive, type CarouselLiveEvent } from '#/lib/carousel-live'
import type { CarouselSync } from '#/lib/carousel-sync'
import { landedDurationMs, liveSlots, type LiveEvent } from '#/lib/live-work'
import type { ChatView } from '#/lib/takes'
import { fetchCarousel, fetchCarouselChat } from '#/server/carousel/functions'
import { LIVE_MS } from './live-slots'
import { useReducedMotion } from '#/components/glendy-mark'

const FALLBACK_IDLE_MS = 5_000
const LANDED_EXPIRE_GRACE_MS = 600

const allFrames = (doc: CarouselDoc) => (doc.board ? [...doc.slides, ...doc.board.pool] : doc.slides)

/**
 * Keeps the editor's document, Glendy chat, and #127 live-draw slots in sync with both MCP and built-in agent edits.
 * Subscribes to the carousel's Durable Object room for instant push nudges, falls back to polling only while
 * disconnected, and suppresses echoes of this tab's own edits.
 */
export function useCarouselLive(
  carouselId: string,
  sync: CarouselSync,
  initial: ChatView,
  onDeleted?: () => void,
  options?: { chatEnabled?: boolean; /** Someone changed the slide comments, or may have while disconnected. */ onComments?: () => void },
) {
  const chatEnabled = options?.chatEnabled ?? true
  const still = useReducedMotion()
  const [chat, setChat] = useState(initial)
  const [live, setLive] = useState(() => (chatEnabled && initial.busy ? liveSlots({}, { type: 'chat', writing: initial.writing, slides: allFrames(sync.getState().doc) }) : {}))
  const [connected, setConnected] = useState(false)

  const docFlight = useRef<{ running: boolean; dirty: boolean }>({ running: false, dirty: false })
  const chatFlight = useRef<{ running: boolean; dirty: boolean }>({ running: false, dirty: false })
  // Per-frame actors from live doc events, preserved across coalesced readDoc calls so concurrent agents stay distinct.
  const pendingActors = useRef(new Map<string, { revision: number; actor: LiveActor }>())
  const lastActor = useRef<{ revision: number; actor: LiveActor } | null>(null)
  const expireTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const consumeActors = (upToRevision: number) => {
    const actors: Record<string, LiveActor> = {}
    for (const [frameId, entry] of pendingActors.current) {
      if (entry.revision <= upToRevision) {
        actors[frameId] = entry.actor
        pendingActors.current.delete(frameId)
      }
    }
    const fallback = lastActor.current && lastActor.current.revision <= upToRevision ? lastActor.current.actor : undefined
    if (lastActor.current && lastActor.current.revision <= upToRevision) lastActor.current = null
    return { actors, fallback }
  }

  const readDoc = async () => {
    if (docFlight.current.running) {
      docFlight.current.dirty = true
      return
    }
    docFlight.current.running = true
    try {
      do {
        docFlight.current.dirty = false
        const fresh = await fetchCarousel({ data: { carouselId } }).catch(() => null)
        if (!fresh) break
        if (!fresh.ok) {
          if (fresh.error === 'not_found') onDeleted?.()
          break
        }
        if (!fresh.doc) continue
        const prev = sync.getState()
        if (fresh.carousel.revision <= prev.revision) continue
        const before = allFrames(prev.doc)
        sync.resync({ doc: fresh.doc, revision: fresh.carousel.revision })
        const next = sync.getState()
        const { actors, fallback } = consumeActors(next.revision)
        if (!still) {
          const event: LiveEvent = {
            type: 'doc',
            before,
            after: allFrames(next.doc),
            revision: next.revision,
            now: Date.now(),
            ...(fallback && { actor: fallback }),
            ...(Object.keys(actors).length > 0 && { actors }),
          }
          setLive((slots) => liveSlots(slots, event))
        }
      } while (docFlight.current.dirty)
    } finally {
      docFlight.current.running = false
    }
  }

  const readChat = async () => {
    if (!chatEnabled) return
    if (chatFlight.current.running) {
      chatFlight.current.dirty = true
      return
    }
    chatFlight.current.running = true
    try {
      do {
        chatFlight.current.dirty = false
        const result = await fetchCarouselChat({ data: { carouselId } }).catch(() => null)
        if (!result?.ok) break
        const frames = allFrames(sync.getState().doc)
        const event: LiveEvent = result.chat.busy ? { type: 'chat', writing: result.chat.writing, slides: frames } : { type: 'end' }
        setChat(result.chat)
        setLive((slots) => liveSlots(slots, event))
      } while (chatFlight.current.dirty)
    } finally {
      chatFlight.current.running = false
    }
  }

  const poll = async () => {
    await Promise.all([readChat(), readDoc()])
  }

  const onSocketOpen = useEffectEvent(() => {
    void readDoc()
    if (chatEnabled) void readChat()
    options?.onComments?.()
  })

  const onSocketEvent = useEffectEvent((event: CarouselLiveEvent) => {
    if (event.type === 'deleted') {
      onDeleted?.()
      return
    }
    if (event.type === 'chat') {
      if (chatEnabled) void readChat()
      return
    }
    if (event.type === 'comments') {
      options?.onComments?.()
      return
    }
    if (event.revision <= sync.getState().revision || sync.isOwnBatch(event.batchId)) return
    if (event.actor) {
      if (event.frameIds?.length) {
        for (const frameId of event.frameIds) {
          const existing = pendingActors.current.get(frameId)
          if (!existing || event.revision >= existing.revision) {
            pendingActors.current.set(frameId, { revision: event.revision, actor: event.actor })
          }
        }
      }
      if (!lastActor.current || event.revision >= lastActor.current.revision) {
        lastActor.current = { revision: event.revision, actor: event.actor }
      }
    }
    void readDoc()
  })

  useEffect(() => {
    return connectCarouselLive(carouselId, {
      onOpen: () => onSocketOpen(),
      onEvent: (event) => onSocketEvent(event),
      onStatus: setConnected,
    })
  }, [carouselId])

  // Fallback polling only while disconnected and the tab is visible.
  const tick = useEffectEvent(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    void readDoc()
    options?.onComments?.()
    if (chatEnabled && chat.busy) void readChat()
  })
  useEffect(() => {
    if (connected) return
    const timer = setInterval(tick, chatEnabled && chat.busy ? LIVE_MS : FALLBACK_IDLE_MS)
    return () => clearInterval(timer)
  }, [connected, chatEnabled, chat.busy])

  const drawn = (key: string) => setLive((slots) => liveSlots(slots, { type: 'drawn', key }))

  // Expire landed slots on wall-clock time even if their frame is off-screen and never mounts SlideSlot.
  useEffect(() => {
    const activeKeys = new Set<string>()
    const now = Date.now()
    for (const slot of Object.values(live)) {
      if (slot.kind !== 'landed') continue
      activeKeys.add(slot.key)
      if (!expireTimers.current.has(slot.key)) {
        const deadline = (slot.startedAt ?? now) + landedDurationMs(slot.slide.layers.length) + LANDED_EXPIRE_GRACE_MS
        const delay = Math.max(0, deadline - now)
        const key = slot.key
        expireTimers.current.set(
          key,
          setTimeout(() => {
            expireTimers.current.delete(key)
            setLive((slots) => liveSlots(slots, { type: 'drawn', key }))
          }, delay),
        )
      }
    }
    for (const [key, timer] of expireTimers.current) {
      if (!activeKeys.has(key)) {
        clearTimeout(timer)
        expireTimers.current.delete(key)
      }
    }
  }, [live])

  useEffect(() => {
    const timers = expireTimers.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  return { chat, poll, live, drawn }
}
