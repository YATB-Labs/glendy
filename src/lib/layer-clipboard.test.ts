import { describe, expect, it } from 'vitest'
import {
  applyAll,
  BOARD_ID,
  MAX_LAYERS,
  type CarouselDoc,
  type HtmlLayer,
  type Layer,
  type PhotoLayer,
  type ShapeLayer,
  type TextLayer,
} from '#/lib/carousel-doc'
import {
  copyLayerToClipboard,
  cutLayerToClipboard,
  PASTE_OFFSET,
  pasteLayerFromClipboard,
} from '#/lib/layer-clipboard'

const textLayer: TextLayer = {
  id: 'ly_text0001',
  type: 'text',
  x: 0.12,
  y: 0.24,
  w: 0.5,
  rotation: 5,
  opacity: 0.9,
  text: '@glendy',
  font: 'TikTok Sans',
  size: 0.06,
  weight: 700,
  color: '#ffffff',
  align: 'left',
  outline: null,
  background: '#548CFF',
}

const shapeLayer: ShapeLayer = {
  id: 'ly_shape001',
  type: 'shape',
  x: 0.2,
  y: 0.3,
  w: 0.4,
  h: 0.2,
  rotation: 0,
  opacity: 0.8,
  shape: 'rect',
  fill: '#18181b',
}

const photoLayer: PhotoLayer = {
  id: 'ly_photo001',
  type: 'photo',
  x: 0.1,
  y: 0.15,
  w: 0.6,
  h: 0.5,
  rotation: -3,
  opacity: 1,
  photoId: 'ph_1',
  crop: { zoom: 1.4, cx: 0.5, cy: 0.4, rotation: 0 },
}

const htmlLayer: HtmlLayer = {
  id: 'ly_html0001',
  type: 'html',
  x: 0.05,
  y: 0.08,
  w: 0.9,
  h: 0.3,
  rotation: 0,
  opacity: 1,
  name: 'Badge',
  html: '<div style="font-weight:700">Badge</div>',
}

function makeDoc(): CarouselDoc {
  return {
    v: 1,
    title: 'Test carousel',
    aspect: '4:5',
    slides: [
      { id: 'sl_1', layers: [structuredClone(textLayer), structuredClone(photoLayer)] },
      { id: 'sl_2', layers: [structuredClone(shapeLayer)] },
    ],
  }
}

