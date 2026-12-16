import { describe, expect, it } from 'vitest'
import { DEFAULT_CROP } from './carousel-doc'
import { alignShifts, covers, cropFor, cropFrame, distributeShifts, flipPatch, frameIntersectsRect, frameLines, furthest, photoLookStyle, photoRadius, placePhoto, resizeFrame, rotate, selectionBounds, snapAxis, turn, unionLines, type Frame } from './carousel-geometry'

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

describe('frameLines', () => {
  it('returns edges and center for an unturned box', () => {
    const l = frameLines({ cx: 100, cy: 200, w: 60, h: 40, rotation: 0 })
    expect(l.x).toEqual([70, 100, 130])
    expect(l.y).toEqual([180, 200, 220])
  })

  it('swaps width and height extent at 90 degrees and expands at 45 degrees', () => {
    const quarter = frameLines({ cx: 100, cy: 200, w: 80, h: 40, rotation: 90 })
    near(quarter.x[0], 80)
    near(quarter.x[1], 100)
    near(quarter.x[2], 120)
    near(quarter.y[0], 160)
    near(quarter.y[1], 200)
    near(quarter.y[2], 240)

    const diag = frameLines({ cx: 100, cy: 100, w: 100, h: 100, rotation: 45 })
    const half = (100 * Math.SQRT2) / 2
    near(diag.x[0], 100 - half)
    near(diag.x[2], 100 + half)
    near(diag.y[0], 100 - half)
    near(diag.y[2], 100 + half)
  })
})

describe('snapAxis', () => {
  it('snaps to the nearest target strictly within the threshold', () => {
    const res = snapAxis([50, 100, 150], [54, 152, 200], 6)
    expect(res.shift).toBe(2)
    expect(res.guides).toEqual([152])
  })

  it('does not snap at or beyond the threshold or with no targets', () => {
    expect(snapAxis([50, 100, 150], [56, 200], 6)).toEqual({ shift: 0, guides: [] })
    expect(snapAxis([50, 100, 150], [], 6)).toEqual({ shift: 0, guides: [] })
  })

  it('returns every aligned guide after snapping and deduplicates near-identical targets', () => {
    const res = snapAxis([48, 98, 148], [50, 50.1, 100, 150, 220], 6)
    expect(res.shift).toBe(2)
    expect(res.guides).toEqual([50, 100, 150])
  })

  it('breaks exact distance ties in target order', () => {
    const res = snapAxis([50, 100, 150], [47, 153], 6)
    expect(res.shift).toBe(-3)
    expect(res.guides).toEqual([47])
  })
})

describe('photo look helpers', () => {
  it('flipPatch mirrors the visible crop and rotation, and applying it twice restores the original', () => {
    const start = { flipX: false, flipY: false, crop: { zoom: 2, cx: 0.3, cy: 0.4, rotation: 25 } }
    const flippedX = flipPatch(start, 'x')
    expect(flippedX).toEqual({ flipX: true, crop: { zoom: 2, cx: 0.7, cy: 0.4, rotation: -25 } })
    const backX = flipPatch({ ...start, ...flippedX, crop: flippedX.crop! }, 'x')
    expect(backX).toEqual({ flipX: false, crop: start.crop })

    const flippedY = flipPatch(start, 'y')
    expect(flippedY).toEqual({ flipY: true, crop: { zoom: 2, cx: 0.3, cy: 0.6, rotation: -25 } })
    const backY = flipPatch({ ...start, ...flippedY, crop: flippedY.crop! }, 'y')
    expect(backY).toEqual({ flipY: false, crop: start.crop })

    const zeroRot = flipPatch({ flipX: undefined, flipY: undefined, crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } }, 'x')
    expect(Object.is(zeroRot.crop?.rotation, -0)).toBe(false)
  })

  it('photoLookStyle omits neutral styles and builds CSS transform and filter when set', () => {
    expect(photoLookStyle()).toEqual({})
    expect(photoLookStyle({ flipX: false, flipY: false, brightness: 0, contrast: 0, saturation: 0 })).toEqual({ transform: undefined, filter: undefined })
    expect(photoLookStyle({ flipX: true, flipY: false, brightness: 0.2, contrast: -0.1, saturation: 0.5 })).toEqual({
      transform: 'scale(-1, 1)',
      filter: 'brightness(1.2) contrast(0.9) saturate(1.5)',
    })
    expect(photoLookStyle({ flipX: true, flipY: true })).toEqual({ transform: 'scale(-1, -1)', filter: undefined })
  })

  it('photoRadius scales to the shorter side and omits zero', () => {
    expect(photoRadius(undefined, 400, 200)).toBeUndefined()
    expect(photoRadius(0, 400, 200)).toBeUndefined()
    expect(photoRadius(0.25, 400, 200)).toBe(50)
    expect(photoRadius(0.5, 200, 400)).toBe(100)
  })
})

describe('unionLines and selectionBounds', () => {
  it('returns null for an empty list and accounts for rotated bounds', () => {
    expect(unionLines([])).toBeNull()
    expect(selectionBounds([])).toBeNull()
    const a: Frame = { cx: 100, cy: 100, w: 60, h: 40, rotation: 0 } // x: 70..130, y: 80..120
    const b: Frame = { cx: 200, cy: 150, w: 80, h: 40, rotation: 90 } // x: 180..220, y: 110..190
    const lines = unionLines([a, b])!
    near(lines.x[0], 70)
    near(lines.x[1], 145)
    near(lines.x[2], 220)
    near(lines.y[0], 80)
    near(lines.y[1], 135)
    near(lines.y[2], 190)
    const bounds = selectionBounds([a, b])!
    near(bounds.cx, 145)
    near(bounds.cy, 135)
    near(bounds.w, 150)
    near(bounds.h, 110)
    expect(bounds.rotation).toBe(0)
  })
})

