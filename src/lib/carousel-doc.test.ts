import { describe, expect, it } from 'vitest'
import {
  apply,
  applyAll,
  aspectRatio,
  Aspect,
  ASPECTS,
  BOARD_ID,
  defaultBoard,
  findContainer,
  framePos,
  frameSequenceOps,
  reparentOps,
  CarouselDoc,
  Color,
  DEFAULT_TEXT_LETTER_SPACING,
  DEFAULT_TEXT_LINE_HEIGHT,
  defaultShapeLayer,
  defaultTextLayer,
  exportSize,
  Layer,
  LayerPatch,
  MAX_DOC_BYTES,
  MAX_LAYERS,
  newId,
  Op,
  photoLayer,
  photoRefs,
  rewritePhotoSrc,
  slidePhotos,
  type HtmlLayer,
  type ShapeLayer,
  Slide,
} from './carousel-doc'

const text = defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })
const box: ShapeLayer = { id: 'ly_shape001', type: 'shape', x: 0.1, y: 0.1, w: 0.3, h: 0.2, rotation: 0, opacity: 1, shape: 'rect', fill: '#548cff' }
const slide = (n: number, layers: Slide['layers'] = []): Slide => ({ id: `sl_slide000${n}`, layers })

const doc: CarouselDoc = CarouselDoc.parse({
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [slide(1, [text, box]), slide(2), slide(3), { id: 'sl_noPhoto01', layers: [] }],
})

const applied = (d: CarouselDoc, op: Op) => {
  const result = apply(d, Op.parse(op))
  if ('error' in result) throw new Error(result.error)
  return result
}

