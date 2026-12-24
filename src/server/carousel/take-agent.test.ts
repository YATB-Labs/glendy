import { describe, expect, it } from 'vitest'
import { defaultShapeLayer, defaultTextLayer, photoLayer, type Slide } from '#/lib/carousel-doc'
import { buildTake, layersToPx, planContent } from './take-agent'

const cutout = { id: 'ly_photo001', type: 'html', x: 0.5, y: 0.5, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Photo', html: '<img src="photo:ph_frame0001">' } as const
const parent: Slide = { id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Hook' }), cutout] }
const drawn = (html: string, keep: string | null = null) => ({ name: 'Card', keep, left: 100, top: 135, width: 540, height: 270, html, photo: null, crop: null, opacity: null })

describe('buildTake', () => {
  it('keeps a kept layer as it was in its new box, draws the rest without images, and keeps the id', () => {
    const take = buildTake(parent, [drawn('<div style="color:#fff">Big<img src="https://evil.co/x.png"></div>'), drawn('', 'ly_photo001')], '4:5', 'tk_abc1230x01w')
    expect(take).toMatchObject({ id: 'sl_slide0001' })
    expect(take.layers).toEqual([
      expect.objectContaining({ type: 'html', html: expect.not.stringContaining('img'), x: 0.0926, y: 0.1, w: 0.5, h: 0.25 }),
      { ...cutout, x: 0.0926, y: 0.1, w: 0.5, h: 0.25 },
    ])
  })

  it('keeps a full-bleed layer full-bleed at 16:9, whose canvas is 607.5 px tall', () => {
    const base: Slide = { ...parent, layers: [{ ...cutout, x: 0, y: 0, w: 1, h: 0.5625 }] }
    const [shown] = JSON.parse(layersToPx(base, '16:9')) as { left: number; top: number; width: number; height: number }[]
    const { left, top, width, height } = shown
    expect(buildTake(base, [{ ...drawn('', 'ly_photo001'), left, top, width, height }], '16:9', 'seed0001').layers).toEqual(base.layers)
  })

  it('drops a keep that names no layer, and a layer kept twice is kept once', () => {
    const take = buildTake(parent, [drawn('', 'ly_missing1'), drawn('', 'ly_photo001'), drawn('', 'ly_photo001')], '4:5', 'seed0001')
    expect(take.layers.map((l) => l.id)).toEqual(['ly_photo001'])
  })

  it('keeps every photo layer: one the model moved in its new box, one it left out where it was in the stack', () => {
    const framed = { ...photoLayer({ photoId: 'ph_frame0002', mediaAspect: 1 }, '4:5'), id: 'ly_frame001' }
    const upload = { ...photoLayer({ photoId: 'ph_upload01', mediaAspect: 1 }, '4:5'), id: 'ly_upload01' }
    const base: Slide = { ...parent, layers: [framed, defaultTextLayer({ id: 'ly_text0001', text: 'Hook' }), upload] }
    const take = buildTake(base, [drawn('<div>New</div>'), drawn('', 'ly_upload01')], '4:5', 'seed0001')
    expect(take.layers.map((l) => l.id)).toEqual(['ly_frame001', expect.stringMatching(/^ly_/), 'ly_upload01'])
    expect(take.layers[0]).toEqual(framed)
    expect(take.layers[2]).toEqual({ ...upload, x: 0.0926, y: 0.1, w: 0.5, h: 0.25 })
    expect(layersToPx(base, '4:5')).toContain('{"id":"ly_frame001","left":216,"top":351,"width":648,"height":648,"name":"Photo","photoId":"ph_frame0002"')
  })
})

describe('photos in takes', () => {
  it('draws a photo layer from a frame the lookup found, drops one it did not, and zooms and fades a kept photo', () => {
    const framed = { ...photoLayer({ photoId: 'ph_frame0002', mediaAspect: 1 }, '4:5'), id: 'ly_frame001' }
    const base: Slide = { ...parent, layers: [framed] }
    const photo = (frameMs: number) => ({ ...drawn(''), name: 'Frame', photo: `frame:${frameMs}`, crop: { zoom: 3, cx: 0.2, cy: 0.8, rotation: 0 } })
    const kept = { ...drawn('', 'ly_frame001'), crop: { zoom: 2, cx: 0.5, cy: 0.5, rotation: 10 }, opacity: 0.5 }
    const lookup = (s: string) => (s === 'frame:4000' ? { photoId: 'ph_frame4000', aspect: 1 } : undefined)
    const take = buildTake(base, [photo(4000), photo(9999), kept], '4:5', 'seed0001', lookup)
    expect(take.layers).toEqual([
      expect.objectContaining({ type: 'photo', photoId: 'ph_frame4000', x: 0.0926, y: 0.1, w: 0.5, h: 0.25, crop: { zoom: 3, cx: 0.2, cy: 0.8, rotation: 0 } }),
      { ...framed, x: 0.0926, y: 0.1, w: 0.5, h: 0.25, opacity: 0.5, crop: { zoom: 2, cx: 0.5, cy: 0.5, rotation: 10 } },
    ])
  })
})

describe('what the model reads', () => {
  it('shows layers in px with their ids, and numbers the parents for the plan', () => {
    expect(layersToPx(parent, '4:5')).toContain('"id":"ly_photo001","left":540,"top":675,"width":540,"height":540')
    const [content] = planContent({ turns: [{ text: 'Show me new takes', reply: 'Three takes.' }], slideNumber: 3, slideCount: 6, parents: [{ name: 'Original', slide: parent }], ask: 'make it bigger', photos: { lines: [{ startMs: 0, endMs: 900, text: 'Salt it' }], uploads: [{ uploadId: 'as_1', name: 'Kitchen' }] } })
    expect(content).toMatchObject({ type: 'text', text: expect.stringContaining('slide 3 of 6. The versions to start from:\n1. "Original": Hook') })
    expect(content).toMatchObject({ text: expect.stringContaining(`The video's transcript:\n[{"startMs":0,"endMs":900,"text":"Salt it"}]\n\nThe creator's uploaded photos:\n[{"uploadId":"as_1","name":"Kitchen"}]`) })
  })

  it('serializes styled shapes and arrows in layersToPx', () => {
    const card = { ...defaultShapeLayer('rect', '4:5'), id: 'ly_card0001', fill: null, stroke: '#ffffff', strokeWidth: 0.01, radius: 0.05 }
    const arrow = { ...defaultShapeLayer('arrow', '4:5'), id: 'ly_arrow001', stroke: '#facc15' }
    const out = layersToPx({ id: 'sl_slide0001', layers: [card, arrow] }, '4:5')
    expect(out).toContain('background:transparent;border:10.8px solid #ffffff;border-radius:54px')
    expect(out).toContain('<svg viewBox=')
    expect(out).toContain('stroke=\\"#facc15\\"')
  })
})
