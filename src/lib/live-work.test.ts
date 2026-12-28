import { describe, expect, it } from 'vitest'
import { GLENDY_ACTOR, type LiveActor } from './agent-actor'
import type { Slide } from './carousel-doc'
import { elapsedLayerCount, LANDED_LAYER_MS, liveSlotOf, liveSlots, type LiveEvent, type LiveSlots } from './live-work'

const slide = (id: string, text: string): Slide => ({ id, layers: [{ id: `${id}-t`, type: 'text', x: 0.1, y: 0.1, w: 0.8, text, font: 'Inter', size: 60, color: '#000000' } as never] })
const one = slide('s1', 'Hook')
const two = slide('s2', 'Stats')
const run = (...events: LiveEvent[]) => events.reduce<LiveSlots>(liveSlots, {})

describe('liveSlots', () => {
  it('draws each slide a change reached in, over the slide it replaced, and only those', () => {
    const edited = slide('s2', 'Stats in red')
    const added = slide('s3', 'New')
    const slots = run({ type: 'doc', before: [one, two], after: [one, edited, added], revision: 7 })
    expect(slots).toEqual({
      s2: { key: 's2@7', slide: edited, under: two, work: 'build', actor: GLENDY_ACTOR },
      s3: { key: 's3@7', slide: added, under: null, work: 'build', actor: GLENDY_ACTOR },
    })
  })

  it('draws a slide changed twice again from its first layer', () => {
    const red = slide('s1', 'red')
    const blue = slide('s1', 'blue')
    const slots = run({ type: 'doc', before: [one], after: [red], revision: 2 }, { type: 'doc', before: [red], after: [blue], revision: 3 })
    expect(slots.s1).toMatchObject({ key: 's1@3', slide: blue, under: red })
  })

  it('shows a change as it is once drawn in, and leaves one drawn since alone', () => {
    const red = slide('s1', 'red')
    const landed = run({ type: 'doc', before: [one, two], after: [red, two], revision: 2 })
    expect(liveSlots(landed, { type: 'drawn', key: 's1@2' })).toEqual({})
    expect(liveSlots(landed, { type: 'drawn', key: 's1@1' })).toEqual(landed)
  })

  it('skips creating a landed slot for an empty frame so its cursor never hangs', () => {
    const empty: Slide = { id: 's_empty', layers: [] }
    const slots = run({ type: 'doc', before: [one], after: [one, empty], revision: 5 })
    expect(slots).toEqual({})
  })

  it('keeps distinct actors apart across coalesced and sequential doc events', () => {
    const claude: LiveActor = { kind: 'mcp', clientName: 'claude-ai', clientVersion: '1.0.0' }
    const chatgpt: LiveActor = { kind: 'mcp', clientName: 'ChatGPT' }
    const cursor: LiveActor = { kind: 'mcp', clientName: 'Cursor' }
    const f1 = slide('f1', 'Claude frame')
    const f2 = slide('f2', 'ChatGPT frame')
    const f3 = slide('f3', 'Cursor frame')

    // One coalesced readDoc catches both Claude's f1 and ChatGPT's f2 with per-frame actors.
    const coalesced = run({
      type: 'doc',
      before: [one],
      after: [one, f1, f2],
      revision: 3,
      now: 1000,
      actor: chatgpt,
      actors: { f1: claude, f2: chatgpt },
    })
    expect(coalesced.f1?.actor).toEqual(claude)
    expect(coalesced.f2?.actor).toEqual(chatgpt)
    expect(coalesced.f1?.startedAt).toBe(1000)

    // A later Cursor edit on f3 preserves Claude and ChatGPT on their still-drawing frames.
    const afterCursor = liveSlots(coalesced, {
      type: 'doc',
      before: [one, f1, f2],
      after: [one, f1, f2, f3],
      revision: 4,
      now: 1500,
      actors: { f3: cursor },
    })
    expect(afterCursor.f1?.actor).toEqual(claude)
    expect(afterCursor.f2?.actor).toEqual(chatgpt)
    expect(afterCursor.f3?.actor).toEqual(cursor)
  })
})

describe('elapsedLayerCount', () => {
  it('resumes from elapsed layers instead of restarting at 0, and caps at total so finished slots never replay', () => {
    expect(elapsedLayerCount(8, 1000, 1000 + LANDED_LAYER_MS * 2 + 150)).toBe(2)
    expect(elapsedLayerCount(8, 1000, 1000 + LANDED_LAYER_MS * 10)).toBe(8)
    expect(elapsedLayerCount(8, undefined, 5000)).toBe(0)
  })
})

describe('liveSlotOf', () => {
  it('stops drawing a change once the slide has changed since', () => {
    const red = slide('s1', 'red')
    const slots = run({ type: 'doc', before: [one], after: [red], revision: 2 })
    expect(liveSlotOf(slots, red)).toMatchObject({ key: 's1@2' })
    expect(liveSlotOf(slots, slide('s1', 'hand edit'))).toBeNull()
    expect(liveSlotOf(slots, two)).toBeNull()
  })
})
