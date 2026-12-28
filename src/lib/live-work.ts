// What the editor's slides show when an agent changes them: each changed slide, drawn in by a live slot
// (src/components/carousel-editor/live-slots.tsx).
import { GLENDY_ACTOR, type LiveActor } from './agent-actor'
import type { Slide } from './carousel-doc'

/** Each layer an agent draws: move to top-left (160ms) then drag box out (240ms). */
export const MOVE_MS = 160
export const DRAG_MS = 240
export const LANDED_LAYER_MS = MOVE_MS + DRAG_MS
export const landedDurationMs = (layerCount: number) => layerCount * LANDED_LAYER_MS

/** How many layers of a landed slot have already had time to draw by `now`, so remounting mid-draw resumes instead of restarting. */
export function elapsedLayerCount(total: number, startedAt: number | undefined, now = Date.now()): number {
  if (startedAt === undefined) return 0
  return Math.min(total, Math.floor(Math.max(0, now - startedAt) / LANDED_LAYER_MS))
}

/** What an agent does on a slide: builds it, checks a render of it, or nothing. */
export type Work = 'build' | 'check' | null

/**
 * A slide drawn live because a change to it reached the carousel: `slide` over `under`, faded, drawn layer by layer
 * from its first while `work` is set, again from its first under a new `key`.
 */
export type LiveSlot = {
  key: string
  slide: Slide
  under: Slide | null
  work: Work
  actor?: LiveActor
  startedAt?: number
}

/** The slides drawn live, by slide id. The rest show as they are. */
export type LiveSlots = Record<string, LiveSlot>

export type LiveEvent =
  /** The carousel's slides changed under the page, to `revision`. */
  | { type: 'doc'; before: Slide[]; after: Slide[]; revision: number; actor?: LiveActor; actors?: Record<string, LiveActor>; now?: number }
  /** The slot under `key` has drawn its last layer. */
  | { type: 'drawn'; key: string }

const same = (a: Slide, b: Slide) => JSON.stringify(a.layers) === JSON.stringify(b.layers)

export function liveSlots(slots: LiveSlots, event: LiveEvent): LiveSlots {
  switch (event.type) {
    case 'drawn':
      return Object.fromEntries(Object.entries(slots).filter(([, slot]) => slot.key !== event.key))
    case 'doc': {
      const before = new Map(event.before.map((s) => [s.id, s]))
      const next: LiveSlots = {}
      for (const s of event.after) {
        const slot = slots[s.id]
        const old = before.get(s.id)
        if (slot && old && same(old, s)) next[s.id] = slot
        // A change an agent made: drawn in over the slide it replaces.
        // Empty frames have no layers to draw (onDrawn would never fire), so they appear directly.
        else if (s.layers.length > 0 && !(old && same(old, s))) {
          const actor = event.actors?.[s.id] ?? event.actor ?? GLENDY_ACTOR
          next[s.id] = {
            key: `${s.id}@${event.revision}`,
            slide: s,
            under: old ?? null,
            work: 'build',
            actor,
            ...(event.now !== undefined && { startedAt: event.now }),
          }
        }
      }
      return next
    }
  }
}

/** The live slot to draw for `slide`, or null to show it as it is: a change drawn in is stale once the slide changes again. */
export const liveSlotOf = (slots: LiveSlots, slide: Slide) => {
  const slot = slots[slide.id] as LiveSlot | undefined
  return slot && same(slot.slide, slide) ? slot : null
}
