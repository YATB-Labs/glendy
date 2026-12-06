import { getTableName, type Table } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { applyAll, defaultTextLayer, type CarouselDoc, type Op, type Slide } from '#/lib/carousel-doc'

// Each statement as [what it does, its table, and the row values or set it writes].
vi.mock('#/server/db/client', () => ({
  db: {
    insert: (t: Table) => ({ values: (v: unknown) => ['insert', getTableName(t), v] }),
    update: (t: Table) => ({ set: (v: unknown) => ({ where: () => ['update', getTableName(t), v] }) }),
    delete: (t: Table) => ({ where: () => ['delete', getTableName(t)] }),
  },
}))
const { assemble, slideChanges, slideWrites } = await import('./slides')

const slide = (n: number, text = `Slide ${n}`): Slide => ({ id: `sl_slide000${n}`, layers: [defaultTextLayer({ id: `ly_text000${n}`, text })] })
const alt = (n: number): Slide => ({ id: `sl_altern00${n}`, layers: [] })
const doc = (...slides: Slide[]): CarouselDoc => ({ v: 1, title: 'T', aspect: '4:5', slides })
const row = (n: number, position = n) => ({ slotId: `st_${n}`, position, slideId: `sl_slide000${n}`, selected: true, order: 0, content: slide(n).layers })
// Slides 1 to 4 in slots at positions 1 to 4.
const stored = assemble({ title: 'T', aspect: '4:5' }, [1, 2, 3, 4].map((n) => row(n)))!
// Slides 1 and 2, with alternates 1 and 2 of slide 1 in its slot, in that order.
const varied = assemble({ title: 'T', aspect: '4:5' }, [
  row(1),
  row(2),
  { slotId: 'st_1', position: 1, slideId: 'sl_altern002', selected: false, order: 1, content: [] },
  { slotId: 'st_1', position: 1, slideId: 'sl_altern001', selected: false, order: 0, content: [] },
])!
// New slot ids for one call: st_new1, st_new2…
const slotIds = () => {
  let next = 0
  return () => `st_new${++next}`
}
const after = (ops: Op[]) => {
  const result = applyAll(varied.doc, ops)
  if ('error' in result) throw new Error(result.error)
  return result.doc
}
const none = { slots: { remove: [], add: [], move: [] }, slides: { remove: [], add: [], update: [] } }

describe('assemble', () => {
  it('orders the slides by slot position, and is null with no slides', () => {
    const rows = [3, 1, 2].map((n) => row(n))
    expect(assemble({ title: 'T', aspect: '1:1' }, rows)?.doc).toEqual({ ...doc(slide(1), slide(2), slide(3)), aspect: '1:1' })
    expect(assemble({ title: 'T', aspect: '1:1' }, [])).toBeNull()
  })

  it('puts each slot unselected slides under its selected slide, in order', () => {
    expect(varied.doc).toEqual({ ...doc(slide(1), slide(2)), alternates: { sl_slide0001: [alt(1), alt(2)] } })
  })
})