describe('layer-clipboard', () => {
  it.each([
    ['text', textLayer],
    ['shape', shapeLayer],
    ['photo', photoLayer],
    ['html', htmlLayer],
  ] as const)('preserves all %s layer fields and box when pasting onto another slide', (_kind, source) => {
    const clip = copyLayerToClipboard(source, 'sl_1')
    const { layer } = pasteLayerFromClipboard(clip, 'sl_2', { aspect: '4:5' })

    expect(layer.id).not.toBe(source.id)
    expect(layer.id).toMatch(/^ly_[a-zA-Z0-9_-]+$/)
    expect({ ...layer, id: source.id }).toEqual(source)
  })

  it('deep-clones layers so mutating the source or pasted crop does not affect the clipboard', () => {
    const source: PhotoLayer = structuredClone(photoLayer)
    const clip = copyLayerToClipboard(source, 'sl_1')
    source.crop.zoom = 2.5

    const first = pasteLayerFromClipboard(clip, 'sl_2', { aspect: '4:5' })
    expect((first.layer as PhotoLayer).crop).toEqual({ zoom: 1.4, cx: 0.5, cy: 0.4, rotation: 0 })

    ;(first.layer as PhotoLayer).crop.cx = 0.9
    const second = pasteLayerFromClipboard(first.next, 'sl_2', { aspect: '4:5' })
    expect((second.layer as PhotoLayer).crop).toEqual({ zoom: 1.4, cx: 0.5, cy: 0.4, rotation: 0 })
  })

  it('offsets same-slide copy immediately and cascades repeated pastes', () => {
    const clip = copyLayerToClipboard(textLayer, 'sl_1')
    const first = pasteLayerFromClipboard(clip, 'sl_1', { aspect: '4:5' })
    const second = pasteLayerFromClipboard(first.next, 'sl_1', { aspect: '4:5' })

    expect(first.layer.x).toBe(0.15)
    expect(first.layer.y).toBe(0.27)
    expect(second.layer.x).toBe(0.18)
    expect(second.layer.y).toBe(0.3)
    expect(first.layer.id).not.toBe(second.layer.id)
  })

  it('cascades repeated pastes on another slide and resets when switching slides', () => {
    const clip = copyLayerToClipboard(textLayer, 'sl_1')
    const firstOn2 = pasteLayerFromClipboard(clip, 'sl_2', { aspect: '4:5' })
    const secondOn2 = pasteLayerFromClipboard(firstOn2.next, 'sl_2', { aspect: '4:5' })
    const firstOn3 = pasteLayerFromClipboard(secondOn2.next, 'sl_3', { aspect: '4:5' })

    expect({ x: firstOn2.layer.x, y: firstOn2.layer.y }).toEqual({ x: textLayer.x, y: textLayer.y })
    expect({ x: secondOn2.layer.x, y: secondOn2.layer.y }).toEqual({
      x: +(textLayer.x + PASTE_OFFSET).toFixed(4),
      y: +(textLayer.y + PASTE_OFFSET).toFixed(4),
    })
    expect({ x: firstOn3.layer.x, y: firstOn3.layer.y }).toEqual({ x: textLayer.x, y: textLayer.y })
  })

  it('restores original position on first paste after cut on the same slide, then cascades', () => {
    const clip = cutLayerToClipboard(textLayer, 'sl_1')
    const first = pasteLayerFromClipboard(clip, 'sl_1', { aspect: '4:5' })
    const second = pasteLayerFromClipboard(first.next, 'sl_1', { aspect: '4:5' })

    expect({ x: first.layer.x, y: first.layer.y }).toEqual({ x: textLayer.x, y: textLayer.y })
    expect({ x: second.layer.x, y: second.layer.y }).toEqual({ x: 0.15, y: 0.27 })
    expect(first.layer.id).not.toBe(textLayer.id)
  })

  it('centers layers when crossing between a slide and the loose board', () => {
    const fromSlide = copyLayerToClipboard(shapeLayer, 'sl_1')
    const ontoBoard = pasteLayerFromClipboard(fromSlide, BOARD_ID, {
      aspect: '4:5',
      boardCenter: { x: 2.0, y: 1.5 },
    })
    // shape w=0.4, h=0.2, 4:5 aspect ratio = 0.8 => height in y = 0.16 => center at (2.0, 1.5) gives (1.8, 1.42)
    expect({ x: ontoBoard.layer.x, y: ontoBoard.layer.y }).toEqual({ x: 1.8, y: 1.42 })

    const offscreenLoose: ShapeLayer = { ...shapeLayer, x: -3.2, y: 4.5 }
    const fromBoard = copyLayerToClipboard(offscreenLoose, BOARD_ID)
    const ontoSlide = pasteLayerFromClipboard(fromBoard, 'sl_2', { aspect: '4:5' })
    // centered on (0.5, 0.5) => (0.3, 0.42)
    expect({ x: ontoSlide.layer.x, y: ontoSlide.layer.y }).toEqual({ x: 0.3, y: 0.42 })
  })

  it('round-trips cut, paste across slides, and undo through applyAll', () => {
    const initial = makeDoc()
    const clip = cutLayerToClipboard(textLayer, 'sl_1')

    const cutRes = applyAll(initial, [{ op: 'layer.remove', slideId: 'sl_1', layerId: textLayer.id }])
    expect('error' in cutRes).toBe(false)
    if ('error' in cutRes) return

    const { layer: pasted } = pasteLayerFromClipboard(clip, 'sl_2', { aspect: '4:5' })
    const pasteRes = applyAll(cutRes.doc, [{ op: 'layer.add', slideId: 'sl_2', layer: pasted }])
    expect('error' in pasteRes).toBe(false)
    if ('error' in pasteRes) return

    expect(pasteRes.doc.slides[0].layers.map((l) => l.id)).toEqual([photoLayer.id])
    expect(pasteRes.doc.slides[1].layers).toHaveLength(2)
    expect(pasteRes.doc.slides[1].layers[1]).toEqual(pasted)

    // Undo paste, then undo cut: original document and layer order are restored.
    const undonePaste = applyAll(pasteRes.doc, pasteRes.inverse)
    expect('error' in undonePaste).toBe(false)
    if ('error' in undonePaste) return

    const undoneCut = applyAll(undonePaste.doc, cutRes.inverse)
    expect('error' in undoneCut).toBe(false)
    if ('error' in undoneCut) return
    expect(undoneCut.doc).toEqual(initial)

    // Pasting after undoing the cut still succeeds with no id_taken error.
    const pasteAfterUndo = applyAll(undoneCut.doc, [
      { op: 'layer.add', slideId: 'sl_1', layer: pasteLayerFromClipboard(clip, 'sl_1', { aspect: '4:5' }).layer },
    ])
    expect('error' in pasteAfterUndo).toBe(false)
  })

  it('pastes onto a slide even after the source slide was deleted, and respects MAX_LAYERS', () => {
    const initial = makeDoc()
    const clip = copyLayerToClipboard(textLayer, 'sl_1')

    const removed = applyAll(initial, [{ op: 'slide.remove', slideId: 'sl_1' }])
    expect('error' in removed).toBe(false)
    if ('error' in removed) return

    const { layer: pasted } = pasteLayerFromClipboard(clip, 'sl_2', { aspect: '4:5' })
    const pastedRes = applyAll(removed.doc, [{ op: 'layer.add', slideId: 'sl_2', layer: pasted }])
    expect('error' in pastedRes).toBe(false)

    const fullLayers: Layer[] = Array.from({ length: MAX_LAYERS }, (_, i) => ({
      ...shapeLayer,
      id: `ly_full_${i}`,
    }))
    const fullDoc: CarouselDoc = { v: 1, title: 'Full', aspect: '4:5', slides: [{ id: 'sl_full', layers: fullLayers }] }
    const overflow = applyAll(fullDoc, [
      { op: 'layer.add', slideId: 'sl_full', layer: pasteLayerFromClipboard(clip, 'sl_full', { aspect: '4:5' }).layer },
    ])
    expect(overflow).toEqual({ error: 'too_many_layers', index: 0 })
  })
})
