import { describe, expect, it } from 'vitest'
import {
  BOARD_ID,
  DEFAULT_CROP,
  MAX_LAYERS,
  applyAll,
  defaultShapeLayer,
  defaultTextLayer,
  type CarouselDoc,
  type HtmlLayer,
  type Layer,
  type PhotoLayer,
  type Slide,
} from './carousel-doc'
import { repeatLayerOps, repeatTargetSlides } from './carousel-repeat'

function makeSlide(id: string, layers: Layer[] = []): Slide {
  return { id, layers }
}

function makeDoc(slides: Slide[], extra?: { pool?: Slide[]; loose?: Layer[]; slots?: (string | null)[] }): CarouselDoc {
  return {
    v: 1,
    title: 'Test carousel',
    aspect: '4:5',
    slides,
    ...(extra && {
      board: {
        frames: {},
        pool: extra.pool ?? [],
        loose: { id: BOARD_ID, layers: extra.loose ?? [] },
        ...(extra.slots && { slots: extra.slots }),
      },
    }),
  }
}

describe('repeatLayerOps', () => {
  it('copies a text layer to every other Final Carousel slide on top with unique ids, and undoes in one step', () => {
    const handle = defaultTextLayer({ id: 'ly_handle01', text: '@glendy', x: 0.72, y: 0.88, w: 0.22 })
    const existing2 = defaultTextLayer({ id: 'ly_slide201', text: 'Slide 2 body' })
    const existing3 = defaultTextLayer({ id: 'ly_slide301', text: 'Slide 3 body' })
    const doc = makeDoc([
      makeSlide('sl_slide001', [handle]),
      makeSlide('sl_slide002', [existing2]),
      makeSlide('sl_slide003', [existing3]),
    ])

    let seq = 0
    const ops = repeatLayerOps(doc, 'sl_slide001', handle, () => `ly_copy000${++seq}`)
    const applied = applyAll(doc, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return

    // Source slide unchanged; other slides get the copy on top at the exact same coordinates.
    expect(applied.doc.slides[0].layers).toEqual([handle])
    expect(applied.doc.slides[1].layers).toHaveLength(2)
    expect(applied.doc.slides[1].layers[1]).toEqual({ ...handle, id: 'ly_copy0001' })
    expect(applied.doc.slides[2].layers).toHaveLength(2)
    expect(applied.doc.slides[2].layers[1]).toEqual({ ...handle, id: 'ly_copy0002' })

    // Re-running is idempotent: no more targets.
    expect(repeatTargetSlides(applied.doc, 'sl_slide001', handle)).toEqual([])
    expect(repeatLayerOps(applied.doc, 'sl_slide001', handle)).toEqual([])

    // Applying the batch inverse restores the exact original doc in one undo step.
    const undone = applyAll(applied.doc, applied.inverse)
    expect('error' in undone).toBe(false)
    if ('error' in undone) return
    expect(undone.doc).toEqual(doc)
  })

  it('deep-clones photo, shape, and html layers without sharing nested objects', () => {
    const photo: PhotoLayer = {
      type: 'photo',
      id: 'ly_logo0001',
      x: 0.06,
      y: 0.06,
      w: 0.14,
      h: 0.14,
      rotation: 0,
      opacity: 0.9,
      photoId: 'ph_brandlogo',
      crop: { ...DEFAULT_CROP, zoom: 1.5, cx: 0.4, cy: 0.6 },
    }
    const shape = defaultShapeLayer('ellipse', '4:5')
    const html: HtmlLayer = {
      type: 'html',
      id: 'ly_badge001',
      x: 0.8,
      y: 0.05,
      w: 0.15,
      h: 0.08,
      rotation: 0,
      opacity: 1,
      name: 'Badge',
      html: '<div><img src="photo:ph_brandlogo" alt="" /></div>',
    }
    const doc = makeDoc([makeSlide('sl_slide001', [photo, shape, html]), makeSlide('sl_slide002', [])])

    for (const layer of [photo, shape, html]) {
      const ops = repeatLayerOps(doc, 'sl_slide001', layer)
      const applied = applyAll(doc, ops)
      expect('error' in applied).toBe(false)
      if ('error' in applied) return
      const copy = applied.doc.slides[1].layers[0]
      expect(copy.id).not.toBe(layer.id)
      expect({ ...copy, id: layer.id }).toEqual(layer)
      if (layer.type === 'photo' && copy.type === 'photo') {
        expect(copy.crop).not.toBe(layer.crop)
      }
    }
  })

  it('skips empty slots and pool frames, and returns empty for single-slide or loose board layers', () => {
    const handle = defaultTextLayer({ id: 'ly_handle01', text: '@glendy' })
    const single = makeDoc([makeSlide('sl_slide001', [handle])], {
      pool: [makeSlide('sl_pool0001', [])],
      loose: [defaultTextLayer({ id: 'ly_loose001', text: 'Loose' })],
      slots: ['sl_slide001', null],
    })
    expect(repeatLayerOps(single, 'sl_slide001', handle)).toEqual([])
    expect(repeatLayerOps(single, BOARD_ID, single.board!.loose.layers[0])).toEqual([])

    const multi = makeDoc([makeSlide('sl_slide001', [handle]), makeSlide('sl_slide002', [])], {
      pool: [makeSlide('sl_pool0001', [])],
      slots: ['sl_slide001', null, 'sl_slide002'],
    })
    const ops = repeatLayerOps(multi, 'sl_slide001', handle)
    const applied = applyAll(multi, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return
    expect(applied.doc.slides[1].layers).toHaveLength(1)
    expect(applied.doc.board?.pool[0].layers).toHaveLength(0)
  })

  it('copies a layer from an unplaced pool frame onto every Final Carousel slide', () => {
    const handle = defaultTextLayer({ id: 'ly_handle01', text: '@glendy' })
    const doc = makeDoc([makeSlide('sl_slide001', []), makeSlide('sl_slide002', [])], {
      pool: [makeSlide('sl_pool0001', [handle]), makeSlide('sl_pool0002', [])],
    })
    const ops = repeatLayerOps(doc, 'sl_pool0001', handle)
    const applied = applyAll(doc, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return
    expect(applied.doc.slides[0].layers).toHaveLength(1)
    expect(applied.doc.slides[1].layers).toHaveLength(1)
    expect(applied.doc.board?.pool[1].layers).toHaveLength(0)
  })

  it('only adds to newly added slides when earlier slides already have an identical copy', () => {
    const handle = defaultTextLayer({ id: 'ly_handle01', text: '@glendy' })
    const doc = makeDoc([
      makeSlide('sl_slide001', [handle]),
      makeSlide('sl_slide002', [{ ...handle, id: 'ly_handle02' }]),
      makeSlide('sl_slide003', []),
    ])
    const targets = repeatTargetSlides(doc, 'sl_slide001', handle)
    expect(targets.map((s) => s.id)).toEqual(['sl_slide003'])
  })

  it('fails atomically with too_many_layers when any target slide is full', () => {
    const handle = defaultTextLayer({ id: 'ly_handle01', text: '@glendy' })
    const fullLayers = Array.from({ length: MAX_LAYERS }, (_, i) =>
      defaultTextLayer({ id: `ly_fill${String(i).padStart(4, '0')}`, text: `Item ${i}` }),
    )
    const doc = makeDoc([
      makeSlide('sl_slide001', [handle]),
      makeSlide('sl_slide002', []),
      makeSlide('sl_slide003', fullLayers),
    ])
    const ops = repeatLayerOps(doc, 'sl_slide001', handle)
    const applied = applyAll(doc, ops)
    expect(applied).toEqual({ error: 'too_many_layers', index: 1 })
  })
})
