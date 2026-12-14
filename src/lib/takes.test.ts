import { describe, expect, it } from 'vitest'
import type { Slide } from './carousel-doc'
import { canonicalJson, childrenOf, clampPlan, pathTo, roundsOf, slideHash, withSent, type SentAsk, type SlideAsk, type TakeView, type TurnView } from './takes'

const take = (id: string, parentId: string | null, requestId: string | null = parentId && 'r1'): TakeView => ({
  id,
  parentId,
  requestId,
  origin: parentId ? 'generated' : 'original',
  name: id,
  status: 'ready',
  attempt: 1,
  errorCode: null,
  slide: null,
  preview: null,
  doing: null,
  createdAt: new Date(0),
})
const turn = (requestId: string, parentTakeIds: string[], slideId = 'sl_slide0001'): SlideAsk => ({ requestId, slideId, text: requestId, parentTakeIds, createdAt: new Date(0) })
const briefs = (n: number) => Array.from({ length: n }, (_, i) => ({ name: ` Take ${i} `, direction: 'd' }))

describe('clampPlan', () => {
  it('keeps the count the model chose, mapping parent numbers to ids', () => {
    expect(clampPlan({ reply: ' Three. ', groups: [{ parent: 1, takes: briefs(3) }] }, ['tk_a'])).toEqual({
      reply: 'Three.',
      groups: [{ parentId: 'tk_a', takes: briefs(3).map((t) => ({ ...t, name: t.name.trim() })) }],
    })
  })

  it('caps a parent at 6 and a round at 12, cutting the last parents first', () => {
    const plan = clampPlan({ reply: '', groups: [1, 2, 3].map((parent) => ({ parent, takes: briefs(9) })) }, ['a', 'b', 'c'])
    expect(plan?.groups.map((g) => [g.parentId, g.takes.length])).toEqual([['a', 6], ['b', 6]])
  })

  it('drops unknown parents and merges repeats', () => {
    const plan = clampPlan({ reply: '', groups: [{ parent: 1, takes: briefs(1) }, { parent: 7, takes: briefs(2) }, { parent: 1, takes: briefs(2) }] }, ['a'])
    expect(plan?.groups.map((g) => [g.parentId, g.takes.length])).toEqual([['a', 3]])
  })

  it('is no plan when every take named an unknown parent, and a plan of none when Glendy only answered', () => {
    expect(clampPlan({ reply: '', groups: [{ parent: 2, takes: briefs(1) }] }, ['a'])).toBeNull()
    expect(clampPlan({ reply: 'You are welcome.', groups: [] }, ['a'])).toEqual({ reply: 'You are welcome.', groups: [] })
  })
})

describe('the tree', () => {
  const takes = [take('o', null), take('a', 'o'), take('b', 'o'), take('a1', 'a', 'r2')]

  it('lists children under their parent, roots under null', () => {
    const children = childrenOf(takes)
    expect(children.get(null)?.map((t) => t.id)).toEqual(['o'])
    expect(children.get('o')?.map((t) => t.id)).toEqual(['a', 'b'])
  })

  it('walks the path from the root to a take', () => {
    expect(pathTo(takes, 'a1')).toEqual(['o', 'a', 'a1'])
    expect(pathTo(takes, null)).toEqual([])
    expect(pathTo(takes, 'gone')).toEqual([])
  })
})

describe('roundsOf', () => {
  it('numbers only the asks with takes, newest first, grouped by parent in the order selected', () => {
    const takes = [take('o', null), take('a', 'o'), take('b', 'o'), take('c', 'a', 'r3'), take('d', 'b', 'r3')]
    const turns = [turn('r1', ['o']), turn('r2', ['o']), turn('r3', ['b', 'a']), turn('r4', ['o'], 'sl_other001')]
    expect(roundsOf('sl_slide0001', turns, takes)).toMatchObject([
      { requestId: 'r3', number: 2, groups: [{ parentId: 'b', takeIds: ['d'] }, { parentId: 'a', takeIds: ['c'] }] },
      { requestId: 'r1', number: 1, groups: [{ parentId: 'o', takeIds: ['a', 'b'] }] },
    ])
  })
})

describe('slideHash', () => {
  const slide: Slide = { id: 'sl_slide0001', layers: [{ id: 'ly_shape001', type: 'shape', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, shape: 'rect', fill: '#000000' }] }

  it('ignores key order and the slide id, and sees a changed layer', async () => {
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}')
    const reordered = { layers: slide.layers.map((l) => Object.fromEntries(Object.entries(l).reverse())), id: 'sl_other001' } as Slide
    expect(await slideHash(reordered)).toBe(await slideHash(slide))
    expect(await slideHash({ ...slide, layers: [{ ...slide.layers[0], x: 0.1 }] })).not.toBe(await slideHash(slide))
  })
})

describe('withSent', () => {
  const sent = (requestKey: string, error: string | null = null): SentAsk => ({ requestKey, slideId: null, text: `ask ${requestKey}`, parentTakeIds: [], createdAt: new Date(1), error })
  const saved = (requestKey: string): TurnView => ({ ...sent(requestKey), id: `ca_${requestKey}`, status: 'planning', reply: null, errorCode: null, rounds: [] })

  it('shows a sent ask at once, after the chat, as a planning turn keyed by its request key', () => {
    expect(withSent([saved('a')], [sent('b')]).map((t) => [t.requestKey, t.text, t.status])).toEqual([
      ['a', 'ask a', 'planning'],
      ['b', 'ask b', 'planning'],
    ])
  })

  it('shows the server copy alone once the chat has it, under the same key', () => {
    const turns = withSent([saved('a'), saved('b')], [sent('b')])
    expect(turns.map((t) => [t.requestKey, t.id])).toEqual([
      ['a', 'ca_a'],
      ['b', 'ca_b'],
    ])
  })

  it('keeps a failed send in the chat with its text and error', () => {
    expect(withSent([], [sent('a', 'unreachable')])).toMatchObject([{ requestKey: 'a', text: 'ask a', status: 'failed', sendError: 'unreachable' }])
  })
})
