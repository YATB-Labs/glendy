import { describe, expect, it } from 'vitest'
import {
  apply,
  applyAll,
  aspectOps,
  CarouselDoc,
  defaultTextLayer,
  EXPORT_SIZE,
  Layer,
  MAX_ALTERNATES,
  MAX_DOC_BYTES,
  MAX_LAYERS,
  MAX_SLIDES,
  newId,
  Op,
  fullBleedImage,
  layerPhotos,
  photoRefs,
  slidePhoto,
  type HtmlLayer,
  type ShapeLayer,
  type Slide,
} from './carousel-doc'

const text = defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })
const box: ShapeLayer = { id: 'ly_shape001', type: 'shape', x: 0.1, y: 0.1, w: 0.3, h: 0.2, rotation: 0, opacity: 1, shape: 'rect', fill: '#548cff' }
// A full-bleed photo on a 4:5 slide.
const background = fullBleedImage('ph_photo0002', '4:5', 'ly_photo0002')
const slide = (n: number, layers: Slide['layers'] = []): Slide => ({ id: `sl_slide000${n}`, layers })

const doc: CarouselDoc = CarouselDoc.parse({
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [slide(1, [text, box]), slide(2, [background, { ...text, id: 'ly_text0002' }]), slide(3), { id: 'sl_noPhoto01', layers: [] }],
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
    ['slide.move', { op: 'slide.move', slideId: 'sl_slide0001', toIndex: 2 }, (d) => d.slides.map((s) => s.id), ['sl_slide0002', 'sl_slide0003', 'sl_slide0001', 'sl_noPhoto01']],
    ['slide.move past the end', { op: 'slide.move', slideId: 'sl_slide0001', toIndex: 9 }, (d) => d.slides.at(-1)?.id, 'sl_slide0001'],
    ['layer.update of a photo', { op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_photo0002', patch: { photoId: 'ph_photo0009' } }, (d) => d.slides[1].layers[0], { ...background, photoId: 'ph_photo0009' }],
    ['layer.update of a crop', { op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_photo0002', patch: { crop: { zoom: 2, cx: 0.2, cy: 0.8 } } }, (d) => slidePhoto(d.slides[1])?.crop, { zoom: 2, cx: 0.2, cy: 0.8 }],
    ['layer.update moves and resizes a photo', { op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_photo0002', patch: { x: 0.5, y: 0.5, w: 0.4, h: 0.4 } }, (d) => d.slides[1].layers[0], { ...background, x: 0.5, y: 0.5, w: 0.4, h: 0.4 }],
    ['layer.add of a photo at the back', { op: 'layer.add', slideId: 'sl_noPhoto01', layer: fullBleedImage('ph_photo0009', '4:5', 'ly_photo0009'), index: 0 }, (d) => slidePhoto(d.slides[3])?.photoId, 'ph_photo0009'],
    ['layer.remove of a photo', { op: 'layer.remove', slideId: 'sl_slide0002', layerId: 'ly_photo0002' }, (d) => slidePhoto(d.slides[1]), null],
    ['layer.add on top', { op: 'layer.add', slideId: 'sl_slide0001', layer: { ...box, id: 'ly_shape002' } }, (d) => d.slides[0].layers.map((l) => l.id), ['ly_text0001', 'ly_shape001', 'ly_shape002']],
    ['layer.add at an index', { op: 'layer.add', slideId: 'sl_slide0001', layer: { ...box, id: 'ly_shape002' }, index: 0 }, (d) => d.slides[0].layers[0].id, 'ly_shape002'],
    ['layer.update', { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'New hook', x: 0.2, background: '#000000' } }, (d) => d.slides[0].layers[0], { ...text, text: 'New hook', x: 0.2, background: '#000000' }],
    ['layer.remove', { op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_text0001' }, (d) => d.slides[0].layers, [box]],
    ['layer.move', { op: 'layer.move', slideId: 'sl_slide0001', layerId: 'ly_text0001', toIndex: 1 }, (d) => d.slides[0].layers, [box, text]],
    ['doc.setAspect', { op: 'doc.setAspect', aspect: '9:16' }, (d) => d.aspect, '9:16'],
    ['doc.setTitle', { op: 'doc.setTitle', title: 'Bay week' }, (d) => d.title, 'Bay week'],
  ]

  it.each(cases)('%s applies, and its inverse restores the exact document', (_name, op, read, expected) => {
    const before = structuredClone(doc)
    const { doc: next, inverse } = applied(doc, op)
    expect(read(next)).toEqual(expected)
    expect(CarouselDoc.parse(next)).toEqual(next)
    expect(applied(next, inverse).doc).toEqual(doc)
    expect(doc).toEqual(before)
  })

  it.each<[string, CarouselDoc, Op, string]>([
    ['slide_not_found', doc, { op: 'layer.update', slideId: 'sl_missing01', layerId: 'ly_photo0002', patch: { crop: { zoom: 1, cx: 0.5, cy: 0.5 } } }, 'slide_not_found'],
    ['slide_not_found for slide.add after', doc, { op: 'slide.add', after: 'sl_missing01', slide: slide(4) }, 'slide_not_found'],
    ['layer_not_found', doc, { op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_missing01' }, 'layer_not_found'],
    ['last_slide', { ...doc, slides: [slide(1)] }, { op: 'slide.remove', slideId: 'sl_slide0001' }, 'last_slide'],
    ['too_many_slides', { ...doc, slides: Array.from({ length: MAX_SLIDES }, (_, i) => ({ ...slide(1), id: `sl_slide${String(i).padStart(4, '0')}` })) }, { op: 'slide.add', after: null, slide: slide(4) }, 'too_many_slides'],
    ['too_many_layers', { ...doc, slides: [slide(1, Array.from({ length: MAX_LAYERS }, (_, i) => ({ ...box, id: `ly_layer${String(i).padStart(4, '0')}` })))] }, { op: 'layer.add', slideId: 'sl_slide0001', layer: box }, 'too_many_layers'],
    ['id_taken for a slide', doc, { op: 'slide.add', after: null, slide: slide(2) }, 'id_taken'],
    ['id_taken for a layer', doc, { op: 'layer.add', slideId: 'sl_slide0001', layer: box }, 'id_taken'],
    ['id_taken inside a new slide', doc, { op: 'slide.add', after: null, slide: slide(4, [box, box]) }, 'id_taken'],
    ['invalid_value for a shape field on text', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { h: 0.5 } }, 'invalid_value'],
    ['invalid_value for a crop on text', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { crop: { zoom: 2, cx: 0.5, cy: 0.5 } } }, 'invalid_value'],
    ['invalid_value for a photo on a shape', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_shape001', patch: { photoId: 'ph_photo0009' } }, 'invalid_value'],
    ['invalid_value for a text field on a shape', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_shape001', patch: { text: 'Hi' } }, 'invalid_value'],
  ])('rejects with %s', (_name, d, op, error) => {
    expect(apply(d, Op.parse(op))).toEqual({ error })
  })
})

describe('alternates', () => {
  const alt = (n: number, layers: Slide['layers'] = []): Slide => ({ id: `sl_altern00${n}`, layers })
  // Slide 1 has two alternates, oldest first; slide 2 has none.
  const varied = CarouselDoc.parse({ ...doc, slides: [slide(1, [text]), slide(2)], alternates: { sl_slide0001: [alt(1), alt(2, [box])] } })
  const ids = (d: CarouselDoc) => ({ slides: d.slides.map((s) => s.id), alternates: Object.fromEntries(Object.entries(d.alternates ?? {}).map(([k, l]) => [k, l.map((s) => s.id)])) })

  it.each<[string, Op, ReturnType<typeof ids>]>([
    ['slide.addAlternate at the end', { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3) }, { slides: ['sl_slide0001', 'sl_slide0002'], alternates: { sl_slide0001: ['sl_altern001', 'sl_altern002', 'sl_altern003'] } }],
    ['slide.addAlternate at an index', { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3), index: 0 }, { slides: ['sl_slide0001', 'sl_slide0002'], alternates: { sl_slide0001: ['sl_altern003', 'sl_altern001', 'sl_altern002'] } }],
    ['slide.addAlternate to a slide with none', { op: 'slide.addAlternate', slideId: 'sl_slide0002', slide: alt(3) }, { slides: ['sl_slide0001', 'sl_slide0002'], alternates: { sl_slide0001: ['sl_altern001', 'sl_altern002'], sl_slide0002: ['sl_altern003'] } }],
    ['slide.addAlternate selected', { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3), select: true }, { slides: ['sl_altern003', 'sl_slide0002'], alternates: { sl_altern003: ['sl_altern001', 'sl_altern002', 'sl_slide0001'] } }],
    ['slide.select swaps places with the selected slide', { op: 'slide.select', slideId: 'sl_altern001' }, { slides: ['sl_altern001', 'sl_slide0002'], alternates: { sl_altern001: ['sl_slide0001', 'sl_altern002'] } }],
    ['slide.select of the selected slide', { op: 'slide.select', slideId: 'sl_slide0001' }, ids(varied)],
    ['slide.remove of an alternate', { op: 'slide.remove', slideId: 'sl_altern001' }, { slides: ['sl_slide0001', 'sl_slide0002'], alternates: { sl_slide0001: ['sl_altern002'] } }],
    ['slide.remove of a selected slide promotes the newest alternate', { op: 'slide.remove', slideId: 'sl_slide0001' }, { slides: ['sl_altern002', 'sl_slide0002'], alternates: { sl_altern002: ['sl_altern001'] } }],
    ['slide.remove of a slide with none removes its slot', { op: 'slide.remove', slideId: 'sl_slide0002' }, { slides: ['sl_slide0001'], alternates: { sl_slide0001: ['sl_altern001', 'sl_altern002'] } }],
    ['slide.move takes the alternates along', { op: 'slide.move', slideId: 'sl_slide0001', toIndex: 1 }, { slides: ['sl_slide0002', 'sl_slide0001'], alternates: { sl_slide0001: ['sl_altern001', 'sl_altern002'] } }],
    ['layer.update of an alternate', { op: 'layer.update', slideId: 'sl_altern002', layerId: 'ly_shape001', patch: { fill: '#000000' } }, ids(varied)],
  ])('%s applies, and its inverse restores the exact document', (_name, op, expected) => {
    const { doc: next, inverse } = applied(varied, op)
    expect(ids(next)).toEqual(expected)
    expect(CarouselDoc.parse(next)).toEqual(next)
    expect(applied(next, inverse).doc).toEqual(varied)
  })

  it('edits an alternate in place', () => {
    const { doc: next } = applied(varied, { op: 'layer.update', slideId: 'sl_altern002', layerId: 'ly_shape001', patch: { fill: '#000000' } })
    expect(next.alternates?.sl_slide0001[1].layers[0]).toMatchObject({ fill: '#000000' })
    expect(next.slides).toEqual(varied.slides)
  })

  it('removes the last slot only once it has no alternates', () => {
    const one = CarouselDoc.parse({ ...doc, slides: [slide(1)], alternates: { sl_slide0001: [alt(1)] } })
    const { doc: next } = applied(one, { op: 'slide.remove', slideId: 'sl_slide0001' })
    expect(ids(next)).toEqual({ slides: ['sl_altern001'], alternates: {} })
    expect(next).not.toHaveProperty('alternates')
    expect(apply(next, { op: 'slide.remove', slideId: 'sl_altern001' })).toEqual({ error: 'last_slide' })
  })

  it.each<[string, CarouselDoc, Op, string]>([
    ['id_taken when a new slide takes an alternate id', varied, { op: 'slide.add', after: null, slide: alt(1) }, 'id_taken'],
    ['id_taken when a new alternate takes a slide id', varied, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: slide(2) }, 'id_taken'],
    ['slide_not_found for an alternate on an alternate', varied, { op: 'slide.addAlternate', slideId: 'sl_altern001', slide: alt(3) }, 'slide_not_found'],
    ['slide_not_found for a move of an alternate', varied, { op: 'slide.move', slideId: 'sl_altern001', toIndex: 0 }, 'slide_not_found'],
    ['invalid_value for a selected alternate that is not last', varied, { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3), index: 0, select: true }, 'invalid_value'],
    [
      'too_many_slides past the alternates cap',
      { ...varied, alternates: { sl_slide0001: Array.from({ length: MAX_ALTERNATES }, (_, i) => ({ id: `sl_full${String(i).padStart(4, '0')}`, layers: [] })) } },
      { op: 'slide.addAlternate', slideId: 'sl_slide0001', slide: alt(3) },
      'too_many_slides',
    ],
  ])('rejects with %s', (_name, d, op, error) => {
    expect(apply(d, Op.parse(op))).toEqual({ error })
  })

  it('refits covering photos on alternates too when the shape changes', () => {
    const shaped = CarouselDoc.parse({ ...varied, alternates: { sl_slide0001: [alt(1, [background])] } })
    expect(aspectOps(shaped, '1:1')).toContainEqual({ op: 'layer.update', slideId: 'sl_altern001', layerId: 'ly_photo0002', patch: { h: 1 } })
  })
})

describe('aspectOps', () => {
  // On 4:5 a square photo at the top covers only part of the slide; on 1:1 it covers all of it.
  const square = { ...fullBleedImage('ph_photo0003', '1:1', 'ly_square01'), h: 1 }
  const tilted = { ...background, id: 'ly_tilted01', rotation: 5 }
  const shaped = { ...doc, slides: [...doc.slides.slice(0, 2), slide(3, [square, tilted])] }

  it('refits the unrotated photos that cover the slide, and undoes to the exact document', () => {
    const ops = aspectOps(shaped, '1:1')
    expect(ops).toEqual([
      { op: 'doc.setAspect', aspect: '1:1' },
      { op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_photo0002', patch: { h: 1 } },
    ])
    const forward = applyAll(shaped, ops)
    if ('error' in forward) throw new Error(forward.error)
    // The square photo now covers the 1:1 slide too, and undo leaves it as it was.
    expect(aspectOps(forward.doc, '4:5')).toHaveLength(3)
    expect(applyAll(forward.doc, forward.inverse)).toMatchObject({ doc: shaped })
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
  it('caps text at 500 characters, a slide at 100 layers and a document at 20 slides', () => {
    expect(Layer.safeParse({ ...text, text: 'x'.repeat(500) }).success).toBe(true)
    expect(Layer.safeParse({ ...text, text: 'x'.repeat(501) }).success).toBe(false)
    expect(Op.safeParse({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { text: 'x'.repeat(501) } }).success).toBe(false)
    const layers = (n: number) => Array.from({ length: n }, (_, i) => ({ ...box, id: `ly_layer${String(i).padStart(4, '0')}` }))
    expect(CarouselDoc.safeParse({ ...doc, slides: [slide(1, layers(100))] }).success).toBe(true)
    expect(CarouselDoc.safeParse({ ...doc, slides: [slide(1, layers(101))] }).success).toBe(false)
    const slides = (n: number) => Array.from({ length: n }, (_, i) => ({ ...slide(1), id: `sl_slide${String(i).padStart(4, '0')}` }))
    expect(CarouselDoc.safeParse({ ...doc, slides: slides(20) }).success).toBe(true)
    expect(CarouselDoc.safeParse({ ...doc, slides: slides(21) }).success).toBe(false)
    expect(CarouselDoc.safeParse({ ...doc, slides: [] }).success).toBe(false)
  })

  it('makes ids and default text layers that the schema accepts', () => {
    expect(newId('sl')).toMatch(/^sl_[A-Za-z0-9]{8,}$/)
    expect(newId('ly')).not.toBe(newId('ly'))
    expect(Layer.parse(defaultTextLayer())).toMatchObject({ font: 'TikTok Sans', color: '#ffffff', outline: '#000000', background: null, align: 'center', weight: 800 })
  })

  it('takes an html layer with a name and a box, renames and resizes it, and never rewrites its markup', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, name: 'Background', html: '<div style="background:#000"></div>' }
    const d = applied({ ...doc, slides: [slide(1, [card])] }, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_html0001', patch: { name: 'Night sky', h: 0.5, opacity: 0.4 } })
    expect(d.doc.slides[0].layers[0]).toMatchObject({ name: 'Night sky', h: 0.5, opacity: 0.4, html: card.html })
    expect(d.inverse).toEqual({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_html0001', patch: { name: 'Background', h: 1.25, opacity: 1 } })
    expect(Op.safeParse({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_html0001', patch: { html: '<b>x</b>' } }).success).toBe(false)
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { name: 'Hook' } })).toEqual({ error: 'invalid_value' })
    expect(Layer.safeParse({ ...card, html: 'x'.repeat(16_001) }).success).toBe(false)
    expect(Layer.safeParse({ ...card, role: 'person' }).success).toBe(true)
    expect(Layer.safeParse({ ...card, role: 'logo' }).success).toBe(false)
  })

  it('finds the photos an html layer shows, each once', () => {
    expect(photoRefs('<img src="photo:ph_abc12345"><img src="photo:ph_abc12345" /><p>photo:ph_notasrc1</p><img src="photo:ph_def67890">')).toEqual(['ph_abc12345', 'ph_def67890'])
  })

  it('finds the photos layers show, as image layers and in markup, and the backmost image layer as the slide photo', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, name: 'Card', html: '<img src="photo:ph_photo0002"><img src="photo:ph_photo0003">' }
    const front = fullBleedImage('ph_photo0004', '1:1', 'ly_photo0004')
    expect(layerPhotos([text, background, card, front])).toEqual(['ph_photo0002', 'ph_photo0003', 'ph_photo0004'])
    expect(slidePhoto(slide(1, [text, background, front]))?.id).toBe('ly_photo0002')
    expect(slidePhoto(slide(1, [text]))).toBeNull()
    expect(fullBleedImage('ph_photo0004', '9:16')).toMatchObject({ x: 0, y: 0, w: 1, h: 1.7778, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
  })

  it('exports 1080 pixels wide at every aspect', () => {
    expect(EXPORT_SIZE).toEqual({ '4:5': [1080, 1350], '1:1': [1080, 1080], '9:16': [1080, 1920] })
  })
})
