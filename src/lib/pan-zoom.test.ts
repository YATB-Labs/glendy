import { describe, expect, it } from 'vitest'
import { FIT, MAX_ZOOM, clampPan, zoomAt } from './pan-zoom'

const fitted = { width: 400, height: 500 }
const viewport = { width: 1000, height: 500 }

describe('pan-zoom', () => {
  it('centers a picture smaller than the viewport', () => {
    expect(clampPan(FIT, fitted, viewport)).toEqual({ zoom: 1, x: 300, y: 0 })
  })

  it('keeps the point under the pointer in place', () => {
    const from = { zoom: 1, x: 300, y: 0 }
    const to = zoomAt(from, 2.5, 450, 100)
    expect((450 - to.x) / to.zoom).toBe(450 - from.x)
    expect((100 - to.y) / to.zoom).toBe(100 - from.y)
  })

  it('stops a drag at the picture’s edges', () => {
    expect(clampPan({ zoom: 3, x: 80, y: -5000 }, fitted, viewport)).toEqual({ zoom: 3, x: 0, y: -1000 })
  })

  it('stays between fit and the largest zoom', () => {
    expect(zoomAt(FIT, 0.2, 0, 0).zoom).toBe(1)
    expect(zoomAt(FIT, 40, 0, 0).zoom).toBe(MAX_ZOOM)
  })
})
