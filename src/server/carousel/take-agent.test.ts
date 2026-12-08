import { describe, expect, it } from 'vitest'
import { defaultTextLayer, type Slide } from '#/lib/carousel-doc'
import { buildTake, layersToPx, planContent } from './take-agent'

const photo = { photoId: 'ph_frame0001', timeMs: 1000, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }
const person = { id: 'ly_person01', type: 'html', x: 0.5, y: 0.5, w: 0.5, h: 0.5, rotation: 0, opacity: 1, name: 'Person', role: 'person', html: '<img src="photo:ph_frame0001">' } as const
const parent: Slide = { id: 'sl_slide0001', photo, layers: [defaultTextLayer({ id: 'ly_text0001', text: 'Hook' }), person] }
const drawn = (html: string, keep: string | null = null) => ({ name: 'Card', role: null, keep, left: 100, top: 135, width: 540, height: 270, html })

describe('buildTake', () => {
  it('keeps a kept layer as it was in its new box, draws the rest without images, and keeps the id and photo', () => {
    const take = buildTake(parent, [drawn('<div style="color:#fff">Big<img src="https://evil.co/x.png"></div>'), drawn('', 'ly_person01')], '4:5', 'tk_abc1230x01w')
    expect(take).toMatchObject({ id: 'sl_slide0001', photo })
    expect(take.layers).toEqual([
      expect.objectContaining({ type: 'html', html: expect.not.stringContaining('img'), x: 0.0926, y: 0.1, w: 0.5, h: 0.25 }),
      { ...person, x: 0.0926, y: 0.1, w: 0.5, h: 0.25 },
    ])
  })

  it('drops a keep that names no layer, and a layer kept twice is kept once', () => {
    const take = buildTake(parent, [drawn('', 'ly_missing1'), drawn('', 'ly_person01'), drawn('', 'ly_person01')], '4:5', 'seed0001')
    expect(take.layers.map((l) => l.id)).toEqual(['ly_person01'])
  })
})

describe('what the model reads', () => {
  it('shows layers in px with their ids, and numbers the parents for the plan', () => {
    expect(layersToPx(parent, '4:5')).toContain('"id":"ly_person01","left":540,"top":675,"width":540,"height":540')
    const [content] = planContent({ turns: [{ text: 'Show me new takes', reply: 'Three takes.' }], slideNumber: 3, slideCount: 6, parents: [{ name: 'Original', slide: parent }], ask: 'make it bigger' })
    expect(content).toMatchObject({ type: 'text', text: expect.stringContaining('slide 3 of 6. The versions to start from:\n1. "Original": Hook') })
  })
})
