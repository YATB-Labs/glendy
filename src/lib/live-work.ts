// What the editor's slides show while Glendy works from the chat: the slides it is on, each drawn by the live slot that
// draws the first draft (src/components/carousel-editor/live-slots.tsx). Two events feed it, both read again on each
// poll of a run: the takes being written (ChatView.writing) and the carousel's slides as the server has them now.
import type { Slide } from './carousel-doc'
import type { SlideWork } from './takes'

/** What Glendy does on a slide: builds it, checks a render of it, or nothing. */
export type Work = 'build' | 'check' | null

/**
 * A slide drawn live: `slide` over `under`, faded, drawn layer by layer from its first while `work` is set, again
 * from its first under a new `key`. `kind` says why: a take being written, a change that reached the carousel, or a
 * take done writing, held until the carousel takes it or the run ends, so its slide does not flick back meanwhile.
 */
export type LiveSlot = { kind: 'take' | 'landed' | 'held'; key: string; slide: Slide; under: Slide | null; work: Work }

/** The slides drawn live, by slide id. The rest show as they are. */
export type LiveSlots = Record<string, LiveSlot>

export type LiveEvent =
  /** The chat's read: the slides with a take being written, against the carousel's slides now. */
  | { type: 'chat'; writing: SlideWork[]; slides: Slide[] }
  /** The carousel's slides changed under the page, to `revision`. */
  | { type: 'doc'; before: Slide[]; after: Slide[]; revision: number }
  /** The slot under `key` has drawn its last layer. */
  | { type: 'drawn'; key: string }
  /** The run is over, done or failed: the slides settle to the carousel, and a change still drawing in finishes. */
  | { type: 'end' }

const same = (a: Slide, b: Slide) => JSON.stringify(a.layers) === JSON.stringify(b.layers)
const keep = (slots: LiveSlots, ok: (slot: LiveSlot) => boolean) => Object.fromEntries(Object.entries(slots).filter(([, slot]) => ok(slot)))

export function liveSlots(slots: LiveSlots, event: LiveEvent): LiveSlots {
  switch (event.type) {
    case 'end':
      return keep(slots, (s) => s.kind === 'landed')
    case 'drawn':
      return keep(slots, (s) => !(s.kind === 'landed' && s.key === event.key))
    case 'chat': {
      // A take that left the list was written (held, once its slide was saved) or failed (gone, half-built).
      const next: LiveSlots = Object.fromEntries(
        Object.entries(slots).flatMap(([id, s]): [string, LiveSlot][] => (s.kind !== 'take' ? [[id, s]] : s.work === 'check' ? [[id, { ...s, kind: 'held', under: null, work: null }]] : [])),
      )
      for (const w of event.writing) {
        const under = event.slides.find((s) => s.id === w.slideId)
        if (!under) continue
        const key = w.takeId ?? `planning-${w.slideId}`
        next[w.slideId] = { kind: 'take', key, slide: w.slide ?? { id: key, layers: [] }, under, work: w.doing === 'checking' ? 'check' : 'build' }
      }
      return next
    }
    case 'doc': {
      const before = new Map(event.before.map((s) => [s.id, s]))
      const next: LiveSlots = {}
      for (const s of event.after) {
        const slot = slots[s.id]
        const old = before.get(s.id)
        if (slot && ((old && same(old, s)) || slot.kind === 'take')) next[s.id] = slot
        // A change Glendy made: drawn in over the slide it replaces. A held take the carousel now uses is already shown.
        // Empty frames have no layers to draw (onDrawn would never fire), so they appear directly.
        else if (s.layers.length > 0 && !(old && same(old, s)) && !(slot?.kind === 'held' && same(slot.slide, s)))
          next[s.id] = { kind: 'landed', key: `${s.id}@${event.revision}`, slide: s, under: old ?? null, work: 'build' }
      }
      return next
    }
  }
}

/** The live slot to draw for `slide`, or null to show it as it is: a change drawn in is stale once the slide changes again. */
export const liveSlotOf = (slots: LiveSlots, slide: Slide) => {
  const slot = slots[slide.id] as LiveSlot | undefined
  return slot && !(slot.kind === 'landed' && !same(slot.slide, slide)) ? slot : null
}