describe('slideChanges', () => {
  it('writes nothing for a document that did not change its slides', () => {
    expect(slideChanges(stored, { ...stored.doc, title: 'New' }, slotIds())).toEqual(none)
    expect(slideChanges(varied, { ...varied.doc, title: 'New' }, slotIds())).toEqual(none)
  })

  it('moves a slide by rewriting its one slot, between its new neighbors', () => {
    expect(slideChanges(stored, doc(slide(1), slide(4), slide(2), slide(3)), slotIds())).toEqual({ ...none, slots: { ...none.slots, move: [{ slotId: 'st_4', position: 1.5 }] } })
    expect(slideChanges(stored, doc(slide(2), slide(3), slide(4), slide(1)), slotIds()).slots.move).toEqual([{ slotId: 'st_1', position: 5 }])
    expect(slideChanges(stored, doc(slide(4), slide(1), slide(2), slide(3)), slotIds()).slots.move).toEqual([{ slotId: 'st_4', position: 0 }])
  })

  it('adds a slide in a new slot between its neighbors, and removes a slide with its slot', () => {
    const fresh = slide(5)
    expect(slideChanges(stored, doc(slide(1), fresh, slide(2), slide(4)), slotIds())).toEqual({
      slots: { remove: ['st_3'], add: [{ slotId: 'st_new1', position: 1.5 }], move: [] },
      slides: { remove: ['sl_slide0003'], add: [{ slotId: 'st_new1', slideId: fresh.id, selected: true, position: 0, layers: fresh.layers }], update: [] },
    })
  })

  it('updates the content of a slide whose layers changed, and only that one', () => {
    const edited = slide(2, 'Edited')
    expect(slideChanges(stored, doc(slide(1), edited, slide(3), slide(4)), slotIds()).slides.update).toEqual([{ slideId: edited.id, set: { content: edited.layers } }])
  })

  it('writes every slide of a new document in order', () => {
    const changes = slideChanges(null, { ...doc(slide(1), slide(2)), alternates: { sl_slide0002: [alt(1)] } }, slotIds())
    expect(changes.slots.add).toEqual([
      { slotId: 'st_new1', position: 1 },
      { slotId: 'st_new2', position: 2 },
    ])
    expect(changes.slides.add.map((a) => [a.slideId, a.slotId, a.selected, a.position])).toEqual([
      ['sl_slide0001', 'st_new1', true, 0],
      ['sl_slide0002', 'st_new2', true, 0],
      ['sl_altern001', 'st_new2', false, 0],
    ])
  })

  it('renumbers every slot when two positions are too close to split', () => {
    const tight = assemble({ title: 'T', aspect: '4:5' }, [1, 2].map((n) => row(n, 1 + (n - 1) * Number.EPSILON)))!
    const changes = slideChanges(tight, doc(slide(1), slide(3), slide(2)), slotIds())
    expect([...changes.slots.move, ...changes.slots.add].map((c) => [c.slotId, c.position])).toEqual([
      ['st_2', 3],
      ['st_new1', 2],
    ])
  })

  it('adds an alternate as an unselected slide in its slot, after the others', () => {
    expect(slideChanges(varied, after([{ op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3) }]), slotIds())).toEqual({
      ...none,
      slides: { ...none.slides, add: [{ slotId: 'st_1', slideId: 'sl_altern003', selected: false, position: 2, layers: [] }] },
    })
  })

  it('selects an alternate by swapping the flags and places in its slot', () => {
    expect(slideChanges(varied, after([{ op: 'slide.select', slideId: 'sl_altern002' }]), slotIds())).toEqual({
      ...none,
      slides: {
        ...none.slides,
        update: [
          { slideId: 'sl_altern002', set: { selected: true } },
          { slideId: 'sl_slide0001', set: { selected: false, position: 1 } },
        ],
      },
    })
  })

  it('removes a selected slide by selecting the newest alternate, and an alternate alone', () => {
    expect(slideChanges(varied, after([{ op: 'slide.remove', slideId: 'sl_slide0001' }]), slotIds())).toEqual({
      ...none,
      slides: { ...none.slides, remove: ['sl_slide0001'], update: [{ slideId: 'sl_altern002', set: { selected: true } }] },
    })
    expect(slideChanges(varied, after([{ op: 'slide.remove', slideId: 'sl_altern001' }]), slotIds())).toEqual({
      ...none,
      slides: { ...none.slides, remove: ['sl_altern001'], update: [{ slideId: 'sl_altern002', set: { position: 0 } }] },
    })
  })

  it('updates the content of an alternate', () => {
    const layer = defaultTextLayer({ id: 'ly_new00001' })
    expect(slideChanges(varied, after([{ op: 'layer.add', slideId: 'sl_altern001', layer }]), slotIds()).slides.update).toEqual([{ slideId: 'sl_altern001', set: { content: [layer] } }])
  })
})

describe('slideWrites', () => {
  // A slot holds one selected slide at a time, so the old one stops being selected, or goes, first.
  it('unselects or deletes the selected slide before another in its slot is selected', () => {
    const swap = slideWrites('ca_1', slideChanges(varied, after([{ op: 'slide.select', slideId: 'sl_altern001' }]), slotIds()))
    expect(swap).toEqual([
      ['update', 'carousel_slide', { selected: false }],
      ['update', 'carousel_slide', { selected: true }],
    ])
    const promote = slideWrites('ca_1', slideChanges(varied, after([{ op: 'slide.remove', slideId: 'sl_slide0001' }]), slotIds()))
    expect(promote).toEqual([
      ['delete', 'carousel_slide'],
      ['update', 'carousel_slide', { selected: true }],
    ])
    const select = slideWrites('ca_1', slideChanges(varied, after([{ op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3), select: true }]), slotIds()))
    expect(select).toEqual([
      ['update', 'carousel_slide', { selected: false, position: 2 }],
      ['insert', 'carousel_slide', expect.objectContaining({ id: 'sl_altern003', selected: true })],
    ])
  })
})
