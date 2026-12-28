import { describe, expect, it } from 'vitest'
import { DEFAULT_SHAPE_RADIUS, DEFAULT_STROKE_WIDTH, type ShapeLayer } from '#/lib/carousel-doc'
import { isLineShape, linePath, resolvedShapeStyle, shapeRadiusPx, shapeStrokePx } from '#/lib/carousel-shape'

const legacyRect: ShapeLayer = {
  id: 'ly_rect0001',
  type: 'shape',
  shape: 'rect',
  x: 0.2,
  y: 0.2,
  w: 0.3,
  h: 0.3,
  rotation: 0,
  opacity: 1,
  fill: '#548cff',
}

describe('carousel-shape', () => {
  it('resolves legacy rect defaults without changing old boxes, and honors explicit zero radius', () => {
    expect(resolvedShapeStyle(legacyRect)).toEqual({ fill: '#548cff', stroke: null, strokeWidth: 0, radius: DEFAULT_SHAPE_RADIUS })
    expect(resolvedShapeStyle({ ...legacyRect, radius: 0 })).toMatchObject({ radius: 0 })
    expect(resolvedShapeStyle({ ...legacyRect, shape: 'ellipse', radius: 0.2 })).toMatchObject({ radius: 0 })
  })

  it('resolves line and arrow defaults with no fill and a visible stroke', () => {
    const line: ShapeLayer = { ...legacyRect, shape: 'line', fill: null }
    expect(isLineShape('line')).toBe(true)
    expect(isLineShape('arrow')).toBe(true)
    expect(isLineShape('rect')).toBe(false)
    expect(resolvedShapeStyle(line)).toEqual({ fill: null, stroke: '#ffffff', strokeWidth: DEFAULT_STROKE_WIDTH, radius: 0 })
  })

  it('clamps rendered radius and stroke width to half the smaller side on small boxes', () => {
    const tiny: ShapeLayer = { ...legacyRect, w: 0.04, h: 0.02, stroke: '#ffffff', strokeWidth: 0.05, radius: 0.5 }
    expect(shapeRadiusPx(tiny, 1000)).toBe(10)
    expect(shapeStrokePx(tiny, 1000)).toBe(10)
  })

  it('builds deterministic SVG paths for lines and arrows', () => {
    expect(linePath('line', 400, 40, 8)).toBe('M 4 20 L 396 20')
    expect(linePath('arrow', 400, 60, 8)).toBe('M 4 30 L 396 30 M 370 4 L 396 30 L 370 56')
  })
})
