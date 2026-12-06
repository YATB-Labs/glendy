import { describe, expect, it } from 'vitest'
import { HEADER_H, MAX_ZOOM, ROW_H, SLIDE_GAP, SLIDE_W, boardLayout, fitView, zoomAt } from './board-canvas'

const unplaced = (slides: number) => ({ aspect: '1:1' as const, x: null, y: null, slides: Array.from({ length: slides }) })

describe('boardLayout', () => {
  it('stacks the carousels the creator has not moved in a column, oldest on top, each as wide as its slides', () => {
    expect(boardLayout([unplaced(3), unplaced(0)])).toEqual([
      { x: 0, y: 0, width: 3 * SLIDE_W + 2 * SLIDE_GAP, height: HEADER_H + SLIDE_W },
      { x: 0, y: ROW_H, width: SLIDE_W, height: HEADER_H + SLIDE_W },
    ])
  })

  it('keeps a moved carousel where it was dropped and leaves every other one in its row', () => {
    const before = boardLayout([unplaced(2), unplaced(2), unplaced(2)])
    const after = boardLayout([unplaced(2), { ...unplaced(2), x: 900, y: -40 }, unplaced(2)])
    expect(after[1]).toMatchObject({ x: 900, y: -40 })
    expect([after[0], after[2]]).toEqual([before[0], before[2]])
  })

  it('makes a carousel tall enough for its tallest stack of alternates, and its row with it', () => {
    const [a, b] = boardLayout([{ ...unplaced(2), aspect: '9:16', alternates: { one: [1, 2, 3], two: [1] } }, unplaced(1)])
    expect(a.height).toBe(HEADER_H + 4 * (SLIDE_W * 16) / 9 + 3 * SLIDE_GAP)
    expect(a.y + a.height).toBeLessThan(b.y)
  })

  it('gives each row room for the tallest slide, so placed carousels never overlap', () => {
    const [a, b] = boardLayout([{ ...unplaced(1), aspect: '9:16' }, unplaced(1)])
    expect(a.y + a.height).toBeLessThan(b.y)
  })
})

describe('fitView', () => {
  it('centers every box on the screen and zooms out until they fit', () => {
    const view = fitView([{ x: 0, y: 0, width: 2000, height: 400 }, { x: 0, y: 600, width: 400, height: 400 }], { width: 1064, height: 600 })
    expect(view).toEqual({ zoom: 0.5, cx: 1000, cy: 500 })
  })

  it('never zooms in past 100% on a small board', () => {
    expect(fitView([{ x: 0, y: 0, width: 200, height: 200 }], { width: 1000, height: 800 })).toEqual({ zoom: 1, cx: 100, cy: 100 })
  })
})

describe('zoomAt', () => {
  it('keeps the world point under the pointer in place, within the zoom limits', () => {
    const screen = { width: 800, height: 600 }
    const before = { zoom: 1, cx: 0, cy: 0 }
    const after = zoomAt(before, 2, 600, 100, screen)
    const world = (v: typeof before) => [(600 - 400) / v.zoom + v.cx, (100 - 300) / v.zoom + v.cy]
    expect(world(after)).toEqual(world(before))
    expect(zoomAt(before, 100, 0, 0, screen).zoom).toBe(MAX_ZOOM)
  })
})