describe('frameIntersectsRect', () => {
  it('detects overlap including reversed marquee rects and rotated frames', () => {
    const f: Frame = { cx: 100, cy: 100, w: 40, h: 20, rotation: 0 } // 80..120, 90..110
    expect(frameIntersectsRect(f, { x: 110, y: 105, w: 50, h: 50 })).toBe(true)
    expect(frameIntersectsRect(f, { x: 150, y: 150, w: -40, h: -45 })).toBe(true)
    expect(frameIntersectsRect(f, { x: 121, y: 90, w: 40, h: 20 })).toBe(false)
    const turned: Frame = { cx: 100, cy: 100, w: 80, h: 20, rotation: 90 } // x: 90..110, y: 60..140
    expect(frameIntersectsRect(turned, { x: 95, y: 135, w: 10, h: 10 })).toBe(true)
    expect(frameIntersectsRect(turned, { x: 115, y: 95, w: 10, h: 10 })).toBe(false)
  })
})

describe('alignShifts', () => {
  const a: Frame = { cx: 50, cy: 50, w: 40, h: 20, rotation: 0 } // x: 30..70, y: 40..60
  const b: Frame = { cx: 140, cy: 120, w: 60, h: 20, rotation: 90 } // x: 130..150, y: 90..150

  it('aligns all six edges using visual rotated bounds', () => {
    const left = alignShifts([a, b], 'left')
    near(left[0].x, 0)
    near(left[1].x, -100)

    const right = alignShifts([a, b], 'right')
    near(right[0].x, 80)
    near(right[1].x, 0)

    const center = alignShifts([a, b], 'center') // union x: 30..150 -> center 90
    near(center[0].x, 40)
    near(center[1].x, -50)

    const top = alignShifts([a, b], 'top')
    near(top[0].y, 0)
    near(top[1].y, -50)

    const bottom = alignShifts([a, b], 'bottom')
    near(bottom[0].y, 90)
    near(bottom[1].y, 0)

    const middle = alignShifts([a, b], 'middle') // union y: 40..150 -> middle 95
    near(middle[0].y, 45)
    near(middle[1].y, -25)
  })

  it('returns zero shifts when fewer than 2 frames or already aligned', () => {
    expect(alignShifts([a], 'left')).toEqual([{ x: 0, y: 0 }])
    const aligned: Frame[] = [
      { cx: 50, cy: 50, w: 40, h: 20, rotation: 0 },
      { cx: 60, cy: 120, w: 60, h: 20, rotation: 0 },
    ]
    expect(alignShifts(aligned, 'left')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])
  })
})

describe('distributeShifts', () => {
  it('returns zero shifts for fewer than 3 frames', () => {
    const a: Frame = { cx: 50, cy: 50, w: 20, h: 20, rotation: 0 }
    const b: Frame = { cx: 150, cy: 50, w: 20, h: 20, rotation: 0 }
    expect(distributeShifts([a, b], 'x')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])
  })

  it('creates equal horizontal gaps for unequal widths while keeping outer frames fixed', () => {
    // x spans: [0..20] (w=20), [30..70] (w=40), [110..120] (w=10)
    // totalSpan = 70, outerSpan = 120, gap = (120 - 70) / 2 = 25 -> middle starts at 45 (shift +15)
    const frames: Frame[] = [
      { cx: 115, cy: 50, w: 10, h: 20, rotation: 0 },
      { cx: 10, cy: 50, w: 20, h: 20, rotation: 0 },
      { cx: 50, cy: 50, w: 40, h: 20, rotation: 0 },
    ]
    const shifts = distributeShifts(frames, 'x')
    expect(shifts[0]).toEqual({ x: 0, y: 0 })
    expect(shifts[1]).toEqual({ x: 0, y: 0 })
    near(shifts[2].x, 15)
    expect(shifts[2].y).toBe(0)
  })

  it('creates equal vertical gaps including overlapping (negative-gap) and rotated frames', () => {
    // y spans: [0..40], [10..50], [20..60] -> outerSpan=60, totalSpan=120, gap=-30
    // middle target start = 0 + 40 + (-30) = 10 -> already evenly spaced
    const evenOverlap: Frame[] = [
      { cx: 50, cy: 20, w: 20, h: 40, rotation: 0 },
      { cx: 50, cy: 30, w: 20, h: 40, rotation: 0 },
      { cx: 50, cy: 40, w: 20, h: 40, rotation: 0 },
    ]
    expect(distributeShifts(evenOverlap, 'y')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])

    // y spans: [0..20], [10..50] (rotated 90° w=40,h=10), [100..120]
    // totalSpan = 80, outerSpan = 120, gap = 20 -> middle starts at 40 (shift +30)
    const vertical: Frame[] = [
      { cx: 50, cy: 10, w: 20, h: 20, rotation: 0 },
      { cx: 50, cy: 30, w: 40, h: 10, rotation: 90 },
      { cx: 50, cy: 110, w: 20, h: 20, rotation: 0 },
    ]
    const shifts = distributeShifts(vertical, 'y')
    expect(shifts[0]).toEqual({ x: 0, y: 0 })
    near(shifts[1].y, 30)
    expect(shifts[1].x).toBe(0)
    expect(shifts[2]).toEqual({ x: 0, y: 0 })
  })
})