describe('apply', () => {
  const cases: [string, Op, (d: CarouselDoc) => unknown, unknown][] = [
    ['slide.add after a slide', { op: 'slide.add', after: 'sl_slide0001', slide: slide(4) }, (d) => d.slides.map((s) => s.id), ['sl_slide0001', 'sl_slide0004', 'sl_slide0002', 'sl_slide0003', 'sl_noPhoto01']],
    ['slide.add first', { op: 'slide.add', after: null, slide: slide(4) }, (d) => d.slides[0].id, 'sl_slide0004'],
    ['slide.remove', { op: 'slide.remove', slideId: 'sl_slide0002' }, (d) => d.slides.map((s) => s.id), ['sl_slide0001', 'sl_slide0003', 'sl_noPhoto01']],
    ['slide.remove the first', { op: 'slide.remove', slideId: 'sl_slide0001' }, (d) => d.slides.map((s) => s.id), ['sl_slide0002', 'sl_slide0003', 'sl_noPhoto01']],
    ['slide.replace keeps the id and swaps the design', { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(1, [{ ...box, id: 'ly_shape009' }]) }, (d) => [d.slides.map((s) => s.id), d.slides[0].layers.map((l) => l.id)], [['sl_slide0001', 'sl_slide0002', 'sl_slide0003', 'sl_noPhoto01'], ['ly_shape009']]],
    ['slide.move', { op: 'slide.move', slideId: 'sl_slide0001', toIndex: 2 }, (d) => d.slides.map((s) => s.id), ['sl_slide0002', 'sl_slide0003', 'sl_slide0001', 'sl_noPhoto01']],
    ['slide.move past the end', { op: 'slide.move', slideId: 'sl_slide0001', toIndex: 9 }, (d) => d.slides.at(-1)?.id, 'sl_slide0001'],
    ['layer.add on top', { op: 'layer.add', slideId: 'sl_slide0001', layer: { ...box, id: 'ly_shape002' } }, (d) => d.slides[0].layers.map((l) => l.id), ['ly_text0001', 'ly_shape001', 'ly_shape002']],
    ['layer.add at an index', { op: 'layer.add', slideId: 'sl_slide0001', layer: { ...box, id: 'ly_shape002' }, index: 0 }, (d) => d.slides[0].layers[0].id, 'ly_shape002'],
    ['layer.update', { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'New hook', x: 0.2, background: '#000000' } }, (d) => d.slides[0].layers[0], { ...text, text: 'New hook', x: 0.2, background: '#000000' }],
    ['layer.remove', { op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_text0001' }, (d) => d.slides[0].layers, [box]],
    ['layer.move', { op: 'layer.move', slideId: 'sl_slide0001', layerId: 'ly_text0001', toIndex: 1 }, (d) => d.slides[0].layers, [box, text]],
    ['doc.setAspect', { op: 'doc.setAspect', aspect: '9:16' }, (d) => d.aspect, '9:16'],
    ['doc.setAspect to landscape', { op: 'doc.setAspect', aspect: '16:9' }, (d) => d.aspect, '16:9'],
    ['doc.setTitle', { op: 'doc.setTitle', title: 'Bay week' }, (d) => d.title, 'Bay week'],
  ]

  it.each(cases)('%s applies, and its inverse restores the exact document', (_name, op, read, expected) => {
    const before = structuredClone(doc)
    const { doc: next, inverse } = applied(doc, op)
    expect(read(next)).toEqual(expected)
    expect(CarouselDoc.parse(next)).toEqual(next)
    expect(inverse && applied(next, inverse).doc).toEqual(doc)
    expect(doc).toEqual(before)
  })

  it.each<[string, CarouselDoc, Op, string]>([
    ['slide_not_found for slide.add after', doc, { op: 'slide.add', after: 'sl_missing01', slide: slide(4) }, 'slide_not_found'],
    ['layer_not_found', doc, { op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_missing01' }, 'layer_not_found'],
    ['last_slide', { ...doc, slides: [slide(1)] }, { op: 'slide.remove', slideId: 'sl_slide0001' }, 'last_slide'],
    ['too_many_layers', { ...doc, slides: [slide(1, Array.from({ length: MAX_LAYERS }, (_, i) => ({ ...box, id: `ly_layer${String(i).padStart(4, '0')}` })))] }, { op: 'layer.add', slideId: 'sl_slide0001', layer: box }, 'too_many_layers'],
    ['id_taken for a slide', doc, { op: 'slide.add', after: null, slide: slide(2) }, 'id_taken'],
    ['id_taken for a layer', doc, { op: 'layer.add', slideId: 'sl_slide0001', layer: box }, 'id_taken'],
    ['id_taken inside a new slide', doc, { op: 'slide.add', after: null, slide: slide(4, [box, box]) }, 'id_taken'],
    ['invalid_value for a replacement with another id', doc, { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(2) }, 'invalid_value'],
    ['id_taken for a replacement layer used on another slide', { ...doc, slides: [slide(1), slide(2, [box])] }, { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(1, [box]) }, 'id_taken'],
    ['id_taken for a layer twice in a replacement', doc, { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(1, [box, box]) }, 'id_taken'],
    ['slide_not_found for a replacement', doc, { op: 'slide.replace', slideId: 'sl_missing01', slide: { ...slide(1), id: 'sl_missing01' } }, 'slide_not_found'],
    ['invalid_value for a shape field on text', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { h: 0.5 } }, 'invalid_value'],
    ['invalid_value for a text field on a shape', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_shape001', patch: { text: 'Hi' } }, 'invalid_value'],
  ])('rejects with %s', (_name, d, op, error) => {
    expect(apply(d, Op.parse(op))).toEqual({ error })
  })
})

describe('freeform board', () => {
  const framed: CarouselDoc = {
    ...doc,
    board: {
      pool: [slide(4), slide(5), slide(6)],
      loose: { id: BOARD_ID, layers: [{ ...box, id: 'ly_loose001', x: -2, y: 3 }] },
      frames: { [slide(2).id]: { x: -1.123456, y: 4 }, [slide(5).id]: { x: -3, y: 1.5 } },
    },
  }
  function roundTrip(before: CarouselDoc, op: Op) {
    const beforeCopy = structuredClone(before)
    const { doc: after, inverse } = applied(before, op)
    expect(CarouselDoc.parse(after)).toEqual(after)
    if (!inverse) throw new Error('Missing inverse')
    const reverted = applied(after, inverse)
    expect(reverted.doc).toEqual(before)
    expect(reverted.inverse && applied(reverted.doc, reverted.inverse).doc).toEqual(after)
    expect(before).toEqual(beforeCopy)
    return after
  }

  it('keeps legacy v1 documents unchanged and derives separate default rows', () => {
    expect(CarouselDoc.parse(doc)).not.toHaveProperty('board')
    expect(framePos(doc, slide(3).id)).toEqual({ x: 2.4, y: 0 })
    expect(framePos(framed, slide(6).id)).toEqual({ x: 2.4, y: 1.28 })
    expect(framePos(framed, slide(5).id)).toEqual({ x: -3, y: 1.5 })
    expect(framePos(framed, BOARD_ID)).toBeUndefined()
    expect(findContainer(framed, BOARD_ID)).toEqual(framed.board!.loose)
    expect(findContainer(framed, slide(5).id)).toEqual(slide(5))
    expect(findContainer(doc, BOARD_ID)).toBeUndefined()
    expect(CarouselDoc.safeParse({ ...doc, board: { ...defaultBoard(), loose: slide(1) } }).success).toBe(false)
  })

  it('places and unplaces frames with exact coordinates and preserves the presence of the board', () => {
    const place: Op = { op: 'frame.place', slideId: slide(2).id, x: 2.33333, y: -1.11111 }
    expect(roundTrip(doc, place).board?.frames).toEqual({ [slide(2).id]: { x: 2.3333, y: -1.1111 } })
    roundTrip({ ...doc, board: defaultBoard() }, place)
    roundTrip(framed, place)
    roundTrip(framed, { ...place, slideId: slide(4).id })
    expect(roundTrip(framed, { op: 'frame.unplace', slideId: slide(2).id }).board?.frames).not.toHaveProperty(slide(2).id)
    expect(apply(doc, { op: 'frame.unplace', slideId: slide(2).id })).toEqual({ doc, inverse: null })
    expect(apply(doc, { ...place, slideId: slide(9).id })).toEqual({ error: 'slide_not_found' })
    expect(apply(framed, { ...place, slideId: BOARD_ID })).toEqual({ error: 'slide_not_found' })
  })

  it('adds, replaces, and removes pool frames and restores the pool order and saved position', () => {
    expect(roundTrip(doc, { op: 'pool.add', slide: slide(5), x: 1.23456, y: -4.2 }).board?.frames).toEqual({ [slide(5).id]: { x: 1.2346, y: -4.2 } })
    expect(roundTrip(framed, { op: 'pool.add', slide: slide(7) }).board?.pool).toEqual([...framed.board!.pool, slide(7)])
    const copy = slide(5, [{ ...text, id: 'ly_draft001' }])
    expect(roundTrip(framed, { op: 'slide.replace', slideId: copy.id, slide: copy }).board?.pool[1]).toEqual(copy)
    const removed = roundTrip(framed, { op: 'slide.remove', slideId: slide(5).id })
    expect(removed.board?.frames).not.toHaveProperty(slide(5).id)
    expect(removed.board?.pool).toEqual([slide(4), slide(6)])
    expect(roundTrip(framed, { op: 'slide.remove', slideId: slide(2).id }).board?.frames).not.toHaveProperty(slide(2).id)
  })

  it('swaps or inserts a middle draft into the final carousel and unlinks without losing a frame', () => {
    const draft = slide(5)
    const linked = roundTrip(framed, { op: 'slide.link', slideId: draft.id, toIndex: 1, swap: true })
    expect(linked.slides[1]).toEqual(draft)
    expect(linked.board).toEqual({ ...framed.board, pool: [slide(4), slide(2), slide(6)] })
    expect(roundTrip(framed, { op: 'slide.link', slideId: draft.id, toIndex: 0, swap: false }).slides[0]).toEqual(draft)
    expect(roundTrip(framed, { op: 'slide.link', slideId: draft.id, toIndex: 50, swap: true }).slides.at(-1)).toEqual(draft)
    roundTrip(framed, { op: 'slide.unlink', slideId: slide(2).id })
    const unlinked = roundTrip(doc, { op: 'slide.unlink', slideId: slide(2).id })
    expect(unlinked.board?.pool).toEqual([slide(2)])
  })

  it('keeps board frames stationary when a strip gesture changes the final sequence', () => {
    const swap: Op = { op: 'slide.link', slideId: slide(4).id, toIndex: 0, swap: true }
    const result = applyAll(framed, frameSequenceOps(framed, swap))
    if ('error' in result) throw new Error(result.error)
    expect(result.doc.slides[0].id).toBe(slide(4).id)
    expect(result.doc.board?.pool[0].id).toBe(slide(1).id)
    for (const frame of [...framed.slides, ...framed.board!.pool]) {
      expect(framePos(result.doc, frame.id)).toEqual(framePos(framed, frame.id))
    }
    expect(applyAll(result.doc, result.inverse)).toMatchObject({ doc: framed })
  })

  it('duplicates a carousel slide as the next slide while keeping existing frames stationary', () => {
    const copy = slide(7)
    const placed = { x: 0, y: 1.28 }
    const add: Op = { op: 'slide.add', after: slide(1).id, slide: copy, frame: placed }
    const fromPlain = applyAll(doc, frameSequenceOps(doc, add))
    if ('error' in fromPlain) throw new Error(fromPlain.error)
    expect(fromPlain.doc.slides.map((s) => s.id)).toEqual([slide(1).id, copy.id, slide(2).id, slide(3).id, 'sl_noPhoto01'])
    expect(framePos(fromPlain.doc, copy.id)).toEqual(placed)
    for (const frame of doc.slides) {
      expect(framePos(fromPlain.doc, frame.id)).toEqual(framePos(doc, frame.id))
    }
    const undonePlain = applyAll(fromPlain.doc, fromPlain.inverse)
    if ('error' in undonePlain) throw new Error(undonePlain.error)
    expect(undonePlain.doc).toEqual(doc)
    expect(undonePlain.doc.board).toBeUndefined()

    const withGap: CarouselDoc = {
      ...framed,
      board: { ...framed.board!, slots: [slide(1).id, null, slide(2).id, slide(3).id, 'sl_noPhoto01'] },
    }
    const fromGap = applyAll(withGap, frameSequenceOps(withGap, add))
    if ('error' in fromGap) throw new Error(fromGap.error)
    expect(fromGap.doc.board?.slots).toEqual([slide(1).id, copy.id, null, slide(2).id, slide(3).id, 'sl_noPhoto01'])
    expect(fromGap.doc.board?.pool).toEqual(withGap.board?.pool)
    expect(applyAll(fromGap.doc, fromGap.inverse)).toMatchObject({ doc: withGap })
  })

  it('runs all layer ops on loose layers and pool frames', () => {
    const added = { ...text, id: 'ly_board001', x: -1.5, y: 2.1 }
    const loose = roundTrip(doc, { op: 'layer.add', slideId: BOARD_ID, layer: added })
    expect(loose.board?.loose.layers).toEqual([added])
    for (const id of [BOARD_ID, slide(5).id]) {
      const withLayer = roundTrip(framed, { op: 'layer.add', slideId: id, layer: added })
      expect(roundTrip(withLayer, { op: 'layer.update', slideId: id, layerId: added.id, patch: { opacity: 0.5 } })).not.toEqual(withLayer)
      roundTrip(withLayer, { op: 'layer.remove', slideId: id, layerId: added.id })
    }
    const two = { ...framed, board: { ...framed.board!, loose: { id: BOARD_ID, layers: [framed.board!.loose.layers[0], added] } } }
    expect(roundTrip(two, { op: 'layer.move', slideId: BOARD_ID, layerId: added.id, toIndex: 0 }).board?.loose.layers[0]).toEqual(added)
  })

  it('reparents across final, draft, and loose containers in one reversible batch', () => {
    const move = (before: CarouselDoc, from: string, to: string) => {
      const ops = reparentOps(before, text.id, from, to, -2.55555, 5.44444)
      expect(ops.map((op) => op.op)).toEqual(['layer.remove', 'layer.add'])
      const result = applyAll(before, ops)
      if ('error' in result) throw new Error(result.error)
      expect(findContainer(result.doc, from)?.layers).not.toContainEqual(text)
      expect(findContainer(result.doc, to)?.layers.at(-1)).toEqual({ ...text, x: -2.5556, y: 5.4444 })
      expect(applyAll(result.doc, result.inverse)).toMatchObject({ doc: before })
      if (!before.board) expect(applyAll(result.doc, result.inverse)).not.toHaveProperty('doc.board')
      return result.doc
    }
    move(doc, slide(1).id, BOARD_ID)
    move(move(move(framed, slide(1).id, slide(5).id), slide(5).id, BOARD_ID), BOARD_ID, slide(2).id)
    expect(reparentOps(doc, 'ly_missing01', slide(1).id, BOARD_ID, 0, 0)).toEqual([])
  })

  it('rejects cross-container IDs, has no frame limit, and keeps the final minimum', () => {
    const full = { ...framed, board: { ...framed.board!, pool: Array.from({ length: 40 }, (_, i) => slide(i + 10)) } }
    const finalFull = { ...framed, slides: Array.from({ length: 40 }, (_, i) => slide(i + 10)) }
    const addPool = (slide: Slide): Op => ({ op: 'pool.add', slide })
    expect(apply(framed, addPool(slide(2)))).toEqual({ error: 'id_taken' })
    expect(apply(framed, addPool(slide(5)))).toEqual({ error: 'id_taken' })
    expect(apply(framed, addPool({ id: BOARD_ID, layers: [] }))).toEqual({ error: 'id_taken' })
    expect(apply(framed, addPool(slide(7, [box])))).toEqual({ error: 'id_taken' })
    expect(apply(framed, addPool(slide(7, framed.board!.loose.layers)))).toEqual({ error: 'id_taken' })
    expect(apply(framed, { op: 'slide.add', after: null, slide: slide(5) })).toEqual({ error: 'id_taken' })
    expect(apply(framed, { op: 'layer.add', slideId: BOARD_ID, layer: box })).toEqual({ error: 'id_taken' })
    roundTrip(full, addPool(slide(7)))
    roundTrip(full, { op: 'slide.add', after: slide(1).id, slide: slide(7) })
    roundTrip(full, { op: 'slide.unlink', slideId: slide(1).id })
    const slotsWithGap: CarouselDoc = {
      ...framed,
      slides: Array.from({ length: 39 }, (_, i) => slide(i + 10)),
      board: {
        ...framed.board!,
        slots: [...Array.from({ length: 39 }, (_, i) => slide(i + 10).id), null],
      },
    }
    roundTrip(slotsWithGap, { op: 'slide.add', after: slide(10).id, slide: slide(99) })
    roundTrip(finalFull, { op: 'slot.add' })
    const unlinkedOnly = roundTrip({ ...doc, slides: [slide(1)] }, { op: 'slide.unlink', slideId: slide(1).id })
    expect(unlinkedOnly.slides).toEqual([])
    expect(unlinkedOnly.board?.slots).toEqual([null])
    expect(unlinkedOnly.board?.pool).toEqual([slide(1)])
    const withEmptySlot = roundTrip(doc, { op: 'slot.add' })
    expect(withEmptySlot.board?.slots?.at(-1)).toBeNull()
    roundTrip(finalFull, { op: 'slide.link', slideId: slide(5).id, toIndex: 0, swap: false })
    roundTrip(finalFull, { op: 'slide.link', slideId: slide(5).id, toIndex: 0, swap: true })
  })

  it('unlinks and deletes a placed slide along with its layers in one reversible batch', () => {
    const single = { ...doc, slides: [slide(1, [box, text])] }
    const batch: Op[] = [
      ...frameSequenceOps(single, { op: 'slide.unlink', slideId: slide(1).id }),
      { op: 'slide.remove', slideId: slide(1).id },
    ]
    const removed = applyAll(single, batch)
    if ('error' in removed) throw new Error(removed.error)
    expect(removed.doc.slides).toEqual([])
    expect(removed.doc.board?.pool).toEqual([])
    expect(removed.doc.board?.slots).toEqual([null])
    expect(findContainer(removed.doc, slide(1).id)).toBeUndefined()
    const restored = applyAll(removed.doc, removed.inverse)
    if ('error' in restored) throw new Error(restored.error)
    expect(restored.doc).toEqual(single)
  })

  it('sets and resets frame background color on both slides and board frames reversibly', () => {
    const coloredSlide = roundTrip(framed, { op: 'slide.setBackground', slideId: slide(1).id, background: '#f5efe6' })
    expect(coloredSlide.slides[0].background).toBe('#f5efe6')
    const resetSlide = roundTrip(coloredSlide, { op: 'slide.setBackground', slideId: slide(1).id, background: null })
    expect(resetSlide.slides[0].background).toBeUndefined()

    const coloredFrame = roundTrip(framed, { op: 'slide.setBackground', slideId: slide(5).id, background: '#548cff' })
    expect(findContainer(coloredFrame, slide(5).id)?.background).toBe('#548cff')
    expect(apply(framed, { op: 'slide.setBackground', slideId: BOARD_ID, background: '#ffffff' })).toEqual({ error: 'slide_not_found' })
  })
})

describe('applyAll', () => {
  const ops: Op[] = [
    { op: 'slide.add', after: 'sl_noPhoto01', slide: slide(4, [{ ...text, id: 'ly_text0002' }]) },
    { op: 'layer.update', slideId: 'sl_slide0004', layerId: 'ly_text0002', patch: { color: '#ffee00' } },
    { op: 'slide.move', slideId: 'sl_slide0004', toIndex: 0 },
    { op: 'slide.remove', slideId: 'sl_slide0002' },
    { op: 'doc.setTitle', title: 'Remix' },
  ]

  it('applies a batch in order, and its inverse reverts all of it', () => {
    const result = applyAll(doc, ops)
    if ('error' in result) throw new Error(result.error)
    expect(result.doc.slides.map((s) => s.id)).toEqual(['sl_slide0004', 'sl_slide0001', 'sl_slide0003', 'sl_noPhoto01'])
    expect(result.doc.slides[0].layers[0]).toMatchObject({ color: '#ffee00' })
    const back = applyAll(result.doc, result.inverse)
    expect(back).toEqual({ doc, inverse: ops.map((op) => expect.objectContaining({ op: op.op })) })
  })

  it('fails the whole batch at the first bad op, with its index', () => {
    expect(applyAll(doc, [ops[0], { op: 'slide.remove', slideId: 'sl_missing01' }, ops[4]])).toEqual({ error: 'slide_not_found', index: 1 })
  })

  it('undoes batched multi-layer moves and deletes in one step, restoring original z-order', () => {
    const a = { ...box, id: 'ly_box00001', x: 0.1, y: 0.1 }
    const b = { ...text, id: 'ly_text0001', x: 0.2, y: 0.2 }
    const c = { ...box, id: 'ly_box00002', x: 0.3, y: 0.3 }
    const base = { ...doc, slides: [slide(1, [a, b, c])] }

    const moved = applyAll(base, [
      { op: 'layer.update', slideId: 'sl_slide0001', layerId: a.id, patch: { x: 0.2, y: 0.25 } },
      { op: 'layer.update', slideId: 'sl_slide0001', layerId: c.id, patch: { x: 0.4, y: 0.45 } },
    ])
    if ('error' in moved) throw new Error(moved.error)
    expect(moved.doc.slides[0].layers.map((l) => [l.id, l.x, l.y])).toEqual([
      [a.id, 0.2, 0.25],
      [b.id, 0.2, 0.2],
      [c.id, 0.4, 0.45],
    ])
    const unmoved = applyAll(moved.doc, moved.inverse)
    if ('error' in unmoved) throw new Error(unmoved.error)
    expect(unmoved.doc).toEqual(base)

    const removed = applyAll(base, [
      { op: 'layer.remove', slideId: 'sl_slide0001', layerId: a.id },
      { op: 'layer.remove', slideId: 'sl_slide0001', layerId: c.id },
    ])
    if ('error' in removed) throw new Error(removed.error)
    expect(removed.doc.slides[0].layers.map((l) => l.id)).toEqual([b.id])
    const restored = applyAll(removed.doc, removed.inverse)
    if ('error' in restored) throw new Error(restored.error)
    expect(restored.doc).toEqual(base)
  })

  it('rejects a batch that makes the document bigger than 256 KB', () => {
    const big = Array.from({ length: MAX_LAYERS }, (_, i) => ({ ...text, id: `ly_layer${String(i).padStart(4, '0')}`, text: 'x'.repeat(500) }))
    const full = { ...doc, slides: [slide(1, big), slide(2, big), slide(3, big)] }
    expect(applyAll(full, [{ op: 'doc.setTitle', title: 'ok' }])).not.toHaveProperty('error')
    const result = applyAll(full, [{ op: 'doc.setTitle', title: 'ok' }, { op: 'slide.add', after: null, slide: slide(4, big) }])
    expect(result).toEqual({ error: 'invalid_value', index: 1 })
    expect(JSON.stringify(full).length).toBeLessThan(MAX_DOC_BYTES)
  })
})

describe('schemas', () => {
  it('stores a hex color as lowercase #rrggbb, and refuses anything else', () => {
    expect(Color.parse(' #548CFF ')).toBe('#548cff')
    expect(Color.parse('#FFF')).toBe('#ffffff')
    for (const bad of ['#ffff', '548cff', '#gggggg', 'red']) expect(Color.safeParse(bad).success).toBe(false)
  })

  it('caps text at 500 characters, and a slide at 100 layers, with no cap on slides', () => {
    expect(Layer.safeParse({ ...text, text: 'x'.repeat(500) }).success).toBe(true)
    expect(Layer.safeParse({ ...text, text: 'x'.repeat(501) }).success).toBe(false)
    expect(Op.safeParse({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'x'.repeat(501) } }).success).toBe(false)
    const layers = (n: number) => Array.from({ length: n }, (_, i) => ({ ...box, id: `ly_layer${String(i).padStart(4, '0')}` }))
    expect(CarouselDoc.safeParse({ ...doc, slides: [slide(1, layers(100))] }).success).toBe(true)
    expect(CarouselDoc.safeParse({ ...doc, slides: [slide(1, layers(101))] }).success).toBe(false)
    const slides = (n: number) => Array.from({ length: n }, (_, i) => ({ ...slide(1), id: `sl_slide${String(i).padStart(4, '0')}` }))
    expect(CarouselDoc.safeParse({ ...doc, slides: slides(50) }).success).toBe(true)
    expect(CarouselDoc.safeParse({ ...doc, slides: [] }).success).toBe(false)
  })

  it('makes ids and default text layers that the schema accepts', () => {
    expect(newId('sl')).toMatch(/^sl_[A-Za-z0-9]{8,}$/)
    expect(newId('ly')).not.toBe(newId('ly'))
    expect(Layer.parse(defaultTextLayer())).toMatchObject({ font: 'TikTok Sans', color: '#ffffff', outline: '#000000', background: null, align: 'center', weight: 800 })
  })

  it('takes an html layer with a name and a box, updates its markup with an undoable inverse, and rejects html on other layers', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, name: 'Background', html: '<div style="background:#000"></div>' }
    const nextHtml = '<div style="background:#fff">Hello</div>'
    const d = applied(
      { ...doc, slides: [slide(1, [card])] },
      { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_html0001', patch: { name: 'Night sky', h: 0.5, opacity: 0.4, html: nextHtml } },
    )
    expect(d.doc.slides[0].layers[0]).toMatchObject({ name: 'Night sky', h: 0.5, opacity: 0.4, html: nextHtml })
    expect(d.inverse).toEqual({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_html0001', patch: { name: 'Background', h: 1.25, opacity: 1, html: card.html } })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { html: '<b>x</b>' } })).toEqual({ error: 'invalid_value' })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { name: 'Hook' } })).toEqual({ error: 'invalid_value' })
    expect(Op.safeParse({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_html0001', patch: { html: 'x'.repeat(16_001) } }).success).toBe(false)
    expect(Layer.safeParse({ ...card, html: 'x'.repeat(16_001) }).success).toBe(false)
    expect(Layer.safeParse({ ...card, role: 'person' }).success).toBe(false)
  })

  it('drops a person placeholder that old code wrote, and keeps the other layers in order', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, name: 'Background', html: '' }
    const person = { ...card, id: 'ly_person01', name: 'Person', role: 'person' }
    const text = { ...defaultTextLayer(), id: 'ly_text0001' }
    expect(Slide.parse({ id: 'sl_slide0001', layers: [card, person, text] }).layers.map((l) => l.id)).toEqual(['ly_html0001', 'ly_text0001'])
  })

  it('finds the photos an html layer shows, each once', () => {
    expect(photoRefs('<img src="photo:ph_abc12345"><img src="photo:ph_abc12345" /><p>photo:ph_notasrc1</p><img src="photo:ph_def67890">')).toEqual(['ph_abc12345', 'ph_def67890'])
    expect(photoRefs("<img src='photo:ph_abc12345'><img src=photo:ph_def67890>")).toEqual(['ph_abc12345', 'ph_def67890'])
    expect(rewritePhotoSrc("<img src='photo:ph_abc12345'>", (id) => (id === 'ph_abc12345' ? 'photo:ph_rewritten1' : undefined))).toBe('<img src="photo:ph_rewritten1">')
  })

  it('fills, replaces and zooms a photo layer as one undoable layer.update each, and never gives another layer a photo', () => {
    const framed = photoLayer({ photoId: 'ph_frame0001', mediaAspect: 9 / 16 }, '4:5')
    const d = applied({ ...doc, slides: [slide(1, [framed])] }, { op: 'layer.update', slideId: 'sl_slide0001', layerId: framed.id, patch: { photoId: 'ph_upload001', crop: { zoom: 2, cx: 0.4, cy: 0.5, rotation: 0 } } })
    expect(d.doc.slides[0].layers[0]).toMatchObject({ x: framed.x, w: framed.w, photoId: 'ph_upload001', crop: { zoom: 2 } })
    expect(d.inverse).toEqual({ op: 'layer.update', slideId: 'sl_slide0001', layerId: framed.id, patch: { photoId: 'ph_frame0001', crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } } })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { photoId: 'ph_upload001' } })).toEqual({ error: 'invalid_value' })
  })

  it('places a new photo layer inside the slide at its shape, centered where it is dropped', () => {
    const tall = photoLayer({ photoId: 'ph_frame0001', mediaAspect: 9 / 16 }, '1:1')
    expect(tall.y + tall.h).toBeLessThanOrEqual(1)
    expect(Math.abs(tall.w / tall.h - 9 / 16)).toBeLessThan(0.01)
    const wide = photoLayer({ photoId: 'ph_frame0001', mediaAspect: 2 }, '4:5', { x: 0.95, y: 0.1 })
    expect(wide).toMatchObject({ x: 0.4, y: 0, w: 0.6, h: 0.3 })
    expect(Layer.parse(wide)).toEqual(wide)
  })

  it('lists every photo a slide shows: its photo layers and its html layers', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, name: 'Card', html: '<img src="photo:ph_photo0001"><img src="photo:ph_inhtml01">' }
    const framed = photoLayer({ photoId: 'ph_layer001', mediaAspect: 1 }, '4:5')
    expect(slidePhotos(slide(1, [card, framed]))).toEqual(['ph_photo0001', 'ph_inhtml01', 'ph_layer001'])
  })

  it('exports 1080 pixels on the short side at every aspect, in its exact shape', () => {
    expect(ASPECTS.map(exportSize)).toEqual([[1080, 1350], [1080, 1080], [1080, 1920], [1920, 1080]])
    expect(ASPECTS.map(aspectRatio)).toEqual([4 / 5, 1, 9 / 16, 16 / 9])
  })

  it('takes a custom size in px and exports exactly that', () => {
    expect(Aspect.parse('1200x1500')).toBe('1200x1500')
    expect(exportSize('1201x1503')).toEqual([1201, 1503])
    expect(aspectRatio('1200x1500')).toBe(0.8)
    expect(['320x960', '2160x720', '2160x2160'].every((a) => Aspect.safeParse(a).success)).toBe(true)
  })

  it('takes any other ratio, and keeps the size it makes', () => {
    const made = ['3:4', '2:3', '1.91:1', '2:1', '1:3', '8:10', '4:5'].map((ratio) => Aspect.parse(ratio))
    expect(made).toEqual(['1080x1440', '1080x1620', '1920x1005', '1920x960', '640x1920', '4:5', '4:5'])
    expect(Op.parse({ op: 'doc.setAspect', aspect: '3:4' })).toEqual({ op: 'doc.setAspect', aspect: '1080x1440' })
  })

  it.each(['319x400', '2161x2160', '320x961', '0500x0500', '1200X1500', '1200 x 1500', '1200.5x1500', '1200x', '1:4', '0:5', '3:', '', null])('refuses the size %j, and says what to use', (aspect) => {
    const refused = Aspect.safeParse(aspect)
    expect(refused.error?.issues.map((i) => i.message)).toEqual([expect.stringMatching(/4:5, 1:1, 9:16, 16:9, any other ratio as W:H.*or an exact size in px as WIDTHxHEIGHT.*320 to 2160/)])
  })

  it('accepts every slide font and spacing field, keeps patches partial, and undoes spacing edits on legacy text layers after JSON round-trip', () => {
    expect(LayerPatch.parse({ color: '#ffffff' })).toEqual({ color: '#ffffff' })
    expect(Layer.safeParse({ ...text, font: 'Playfair Display', lineHeight: 1.8, letterSpacing: 0.12 }).success).toBe(true)
    expect(Layer.safeParse({ ...text, font: 'Comic Sans' }).success).toBe(false)
    expect(Layer.safeParse({ ...text, lineHeight: 0.5 }).success).toBe(false)
    expect(Layer.safeParse({ ...text, letterSpacing: 0.8 }).success).toBe(false)

    // Legacy text layer omits lineHeight and letterSpacing; undoing after JSON serialization restores the defaults.
    const edited = applied(doc, {
      op: 'layer.update',
      slideId: 'sl_slide0001',
      layerId: 'ly_text0001',
      patch: { font: 'Instrument Serif', lineHeight: 1.8, letterSpacing: 0.08 },
    })
    expect(edited.doc.slides[0].layers[0]).toMatchObject({ font: 'Instrument Serif', lineHeight: 1.8, letterSpacing: 0.08 })
    const serializedInverse = JSON.parse(JSON.stringify(edited.inverse)) as Op
    const reverted = applied(edited.doc, serializedInverse)
    expect(reverted.doc.slides[0].layers[0]).toMatchObject({
      font: 'TikTok Sans',
      lineHeight: DEFAULT_TEXT_LINE_HEIGHT,
      letterSpacing: DEFAULT_TEXT_LETTER_SPACING,
    })
  })

  it('parses legacy shapes, keeps LayerPatch sparse, and undoes first-time style edits after JSON round-trip', () => {
    const legacy = { id: 'ly_rect0001', type: 'shape' as const, shape: 'rect' as const, x: 0.2, y: 0.2, w: 0.3, h: 0.3, rotation: 0, opacity: 1, fill: '#548cff' }
    const legacyDoc = CarouselDoc.parse({ v: 1, title: 'Old', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [legacy] }] })
    expect(legacyDoc.slides[0].layers[0]).toEqual(legacy)
    expect(LayerPatch.parse({ fill: null })).toEqual({ fill: null })

    const styled = applied(legacyDoc, {
      op: 'layer.update',
      slideId: 'sl_slide0001',
      layerId: 'ly_rect0001',
      patch: { fill: null, stroke: '#ffffff', strokeWidth: 0.01, radius: 0.08 },
    })
    expect(styled.doc.slides[0].layers[0]).toMatchObject({ fill: null, stroke: '#ffffff', strokeWidth: 0.01, radius: 0.08 })
    const serializedInverse = JSON.parse(JSON.stringify(styled.inverse)) as Op
    const undone = applied(styled.doc, serializedInverse)
    expect(undone.doc.slides[0].layers[0]).toMatchObject({ fill: '#548cff', stroke: null, strokeWidth: 0, radius: 0.03 })
  })

  it('rejects shape styling on text layers and out-of-range values, and builds valid defaults for all four shapes', () => {
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { radius: 0.05 } })).toEqual({ error: 'invalid_value' })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { stroke: '#ffffff' } })).toEqual({ error: 'invalid_value' })
    expect(LayerPatch.safeParse({ strokeWidth: -0.01 }).success).toBe(false)
    expect(LayerPatch.safeParse({ strokeWidth: 0.2 }).success).toBe(false)
    expect(LayerPatch.safeParse({ radius: 0.8 }).success).toBe(false)

    for (const aspect of ASPECTS) {
      for (const shape of ['rect', 'ellipse', 'line', 'arrow'] as const) {
        const layer = defaultShapeLayer(shape, aspect)
        expect(Layer.parse(layer)).toEqual(layer)
      }
    }
  })

  it('rounds, flips and adjusts a photo layer, rejects out-of-range or non-photo edits, and undoes across JSON', () => {
    const legacy = photoLayer({ photoId: 'ph_frame0001', mediaAspect: 9 / 16 }, '4:5')
    expect(Layer.safeParse(legacy).success).toBe(true)

    const baseDoc = { ...doc, slides: [slide(1, [legacy])] }
    const patched = applied(baseDoc, {
      op: 'layer.update',
      slideId: 'sl_slide0001',
      layerId: legacy.id,
      patch: { cornerRadius: 0.25, flipX: true, flipY: true, brightness: 0.3, contrast: -0.2, saturation: 0.5 },
    })
    expect(patched.doc.slides[0].layers[0]).toMatchObject({
      cornerRadius: 0.25,
      flipX: true,
      flipY: true,
      brightness: 0.3,
      contrast: -0.2,
      saturation: 0.5,
    })

    // Persisted revisions serialize inverse ops through JSON; absent fields on old layers must undo to neutral.
    const serializedInverse = JSON.parse(JSON.stringify(patched.inverse))
    const undone = applied(patched.doc, serializedInverse)
    expect(undone.doc.slides[0].layers[0]).toMatchObject({
      cornerRadius: 0,
      flipX: false,
      flipY: false,
      brightness: 0,
      contrast: 0,
      saturation: 0,
    })

    expect(apply(baseDoc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: legacy.id, patch: { cornerRadius: 0.6 } })).toEqual({ error: 'invalid_value' })
    expect(apply(baseDoc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: legacy.id, patch: { brightness: 1.5 } })).toEqual({ error: 'invalid_value' })
    expect(apply(baseDoc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: legacy.id, patch: { radius: 0.1 } })).toEqual({ error: 'invalid_value' })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { cornerRadius: 0.2 } })).toEqual({ error: 'invalid_value' })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_shape001', patch: { cornerRadius: 0.2 } })).toEqual({ error: 'invalid_value' })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { flipX: true } })).toEqual({ error: 'invalid_value' })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { brightness: 0.2 } })).toEqual({ error: 'invalid_value' })
  })
})

