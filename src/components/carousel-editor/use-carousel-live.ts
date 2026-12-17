// Live carousel sync for the editor: one WebSocket channel (CarouselLive Durable Object) drives both MCP edits and
// built-in Glendy chat/take updates, with single-flight coalesced reads through the existing operations.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { CarouselDoc } from '#/lib/carousel-doc'
import { connectCarouselLive } from '#/lib/carousel-live'
import type { CarouselSync } from '#/lib/carousel-sync'
import { liveSlots, type LiveEvent } from '#/lib/live-work'
import type { ChatView } from '#/lib/takes'
import { fetchCarousel, fetchCarouselChat } from '#/server/carousel/functions'
import { LIVE_MS } from './live-slots'
import { useReducedMotion } from '#/components/glendy-mark'

const FALLBACK_IDLE_MS = 5_000

const allFrames = (doc: CarouselDoc) => (doc.board ? [...doc.slides, ...doc.board.pool] : doc.slides)

/**
 * Keeps the editor's document, Glendy chat, and #127 live-draw slots in sync with both MCP and built-in agent edits.
 * Subscribes to the carousel's Durable Object room for instant push nudges, falls back to polling only while
 * disconnected, and suppresses echoes of this tab's own edits.
 */
export function useCarouselLive(carouselId: string, sync: CarouselSync, initial: ChatView, onDeleted?: () => void) {
  const still = useReducedMotion()
  const [chat, setChat] = useState(initial)
  const [live, setLive] = useState(() => (initial.busy ? liveSlots({}, { type: 'chat', writing: initial.writing, slides: allFrames(sync.getState().doc) }) : {}))
  const [connected, setConnected] = useState(false)

  const docFlight = useRef<{ running: boolean; dirty: boolean }>({ running: false, dirty: false })
  const chatFlight = useRef<{ running: boolean; dirty: boolean }>({ running: false, dirty: false })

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
        if (!still) {
          const event: LiveEvent = { type: 'doc', before, after: allFrames(next.doc), revision: next.revision }
          setLive((slots) => liveSlots(slots, event))
        }
      } while (docFlight.current.dirty)
    } finally {
      docFlight.current.running = false
    }
  }

  const readChat = async () => {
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
    void readChat()
  })

  const onSocketEvent = useEffectEvent((event: { type: 'doc'; revision: number; batchId: string } | { type: 'chat' } | { type: 'deleted' }) => {
    if (event.type === 'deleted') {
      onDeleted?.()
      return
    }
    if (event.type === 'chat') {
      void readChat()
      return
    }
    if (event.revision <= sync.getState().revision || sync.isOwnBatch(event.batchId)) return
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
    if (chat.busy) void readChat()
  })
  useEffect(() => {
    if (connected) return
    const timer = setInterval(tick, chat.busy ? LIVE_MS : FALLBACK_IDLE_MS)
    return () => clearInterval(timer)
  }, [connected, chat.busy])

  const drawn = (key: string) => setLive((slots) => liveSlots(slots, { type: 'drawn', key }))
  return { chat, poll, live, drawn }
}
