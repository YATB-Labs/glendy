import { describe, expect, it } from 'vitest'
import { defaultTextLayer, photoLayer, type Slide } from '#/lib/carousel-doc'
import { buildTake, layersToPx, planContent } from './take-agent'

const photo = { photoId: 'ph_frame0001', timeMs: 1000, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }
const cutout = { id: 'ly_photo001', type: 'html', x: 0.5, y: 0.5, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Photo', html: '<img src="photo:ph_frame0001">' } as const
const parent: Slide = { id: 'sl_slide0001', photo, layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Hook' }), cutout] }
const drawn = (html: string, keep: string | null = null) => ({ name: 'Card', keep, left: 100, top: 135, width: 540, height: 270, html })

describe('buildTake', () => {
  it('keeps a kept layer as it was in its new box, draws the rest without images, and keeps the id and photo', () => {
    const take = buildTake(parent, [drawn('<div style="color:#fff">Big<img src="https://evil.co/x.png"></div>'), drawn('', 'ly_photo001')], '4:5', 'tk_abc1230x01w')
    expect(take).toMatchObject({ id: 'sl_slide0001', photo })
    expect(take.layers).toEqual([
      expect.objectContaining({ type: 'html', html: expect.not.stringContaining('img'), x: 0.0926, y: 0.1, w: 0.5, h: 0.25 }),
      { ...cutout, x: 0.0926, y: 0.1, w: 0.5, h: 0.25 },
    ])
  })

  it('drops a keep that names no layer, and a layer kept twice is kept once', () => {
    const take = buildTake(parent, [drawn('', 'ly_missing1'), drawn('', 'ly_photo001'), drawn('', 'ly_photo001')], '4:5', 'seed0001')
    expect(take.layers.map((l) => l.id)).toEqual(['ly_photo001'])
  })

  it('keeps every photo layer: one the model moved in its new box, one it left out where it was in the stack', () => {
    const framed = { ...photoLayer({ photoId: 'ph_frame0002', timeMs: 2000, mediaAspect: 1 }, '4:5'), id: 'ly_frame001' }
    const upload = { ...photoLayer({ photoId: 'ph_upload01', timeMs: null, mediaAspect: 1 }, '4:5'), id: 'ly_upload01' }
    const base: Slide = { ...parent, layers: [framed, defaultTextLayer({ id: 'ly_text0001', text: 'Hook' }), upload] }
    const take = buildTake(base, [drawn('<div>New</div>'), drawn('', 'ly_upload01')], '4:5', 'seed0001')
    expect(take.layers.map((l) => l.id)).toEqual(['ly_frame001', expect.stringMatching(/^ly_/), 'ly_upload01'])
    expect(take.layers[0]).toEqual(framed)
    expect(take.layers[2]).toEqual({ ...upload, x: 0.0926, y: 0.1, w: 0.5, h: 0.25 })
    expect(layersToPx(base, '4:5')).toContain('{"id":"ly_frame001","left":216,"top":351,"width":648,"height":648,"name":"Photo"}')
  })
})

describe('what the model reads', () => {
  it('shows layers in px with their ids, and numbers the parents for the plan', () => {
    expect(layersToPx(parent, '4:5')).toContain('"id":"ly_photo001","left":540,"top":675,"width":540,"height":540')
    const [content] = planContent({ turns: [{ text: 'Show me new takes', reply: 'Three takes.' }], slideNumber: 3, slideCount: 6, parents: [{ name: 'Original', slide: parent }], ask: 'make it bigger' })
    expect(content).toMatchObject({ type: 'text', text: expect.stringContaining('slide 3 of 6. The versions to start from:\n1. "Original": Hook') })
  })
})