describe('opsConflict', () => {
  it('allows disjoint edits on different slides, different layers, or different fields of one layer', async () => {
    const { opsConflict } = await import('./carousel-doc')
    expect(
      opsConflict(
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'Mine' } }],
        [{ op: 'layer.update', slideId: 'sl_2', layerId: 'ly_2', patch: { text: 'Theirs' } }],
      ),
    ).toBe(false)
    expect(
      opsConflict(
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'Mine' } }],
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_2', patch: { text: 'Theirs' } }],
      ),
    ).toBe(false)
    expect(
      opsConflict(
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { color: '#ff0000' } }],
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'MCP copy' } }],
      ),
    ).toBe(false)
    expect(
      opsConflict(
        [{ op: 'doc.setTitle', title: 'New' }],
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'MCP copy' } }],
      ),
    ).toBe(false)
  })

  it('flags overlapping layer fields, slide replacements, title/aspect races, and sequence ops', async () => {
    const { opsConflict } = await import('./carousel-doc')
    expect(
      opsConflict(
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'Stale' } }],
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'MCP' } }],
      ),
    ).toBe(true)
    expect(
      opsConflict(
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { text: 'Stale' } }],
        [{ op: 'slide.replace', slideId: 'sl_1', slide: { id: 'sl_1', layers: [] } }],
      ),
    ).toBe(true)
    expect(
      opsConflict(
        [{ op: 'doc.setTitle', title: 'Stale title' }],
        [{ op: 'doc.setTitle', title: 'MCP title' }],
      ),
    ).toBe(true)
    expect(
      opsConflict(
        [{ op: 'slide.move', slideId: 'sl_1', toIndex: 1 }],
        [{ op: 'slide.move', slideId: 'sl_2', toIndex: 0 }],
      ),
    ).toBe(true)
    expect(
      opsConflict(
        [{ op: 'layer.update', slideId: 'sl_1', layerId: 'ly_1', patch: { x: 0.2 } }],
        [{ op: 'doc.setAspect', aspect: '9:16' }],
      ),
    ).toBe(true)
  })
})
