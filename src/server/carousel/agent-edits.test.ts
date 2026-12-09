import { describe, expect, it } from 'vitest'
import { applyAll, type CarouselDoc } from '#/lib/carousel-doc'
import { editOps, pxBox, sourceKey, type EditCall } from './agent-edits'

const doc: CarouselDoc = {
  v: 1,
  title: 'T',
  aspect: '4:5',
  slides: [
    {
      id: 'sl_aaaaaaaa',
      layers: [
        { id: 'ly_bgbgbgbg', type: 'shape', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, shape: 'rect', fill: '#000000' },
        { id: 'ly_photo001', type: 'photo', x: 0.1, y: 0.1, w: 0.5, h: 0.5, rotation: 0, opacity: 1, photoId: 'ph_old00000', crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } },
      ],
    },
  ],
}

const photo = (s: string) => (sourceKey(s) === 'frame:1200' ? { photoId: 'ph_frame000', aspect: 9 / 16 } : undefined)
const run = (call: EditCall) => {
  const ops = editOps(doc, call, photo, 'ly_newlayer')
  if ('error' in ops) return ops
  const applied = applyAll(doc, ops)
  if ('error' in applied) throw new Error(applied.error)
  return applied.doc.slides[0].layers
}

describe('editOps', () => {
  it('adds a video frame as a photo layer in its own shape, centered, when no box is given', () => {
    const layers = run({ tool: 'add_photo', input: { slideId: 'sl_aaaaaaaa', source: 'frame:1200', box: null, crop: null, opacity: 0.5, index: null } })
    expect(Array.isArray(layers) && layers.at(-1)).toMatchObject({ id: 'ly_newlayer', type: 'photo', photoId: 'ph_frame000', opacity: 0.5 })
    const added = Array.isArray(layers) ? layers.at(-1) : undefined
    if (added?.type !== 'photo') throw new Error('no photo')
    expect(added.h / added.w).toBeCloseTo(16 / 9, 2)
    expect(added.x + added.w / 2).toBeCloseTo(0.5, 3)
  })

  it('turns a px box into fractions and keeps it on the canvas', () => {
    const layers = run({ tool: 'add_photo', input: { slideId: 'sl_aaaaaaaa', source: 'frame:1200', box: { left: 900, top: -50, width: 540, height: 270 }, crop: { zoom: 40, cx: 2, cy: 0.3, rotation: 0 }, opacity: null, index: 0 } })
    expect(Array.isArray(layers) && layers[0]).toMatchObject({ x: 0.5, y: 0, w: 0.5, h: 0.25, crop: { zoom: 10, cx: 1, cy: 0.3 } })
  })

  it('changes only the fields an update names, and zooms a photo inside its box', () => {
    const layers = run({ tool: 'update_layer', input: { slideId: 'sl_aaaaaaaa', layerId: 'ly_photo001', box: null, rotation: null, opacity: 0.3, crop: { zoom: 2, cx: 0.4, cy: 0.6, rotation: 15 } } })
    expect(Array.isArray(layers) && layers[1]).toMatchObject({ x: 0.1, w: 0.5, opacity: 0.3, crop: { zoom: 2, cx: 0.4, cy: 0.6, rotation: 15 } })
  })

  it('swaps the photo and resets its crop', () => {
    const layers = run({ tool: 'replace_photo', input: { slideId: 'sl_aaaaaaaa', layerId: 'ly_photo001', source: 'frame:1200' } })
    expect(Array.isArray(layers) && layers[1]).toMatchObject({ photoId: 'ph_frame000', crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } })
  })

  it('says what a call got wrong', () => {
    expect(run({ tool: 'replace_photo', input: { slideId: 'sl_aaaaaaaa', layerId: 'ly_bgbgbgbg', source: 'frame:1200' } })).toEqual({ error: 'not_a_photo' })
    expect(run({ tool: 'add_photo', input: { slideId: 'sl_aaaaaaaa', source: 'frame:soon', box: null, crop: null, opacity: null, index: null } })).toEqual({ error: 'bad_source' })
    expect(run({ tool: 'add_photo', input: { slideId: 'sl_aaaaaaaa', source: 'upload:as_gone', box: null, crop: null, opacity: null, index: null } })).toEqual({ error: 'photo_not_found' })
    expect(run({ tool: 'remove_layer', input: { slideId: 'sl_bbbbbbbb', layerId: 'ly_photo001' } })).toEqual({ error: 'slide_not_found' })
  })

  it('reads a source the same however the model spells a moment', () => {
    expect(['frame:1200', 'frame: 1200ms', ' frame:1199.6 '].map(sourceKey)).toEqual(['frame:1200', 'frame:1200', 'frame:1200'])
    expect(['upload:as_1', 'photo:ph_x', 'frame:-5', 'frame:soon', '4200', ''].map(sourceKey)).toEqual(['upload:as_1', 'photo:ph_x', null, null, null, null])
  })

  it('reads a layer back in px', () => {
    expect(pxBox(doc.slides[0].layers[1], '4:5')).toEqual({ left: 108, top: 135, width: 540, height: 540 })
  })
})
