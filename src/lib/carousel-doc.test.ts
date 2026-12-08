import { describe, expect, it } from 'vitest'
import {
  apply,
  applyAll,
  CarouselDoc,
  defaultTextLayer,
  EXPORT_SIZE,
  Layer,
  MAX_DOC_BYTES,
  MAX_LAYERS,
  MAX_SLIDES,
  newId,
  Op,
  photoLayer,
  photoRefs,
  slidePhotos,
  type HtmlLayer,
  type ShapeLayer,
  Slide,
} from './carousel-doc'

const photo = (n: number) => ({ photoId: `ph_photo000${n}`, timeMs: n * 1000, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
const text = defaultTextLayer({ id: 'ly_text0001', text: 'Hook' })
const box: ShapeLayer = { id: 'ly_shape001', type: 'shape', x: 0.1, y: 0.1, w: 0.3, h: 0.2, rotation: 0, opacity: 1, shape: 'rect', fill: '#548cff' }
const slide = (n: number, layers: Slide['layers'] = []): Slide => ({ id: `sl_slide000${n}`, photo: photo(n), layers })

const doc: CarouselDoc = CarouselDoc.parse({
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [slide(1, [text, box]), slide(2), slide(3), { id: 'sl_noPhoto01', photo: null, layers: [] }],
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
    ['slide.setPhoto', { op: 'slide.setPhoto', slideId: 'sl_slide0002', photoId: 'ph_photo0009', timeMs: 9000 }, (d) => d.slides[1].photo, { ...photo(2), photoId: 'ph_photo0009', timeMs: 9000 }],
    ['slide.setCrop', { op: 'slide.setCrop', slideId: 'sl_slide0002', crop: { zoom: 2, cx: 0.2, cy: 0.8 } }, (d) => d.slides[1].photo?.crop, { zoom: 2, cx: 0.2, cy: 0.8 }],
    ['slide.setPhoto on a slide with none, at the default crop', { op: 'slide.setPhoto', slideId: 'sl_noPhoto01', photoId: 'ph_photo0009', timeMs: null }, (d) => d.slides[3].photo, { photoId: 'ph_photo0009', timeMs: null, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }],
    ['slide.setPhoto to null takes the photo off', { op: 'slide.setPhoto', slideId: 'sl_slide0002', photoId: null, timeMs: null }, (d) => d.slides[1].photo, null],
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
    ['slide_not_found', doc, { op: 'slide.setCrop', slideId: 'sl_missing01', crop: { zoom: 1, cx: 0.5, cy: 0.5 } }, 'slide_not_found'],
    ['slide_not_found for slide.add after', doc, { op: 'slide.add', after: 'sl_missing01', slide: slide(4) }, 'slide_not_found'],
    ['layer_not_found', doc, { op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_missing01' }, 'layer_not_found'],
    ['last_slide', { ...doc, slides: [slide(1)] }, { op: 'slide.remove', slideId: 'sl_slide0001' }, 'last_slide'],
    ['too_many_slides', { ...doc, slides: Array.from({ length: MAX_SLIDES }, (_, i) => ({ ...slide(1), id: `sl_slide${String(i).padStart(4, '0')}` })) }, { op: 'slide.add', after: null, slide: slide(4) }, 'too_many_slides'],
    ['too_many_layers', { ...doc, slides: [slide(1, Array.from({ length: MAX_LAYERS }, (_, i) => ({ ...box, id: `ly_layer${String(i).padStart(4, '0')}` })))] }, { op: 'layer.add', slideId: 'sl_slide0001', layer: box }, 'too_many_layers'],
    ['id_taken for a slide', doc, { op: 'slide.add', after: null, slide: slide(2) }, 'id_taken'],
    ['id_taken for a layer', doc, { op: 'layer.add', slideId: 'sl_slide0001', layer: box }, 'id_taken'],
    ['id_taken inside a new slide', doc, { op: 'slide.add', after: null, slide: slide(4, [box, box]) }, 'id_taken'],
    ['invalid_value for a replacement with another id', doc, { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(2) }, 'invalid_value'],
    ['id_taken for a replacement layer used on another slide', { ...doc, slides: [slide(1), slide(2, [box])] }, { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(1, [box]) }, 'id_taken'],
    ['id_taken for a layer twice in a replacement', doc, { op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(1, [box, box]) }, 'id_taken'],
    ['slide_not_found for a replacement', doc, { op: 'slide.replace', slideId: 'sl_missing01', slide: { ...slide(1), id: 'sl_missing01' } }, 'slide_not_found'],
    ['invalid_value for a shape field on text', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { h: 0.5 } }, 'invalid_value'],
    ['invalid_value for a crop with no photo', doc, { op: 'slide.setCrop', slideId: 'sl_noPhoto01', crop: { zoom: 2, cx: 0.5, cy: 0.5 } }, 'invalid_value'],
    ['invalid_value for taking off a photo that is not there', doc, { op: 'slide.setPhoto', slideId: 'sl_noPhoto01', photoId: null, timeMs: null }, 'invalid_value'],
    ['invalid_value for a text field on a shape', doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_shape001', patch: { text: 'Hi' } }, 'invalid_value'],
  ])('rejects with %s', (_name, d, op, error) => {
    expect(apply(d, Op.parse(op))).toEqual({ error })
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
    expect(Layer.safeParse({ ...card, role: 'person' }).success).toBe(false)
  })

  it('drops a person placeholder that old code wrote, and keeps the other layers in order', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, name: 'Background', html: '' }
    const person = { ...card, id: 'ly_person01', name: 'Person', role: 'person' }
    const text = { ...defaultTextLayer(), id: 'ly_text0001' }
    expect(Slide.parse({ id: 'sl_slide0001', photo: null, layers: [card, person, text] }).layers.map((l) => l.id)).toEqual(['ly_html0001', 'ly_text0001'])
  })

  it('finds the photos an html layer shows, each once', () => {
    expect(photoRefs('<img src="photo:ph_abc12345"><img src="photo:ph_abc12345" /><p>photo:ph_notasrc1</p><img src="photo:ph_def67890">')).toEqual(['ph_abc12345', 'ph_def67890'])
  })

  it('fills, replaces and zooms a photo layer as one undoable layer.update each, and never gives another layer a photo', () => {
    const framed = photoLayer({ photoId: 'ph_frame0001', timeMs: 12_000, mediaAspect: 9 / 16 }, '4:5')
    const d = applied({ ...doc, slides: [slide(1, [framed])] }, { op: 'layer.update', slideId: 'sl_slide0001', layerId: framed.id, patch: { photoId: 'ph_upload001', timeMs: null, crop: { zoom: 2, cx: 0.4, cy: 0.5 } } })
    expect(d.doc.slides[0].layers[0]).toMatchObject({ x: framed.x, w: framed.w, photoId: 'ph_upload001', timeMs: null, crop: { zoom: 2 } })
    expect(d.inverse).toEqual({ op: 'layer.update', slideId: 'sl_slide0001', layerId: framed.id, patch: { photoId: 'ph_frame0001', timeMs: 12_000, crop: { zoom: 1, cx: 0.5, cy: 0.5 } } })
    expect(apply(doc, { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { photoId: 'ph_upload001' } })).toEqual({ error: 'invalid_value' })
  })

  it('places a new photo layer inside the slide at its shape, centered where it is dropped', () => {
    const tall = photoLayer({ photoId: 'ph_frame0001', timeMs: 0, mediaAspect: 9 / 16 }, '1:1')
    expect(tall.y + tall.h).toBeLessThanOrEqual(1)
    expect(Math.abs(tall.w / tall.h - 9 / 16)).toBeLessThan(0.01)
    const wide = photoLayer({ photoId: 'ph_frame0001', timeMs: null, mediaAspect: 2 }, '4:5', { x: 0.95, y: 0.1 })
    expect(wide).toMatchObject({ x: 0.4, y: 0, w: 0.6, h: 0.3 })
    expect(Layer.parse(wide)).toEqual(wide)
  })

  it('lists every photo a slide shows: its own, its photo layers and its html layers', () => {
    const card: HtmlLayer = { id: 'ly_html0001', type: 'html', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, name: 'Card', html: '<img src="photo:ph_photo0001"><img src="photo:ph_inhtml01">' }
    const framed = photoLayer({ photoId: 'ph_layer001', timeMs: null, mediaAspect: 1 }, '4:5')
    expect(slidePhotos(slide(1, [card, framed]))).toEqual(['ph_photo0001', 'ph_inhtml01', 'ph_layer001'])
  })

  it('exports 1080 pixels wide at every aspect', () => {
    expect(EXPORT_SIZE).toEqual({ '4:5': [1080, 1350], '1:1': [1080, 1080], '9:16': [1080, 1920] })
  })
})
