import { describe, expect, it } from 'vitest'
import { type Layer } from '#/lib/carousel-doc'
import { pxBox, sourceKey } from './agent-edits'

const photoLayer: Layer = {
  id: 'ly_photo001',
  type: 'photo',
  x: 0.1,
  y: 0.1,
  w: 0.5,
  h: 0.5,
  rotation: 0,
  opacity: 1,
  photoId: 'ph_old00000',
  crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 },
}

describe('agent-edits helpers', () => {
  it('reads a source the same however the model spells a moment', () => {
    expect(['frame:1200', 'frame: 1200ms', ' frame:1199.6 '].map(sourceKey)).toEqual(['frame:1200', 'frame:1200', 'frame:1200'])
    expect(['upload:as_1', 'photo:ph_x', 'frame:-5', 'frame:soon', '4200', ''].map(sourceKey)).toEqual(['upload:as_1', 'photo:ph_x', null, null, null, null])
  })

  it('reads a layer back in px', () => {
    expect(pxBox(photoLayer, '4:5')).toEqual({ left: 108, top: 135, width: 540, height: 540 })
  })
})
