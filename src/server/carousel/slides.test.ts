import { describe, expect, it, vi } from 'vitest'
import { defaultTextLayer, type CarouselDoc, type Slide } from '#/lib/carousel-doc'

vi.mock('#/server/db/client', () => ({ db: {} }))
const { assemble, slideChanges } = await import('./slides')

const slide = (n: number, text = `Slide ${n}`): Slide => ({ id: `sl_slide000${n}`, layers: [defaultTextLayer({ id: `ly_text000${n}`, text })] })
const doc = (...slides: Slide[]): CarouselDoc => ({ v: 1, title: 'T', aspect: '4:5', slides })
// Slides 1 to 4 in slots at positions 1 to 4.
const stored = assemble(
  { title: 'T', aspect: '4:5' },
  [1, 2, 3, 4].map((n) => ({ slotId: `st_${n}`, position: n, slideId: `sl_slide000${n}`, content: slide(n).layers })),
)!
// New slot ids for one call: st_new1, st_new2…
const slotIds = () => {
  let next = 0
  return () => `st_new${++next}`
}

describe('assemble', () => {
  it('orders the slides by slot position, and is null with no slides', () => {
    const rows = [3, 1, 2].map((n) => ({ slotId: `st_${n}`, position: n, slideId: `sl_slide000${n}`, content: slide(n).layers }))
    expect(assemble({ title: 'T', aspect: '1:1' }, rows)?.doc).toEqual({ ...doc(slide(1), slide(2), slide(3)), aspect: '1:1' })
    expect(assemble({ title: 'T', aspect: '1:1' }, [])).toBeNull()
  })
})

describe('slideChanges', () => {
  it('writes nothing for a document that did not change its slides', () => {
    expect(slideChanges(stored, { ...stored.doc, title: 'New' }, slotIds())).toEqual({ remove: [], add: [], move: [], update: [] })
  })

  it('moves a slide by rewriting its one slot, between its new neighbors', () => {
    expect(slideChanges(stored, doc(slide(1), slide(4), slide(2), slide(3)), slotIds())).toEqual({ remove: [], add: [], move: [{ slotId: 'st_4', position: 1.5 }], update: [] })
    expect(slideChanges(stored, doc(slide(2), slide(3), slide(4), slide(1)), slotIds()).move).toEqual([{ slotId: 'st_1', position: 5 }])
    expect(slideChanges(stored, doc(slide(4), slide(1), slide(2), slide(3)), slotIds()).move).toEqual([{ slotId: 'st_4', position: 0 }])
  })

  it('adds a slide in a new slot between its neighbors, and removes a slide with its slot', () => {
    const fresh = slide(5)
    expect(slideChanges(stored, doc(slide(1), fresh, slide(2), slide(4)), slotIds())).toEqual({
      remove: ['st_3'],
      add: [{ slotId: 'st_new1', slideId: fresh.id, position: 1.5, layers: fresh.layers }],
      move: [],
      update: [],
    })
  })

  it('updates the content of a slide whose layers changed, and only that one', () => {
    const edited = slide(2, 'Edited')
    expect(slideChanges(stored, doc(slide(1), edited, slide(3), slide(4)), slotIds()).update).toEqual([{ slideId: edited.id, layers: edited.layers }])
  })

  it('writes every slide of a new document in order', () => {
    const changes = slideChanges(null, doc(slide(1), slide(2)), slotIds())
    expect(changes.add.map((a) => [a.slideId, a.position])).toEqual([
      ['sl_slide0001', 1],
      ['sl_slide0002', 2],
    ])
  })

  it('renumbers every slot when two positions are too close to split', () => {
    const tight = assemble(
      { title: 'T', aspect: '4:5' },
      [1, 2].map((n) => ({ slotId: `st_${n}`, position: 1 + (n - 1) * Number.EPSILON, slideId: `sl_slide000${n}`, content: slide(n).layers })),
    )!
    const changes = slideChanges(tight, doc(slide(1), slide(3), slide(2)), slotIds())
    expect([...changes.move, ...changes.add].map((c) => [c.slotId, c.position])).toEqual([
      ['st_2', 3],
      ['st_new1', 2],
    ])
  })
})
