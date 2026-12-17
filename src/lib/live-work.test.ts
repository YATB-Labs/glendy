import { describe, expect, it } from 'vitest'
import { GLENDY_ACTOR, type LiveActor } from './agent-actor'
import type { Slide } from './carousel-doc'
import { elapsedLayerCount, LANDED_LAYER_MS, liveSlotOf, liveSlots, type LiveEvent, type LiveSlots } from './live-work'

const slide = (id: string, text: string): Slide => ({ id, layers: [{ id: `${id}-t`, type: 'text', x: 0.1, y: 0.1, w: 0.8, text, font: 'Inter', size: 60, color: '#000000' } as never] })
const one = slide('s1', 'Hook')
const two = slide('s2', 'Stats')
const run = (...events: LiveEvent[]) => events.reduce<LiveSlots>(liveSlots, {})

describe('liveSlots', () => {
  it('draws a take being written on its slide, over the slide it may replace, and leaves the others static', () => {
    const preview = slide('s2', 'Stats, bolder')
    const slots = run({ type: 'chat', writing: [{ slideId: 's2', takeId: 'tk1', slide: preview, doing: 'writing' }], slides: [one, two] })
    expect(slots).toEqual({ s2: { kind: 'take', key: 'tk1', slide: preview, under: two, work: 'build', actor: GLENDY_ACTOR } })
  })

  it('waits on a slide whose round plans with an empty slide, then draws the take from its first layer under its own key', () => {
    const planning = run({ type: 'chat', writing: [{ slideId: 's1', takeId: null, slide: null, doing: 'writing' }], slides: [one] })
    expect(planning.s1).toMatchObject({ key: 'planning-s1', slide: { layers: [] }, work: 'build' })
    const writing = liveSlots(planning, { type: 'chat', writing: [{ slideId: 's1', takeId: 'tk1', slide: one, doing: 'checking' }], slides: [one] })
    expect(writing.s1).toMatchObject({ key: 'tk1', work: 'check' })
  })

  it('holds a written take until the carousel uses it, then shows the slide as it is, with nothing drawn twice', () => {
    const restyled = slide('s1', 'Hook, restyled')
    const checking = run({ type: 'chat', writing: [{ slideId: 's1', takeId: 'tk1', slide: restyled, doing: 'checking' }], slides: [one, two] })
    const written = liveSlots(checking, { type: 'chat', writing: [], slides: [one, two] })
    expect(written.s1).toMatchObject({ kind: 'held', slide: restyled, under: null, work: null })
    expect(liveSlots(written, { type: 'doc', before: [one, two], after: [restyled, two], revision: 4 })).toEqual({})
  })

  it('drops a take that failed before its slide was saved, so no half-built slide stays', () => {
    const half = run({ type: 'chat', writing: [{ slideId: 's1', takeId: 'tk1', slide: slide('s1', 'Ho'), doing: 'writing' }], slides: [one] })
    expect(liveSlots(half, { type: 'chat', writing: [], slides: [one] })).toEqual({})
  })

  it('draws each slide a change reached in, over the slide it replaced, and only those', () => {
    const edited = slide('s2', 'Stats in red')
    const added = slide('s3', 'New')
    const slots = run({ type: 'doc', before: [one, two], after: [one, edited, added], revision: 7 })
    expect(slots).toEqual({
      s2: { kind: 'landed', key: 's2@7', slide: edited, under: two, work: 'build', actor: GLENDY_ACTOR },
      s3: { kind: 'landed', key: 's3@7', slide: added, under: null, work: 'build', actor: GLENDY_ACTOR },
    })
  })

  it('draws a slide changed twice again from its first layer', () => {
    const red = slide('s1', 'red')
    const blue = slide('s1', 'blue')
    const slots = run({ type: 'doc', before: [one], after: [red], revision: 2 }, { type: 'doc', before: [red], after: [blue], revision: 3 })
    expect(slots.s1).toMatchObject({ key: 's1@3', slide: blue, under: red })
  })

  it('shows a change as it is once drawn in, and lets one still drawing finish after the run ends', () => {
    const red = slide('s1', 'red')
    const landed = run({ type: 'doc', before: [one, two], after: [red, two], revision: 2 }, { type: 'chat', writing: [{ slideId: 's2', takeId: 'tk1', slide: null, doing: 'writing' }], slides: [red, two] })
    const ended = liveSlots(landed, { type: 'end' })
    expect(Object.keys(ended)).toEqual(['s1'])
    expect(liveSlots(ended, { type: 'drawn', key: 's1@2' })).toEqual({})
    expect(liveSlots(ended, { type: 'drawn', key: 's1@1' })).toEqual(ended)
  })

  it('settles every take and held take when the run ends', () => {
    const checking = run({ type: 'chat', writing: [{ slideId: 's1', takeId: 'tk1', slide: one, doing: 'checking' }], slides: [one] }, { type: 'chat', writing: [], slides: [one] })
    expect(liveSlots(checking, { type: 'end' })).toEqual({})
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
