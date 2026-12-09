import { describe, expect, it } from 'vitest'
import { DEFAULT_CROP } from './carousel-doc'
import { covers, cropFor, cropFrame, furthest, placePhoto, resizeFrame, rotate, turn, type Frame } from './carousel-geometry'

const near = (a: number, b: number, eps = 0.01) => expect(Math.abs(a - b)).toBeLessThan(eps)
const corner = (f: Frame, sx: number, sy: number) => {
  const c = rotate({ x: (sx * f.w) / 2, y: (sy * f.h) / 2 }, f.rotation)
  return { x: f.cx + c.x, y: f.cy + c.y }
}

describe('placePhoto and cropFor', () => {
  it('the default crop centers a picture that covers the frame', () => {
    const photo = placePhoto(DEFAULT_CROP, 16 / 9, 300, 400)
    expect(covers(photo, 300, 400)).toBe(true)
    near(photo.cx, 0)
    near(photo.cy, 0)
    near(photo.h, 400)
  })

  it('a crop survives the trip to a placed picture and back, turned or not', () => {
    for (const crop of [
      { zoom: 1.6, cx: 0.4, cy: 0.6, rotation: 0 },
      { zoom: 2.2, cx: 0.55, cy: 0.45, rotation: 30 },
      { zoom: 1, cx: 0.5, cy: 0.5, rotation: -90 },
    ]) {
      const back = cropFor(placePhoto(crop, 1.5, 320, 240), 1.5, 320, 240)
      near(back.zoom, crop.zoom)
      near(back.cx, crop.cx)
      near(back.cy, crop.cy)
      expect(back.rotation).toBe(crop.rotation)
    }
  })

  it('a picture too small or off to one side grows and slides back until it covers the frame', () => {
    const crop = cropFor({ cx: 500, cy: 0, w: 50, h: 50, rotation: 0 }, 1, 200, 100)
    expect(crop.zoom).toBe(1)
    expect(covers(placePhoto(crop, 1, 200, 100), 200, 100)).toBe(true)
  })

  it('a turned picture still covers its frame at zoom 1', () => {
    expect(covers(placePhoto({ ...DEFAULT_CROP, rotation: 37 }, 4 / 3, 300, 500), 300, 500)).toBe(true)
  })
})

describe('resizeFrame', () => {
  it('a corner keeps the shape and the opposite corner, even turned', () => {
    const f = { cx: 100, cy: 100, w: 80, h: 40, rotation: 30 }
    const next = resizeFrame(f, 1, 1, { x: 40, y: 25 }, 8)
    near(next.w / next.h, 2)
    const [a, b] = [corner(f, -1, -1), corner(next, -1, -1)]
    near(a.x, b.x)
    near(a.y, b.y)
  })

  it('a side changes one dimension and keeps the opposite side', () => {
    const f = { cx: 50, cy: 50, w: 100, h: 60, rotation: 90 }
    // Turned 90°, the frame's right side faces down the slide.
    const next = resizeFrame(f, 1, 0, { x: 0, y: 20 }, 8)
    near(next.w, 120)
    near(next.h, 60)
    near(corner(next, -1, 0).y, corner(f, -1, 0).y)
  })

  it('never shrinks past the minimum', () => {
    expect(resizeFrame({ cx: 0, cy: 0, w: 50, h: 50, rotation: 0 }, -1, 0, { x: 100, y: 0 }, 8).w).toBe(8)
  })
})

describe('turn', () => {
  it('follows the pointer around the center and snaps near every 45°', () => {
    expect(turn({ x: 0, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 0.4 }, 0)).toBe(90)
    expect(turn({ x: 0, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 5 }, 0)).toBeCloseTo(63.4, 1)
    expect(turn({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: -10, y: 0.1 }, 0)).toBe(180)
  })
})

describe('furthest', () => {
  it('stops a move at the limit instead of skipping past it', () => {
    near(
      furthest(
        (t) => t * 10,
        (v) => v <= 4,
      ),
      4,
    )
  })
})

describe('cropFrame', () => {
  it('a side drag keeps the photo still on the slide and stops at its edge', () => {
    const frame = { cx: 100, cy: 100, w: 100, h: 100, rotation: 0 }
    const photo = { cx: 0, cy: 0, w: 200, h: 100, rotation: 0 }
    const { frame: next, photo: held } = cropFrame(frame, photo, 1, 0, { x: 300, y: 0 }, 8)
    // Within the half-pixel slack covers() allows.
    near(next.w, 150, 1)
    near(next.cx + held.cx, frame.cx + photo.cx)
    const shrunk = cropFrame(frame, photo, -1, 1, { x: 30, y: -20 }, 8).frame
    near(shrunk.w, 70)
    near(shrunk.h, 80)
  })
})
