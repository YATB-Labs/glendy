import { describe, expect, it } from 'vitest'
import {
  ASPECTS,
  ASPECT_RATIO,
  DEFAULT_TEXT_LINE_HEIGHT,
  Op,
  Slide,
  applyAll,
  defaultTextLayer,
  finalSlots,
  type CarouselDoc,
  type TextLayer,
} from '#/lib/carousel-doc'
import { SLIDE_LAYOUTS, addLayoutOps, buildLayoutSlide, extractSlidePalette } from '#/lib/slide-layouts'

function makeDoc(overrides: Partial<CarouselDoc> = {}): CarouselDoc {
  return {
    v: 1,
    aspect: '4:5',
    title: 'Test carousel',
    slides: [{ id: 'sl_initial1', layers: [defaultTextLayer({ id: 'ly_initial1' })] }],
    ...overrides,
  }
}

function estimatedBottomY(layer: TextLayer, aspect: (typeof ASPECTS)[number]): number {
  const lines = layer.text.split('\n').length
  const hW = lines * layer.size * (layer.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT)
  return layer.y + hW * ASPECT_RATIO[aspect]
}

describe('slide-layouts', () => {
  it.each(ASPECTS)('materializes every layout as a valid non-overlapping slide at %s', (aspect) => {
    for (const { id } of SLIDE_LAYOUTS) {
      const slide = buildLayoutSlide(id, aspect)
      expect(() => Slide.parse(slide)).not.toThrow()

      if (id === 'blank') {
        expect(slide.layers).toEqual([])
        continue
      }

      expect(slide.layers.length).toBeGreaterThan(0)
      const textLayers = slide.layers as TextLayer[]
      for (const layer of textLayers) {
        expect(layer.type).toBe('text')
        expect(layer.x).toBeGreaterThanOrEqual(0)
        expect(layer.x + layer.w).toBeLessThanOrEqual(1)
        expect(layer.y).toBeGreaterThanOrEqual(aspect === '9:16' ? 0.1 : 0.05)
        expect(estimatedBottomY(layer, aspect)).toBeLessThanOrEqual(aspect === '9:16' ? 0.78 : 0.95)
      }

      // Layers are ordered top-to-bottom without vertical overlap.
      for (let i = 1; i < textLayers.length; i++) {
        expect(textLayers[i].y).toBeGreaterThan(estimatedBottomY(textLayers[i - 1], aspect))
      }
    }
  })

  it('generates fresh unique slide and layer ids on every call', () => {
    const first = buildLayoutSlide('cta', '4:5')
    const second = buildLayoutSlide('cta', '4:5')
    expect(first.id).not.toBe(second.id)
    const ids = new Set([...first.layers.map((l) => l.id), ...second.layers.map((l) => l.id)])
    expect(ids.size).toBe(first.layers.length + second.layers.length)
  })

  it('inherits background, font, and accent from existing slides with readable contrast', () => {
    const lightDoc = makeDoc({
      slides: [
        {
          id: 'sl_light1',
          background: '#fafafa',
          layers: [
            defaultTextLayer({ id: 'ly_light1', font: 'Poppins', background: '#16a34a' }),
          ],
        },
      ],
    })
    const palette = extractSlidePalette(lightDoc)
    expect(palette.background).toBe('#fafafa')
    expect(palette.font).toBe('Poppins')
    expect(palette.accent).toBe('#16a34a')
    expect(palette.text).toBe('#18181b')

    const slide = buildLayoutSlide('cta', '1:1', palette)
    expect(slide.background).toBe('#fafafa')
    expect((slide.layers[0] as TextLayer).font).toBe('Poppins')
    expect((slide.layers[0] as TextLayer).color).toBe('#18181b')
    expect((slide.layers[2] as TextLayer).background).toBe('#16a34a')
  })

  it("keeps the carousel's font after a Quote slide instead of its decorative serif", () => {
    const doc = makeDoc({ slides: [buildLayoutSlide('list', '4:5'), buildLayoutSlide('quote', '4:5')] })
    const { slide } = addLayoutOps(doc, 'final', 'cta')
    expect((slide.layers as TextLayer[]).map((l) => l.font)).toEqual(['TikTok Sans', 'TikTok Sans', 'TikTok Sans'])
  })

  it('adds a layout to the board pool and round-trips through undo', () => {
    const doc = makeDoc({ aspect: '9:16' })
    const { slide, ops } = addLayoutOps(doc, 'board', 'list', 'sl_initial1')
    for (const op of ops) expect(() => Op.parse(op)).not.toThrow()

    const applied = applyAll(doc, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return

    expect(applied.doc.board?.pool.map((s) => s.id)).toContain(slide.id)
    expect(applied.doc.slides).toHaveLength(1)

    const undone = applyAll(applied.doc, applied.inverse)
    expect('error' in undone).toBe(false)
    if ('error' in undone) return
    expect(undone.doc).toEqual(doc)
  })

  it('adds a layout to Final Carousel and round-trips through undo', () => {
    const doc = makeDoc({ aspect: '1:1' })
    const { slide, ops } = addLayoutOps(doc, 'final', 'quote', 'sl_initial1')
    for (const op of ops) expect(() => Op.parse(op)).not.toThrow()

    const applied = applyAll(doc, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return

    expect(applied.doc.slides.map((s) => s.id)).toEqual(['sl_initial1', slide.id])
    expect(finalSlots(applied.doc)).toEqual(['sl_initial1', slide.id])

    const undone = applyAll(applied.doc, applied.inverse)
    expect('error' in undone).toBe(false)
    if ('error' in undone) return
    expect(undone.doc).toEqual(doc)
  })

  it('appends after trailing empty slots in Final Carousel and round-trips through undo', () => {
    const doc = makeDoc({
      board: {
        pool: [],
        frames: { sl_initial1: { x: 0, y: 0 } },
        loose: { id: 'board', layers: [] },
        slots: ['sl_initial1', null],
      },
    })
    const { slide, ops } = addLayoutOps(doc, 'final', 'hook', 'sl_initial1')
    const applied = applyAll(doc, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return

    expect(finalSlots(applied.doc)).toEqual(['sl_initial1', null, slide.id])

    const undone = applyAll(applied.doc, applied.inverse)
    expect('error' in undone).toBe(false)
    if ('error' in undone) return
    expect(undone.doc).toEqual(doc)
  })

  it('works when Final Carousel contains only an empty slot', () => {
    const doc = makeDoc({
      slides: [],
      board: {
        pool: [],
        frames: {},
        loose: { id: 'board', layers: [] },
        slots: [null],
      },
    })
    const { slide, ops } = addLayoutOps(doc, 'final', 'title-body')
    const applied = applyAll(doc, ops)
    expect('error' in applied).toBe(false)
    if ('error' in applied) return

    expect(finalSlots(applied.doc)).toEqual([null, slide.id])
    expect(applied.doc.slides.map((s) => s.id)).toEqual([slide.id])
  })
})
