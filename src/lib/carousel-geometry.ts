// Geometry for the canvas's transform box and crop mode (docs/design/carousel-editor.md, "Resize, rotate and crop").
// Everything here is in slide pixels and degrees, and pure, so the gestures are tested without a browser.
import { MAX_ZOOM, round, type Crop, type LayerPatch, type PhotoLayer } from './carousel-doc.ts'

export type Vec = { x: number; y: number }

export const rotate = (v: Vec, deg: number): Vec => {
  const r = (deg * Math.PI) / 180
  return { x: v.x * Math.cos(r) - v.y * Math.sin(r), y: v.x * Math.sin(r) + v.y * Math.cos(r) }
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** Where a photo of `mediaAspect` (width over height) sits so it covers a `width` × `height` box, zoomed on the crop's focus point. */
export function coverBox(crop: Pick<Crop, 'zoom' | 'cx' | 'cy'>, mediaAspect: number, width: number, height: number) {
  const baseW = Math.max(width, height * mediaAspect)
  const w = baseW * crop.zoom
  const h = (baseW / mediaAspect) * crop.zoom
  return {
    w,
    h,
    left: Math.min(0, Math.max(width - w, width / 2 - crop.cx * w)),
    top: Math.min(0, Math.max(height - h, height / 2 - crop.cy * h)),
  }
}

/** The box, in a photo's own axes, that it must cover for a `width` × `height` frame when it turns by `deg`. */
export function turnedSpan(deg: number, width: number, height: number) {
  const r = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  return { width: width * c + height * s, height: width * s + height * c }
}

/** A box by its center, size and turn: a layer on the slide, or a photo around its frame's center. */
export type Frame = { cx: number; cy: number; w: number; h: number; rotation: number }

/** Where a photo layer's picture sits, around the frame's center in the frame's axes. */
export function placePhoto(crop: Crop, aspect: number, width: number, height: number): Frame {
  const span = turnedSpan(crop.rotation, width, height)
  const box = coverBox(crop, aspect, span.width, span.height)
  const c = rotate({ x: box.left + box.w / 2 - span.width / 2, y: box.top + box.h / 2 - span.height / 2 }, crop.rotation)
  return { cx: c.x, cy: c.y, w: box.w, h: box.h, rotation: crop.rotation }
}

/** The crop that puts the picture where `photo` says, or the nearest one that still covers the frame. */
export function cropFor(photo: Frame, aspect: number, width: number, height: number): Crop {
  const span = turnedSpan(photo.rotation, width, height)
  const baseW = Math.max(span.width, span.height * aspect)
  const zoom = clamp(photo.w / baseW, 1, MAX_ZOOM)
  const w = baseW * zoom
  const h = (baseW / aspect) * zoom
  const o = rotate({ x: photo.cx, y: photo.cy }, -photo.rotation)
  const box = coverBox({ zoom, cx: 0.5 - o.x / w, cy: 0.5 - o.y / h }, aspect, span.width, span.height)
  return { zoom: round(zoom), cx: round((span.width / 2 - box.left) / w), cy: round((span.height / 2 - box.top) / h), rotation: round(photo.rotation) }
}

/** Whether the picture covers the whole `width` × `height` frame. */
export function covers(photo: Frame, width: number, height: number) {
  const slack = 0.5
  return [-1, 1].every((sx) =>
    [-1, 1].every((sy) => {
      const q = rotate({ x: (sx * width) / 2 - photo.cx, y: (sy * height) / 2 - photo.cy }, -photo.rotation)
      return Math.abs(q.x) <= photo.w / 2 + slack && Math.abs(q.y) <= photo.h / 2 + slack
    }),
  )
}

/**
 * A box dragged by a handle. `hx` and `hy` are -1, 0 or 1 and name the side or corner; `delta` is the pointer's move.
 * A corner keeps the shape unless `keep` is false, and the opposite side or corner stays where it was.
 */
export function resizeFrame(f: Frame, hx: number, hy: number, delta: Vec, min: number, keep = true): Frame {
  const d = rotate(delta, -f.rotation)
  let w = f.w
  let h = f.h
  if (hx && hy && keep) {
    const k = Math.max(min / Math.min(f.w, f.h), 1 + (hx * d.x * f.w + hy * d.y * f.h) / (f.w ** 2 + f.h ** 2))
    w = f.w * k
    h = f.h * k
  } else {
    if (hx) w = Math.max(min, f.w + hx * d.x)
    if (hy) h = Math.max(min, f.h + hy * d.y)
  }
  const shift = rotate({ x: (hx * (w - f.w)) / 2, y: (hy * (h - f.h)) / 2 }, f.rotation)
  return { ...f, cx: f.cx + shift.x, cy: f.cy + shift.y, w, h }
}

/** The angle a turn handle reaches: from `from` degrees, by the pointer's sweep around `center`. Snaps to every 45° within 4°. */
export function turn(center: Vec, start: Vec, now: Vec, from: number) {
  const angle = (p: Vec) => (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI
  const deg = ((((from + angle(now) - angle(start)) % 360) + 540) % 360) - 180
  const snap = Math.round(deg / 45) * 45
  return Math.abs(deg - snap) < 4 ? (snap === -180 ? 180 : snap) : Math.round(deg * 10) / 10
}

/** The furthest of `make(t)` for t from 0 to 1 that passes `ok`, so a drag stops at a limit instead of jumping past it. */
export function furthest<T>(make: (t: number) => T, ok: (value: T) => boolean): T {
  const all = make(1)
  if (ok(all)) return all
  let lo = 0
  let hi = 1
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2
    if (ok(make(mid))) lo = mid
    else hi = mid
  }
  return make(lo)
}

/** A photo that stays put on the slide while its frame moves from `from` to `to`: the same picture, around the new center. */
export function holdPhoto(photo: Frame, from: Frame, to: Frame): Frame {
  const s = rotate({ x: to.cx - from.cx, y: to.cy - from.cy }, -from.rotation)
  return { ...photo, cx: photo.cx - s.x, cy: photo.cy - s.y }
}

/**
 * A crop frame dragged by a side or corner while its photo stays put. Each side stops at the photo's edge, so the
 * frame never shows past it; a corner moves its two sides apart, and a free corner doesn't keep the shape.
 */
export function cropFrame(frame: Frame, photo: Frame, hx: number, hy: number, delta: Vec, min: number) {
  const side = (f: Frame, sx: number, sy: number) =>
    furthest(
      (t) => resizeFrame(f, sx, sy, { x: delta.x * t, y: delta.y * t }, min),
      (next) => covers(holdPhoto(photo, frame, next), next.w, next.h),
    )
  const next = side(hx ? side(frame, hx, 0) : frame, 0, hy)
  return { frame: next, photo: holdPhoto(photo, frame, next) }
}

/** A box's axis-aligned edges and center in slide pixels: left, center, right on x; top, middle, bottom on y. */
export function frameLines(f: Frame): { x: [number, number, number]; y: [number, number, number] } {
  const { width, height } = turnedSpan(f.rotation, f.w, f.h)
  return {
    x: [f.cx - width / 2, f.cx, f.cx + width / 2],
    y: [f.cy - height / 2, f.cy, f.cy + height / 2],
  }
}

/**
 * The shift in pixels that brings the nearest line in `own` onto a line in `targets` within `within` px,
 * along with every distinct target line that lines up after the shift.
 */
export function snapAxis(own: readonly number[], targets: readonly number[], within: number): { shift: number; guides: number[] } {
  let shift = 0
  let best = within
  for (const edge of own) {
    for (const target of targets) {
      const dist = Math.abs(target - edge)
      if (dist < best) {
        best = dist
        shift = target - edge
      }
    }
  }
  if (best === within) return { shift: 0, guides: [] }
  const guides: number[] = []
  for (const target of targets) {
    if (own.some((edge) => Math.abs(edge + shift - target) < 0.5) && !guides.some((g) => Math.abs(g - target) < 0.5)) {
      guides.push(target)
    }
  }
  return { shift, guides }
}

export type PhotoLook = Pick<PhotoLayer, 'flipX' | 'flipY' | 'brightness' | 'contrast' | 'saturation'>

/** Patch that mirrors what a photo layer currently shows across its horizontal or vertical center axis. */
export function flipPatch(layer: Pick<PhotoLayer, 'crop' | 'flipX' | 'flipY'>, axis: 'x' | 'y'): LayerPatch {
  const rotation = layer.crop.rotation ? round(-layer.crop.rotation) : 0
  return axis === 'x'
    ? { flipX: !layer.flipX, crop: { ...layer.crop, cx: round(1 - layer.crop.cx), rotation } }
    : { flipY: !layer.flipY, crop: { ...layer.crop, cy: round(1 - layer.crop.cy), rotation } }
}

/** CSS transform and filter for a photo's flip and tonal adjustments. Neutral values are omitted. */
export function photoLookStyle(look?: PhotoLook): { transform?: string; filter?: string } {
  if (!look) return {}
  const sx = look.flipX ? -1 : 1
  const sy = look.flipY ? -1 : 1
  const transform = sx !== 1 || sy !== 1 ? `scale(${sx}, ${sy})` : undefined
  const filters: string[] = []
  if (look.brightness) filters.push(`brightness(${round(1 + look.brightness)})`)
  if (look.contrast) filters.push(`contrast(${round(1 + look.contrast)})`)
  if (look.saturation) filters.push(`saturate(${round(1 + look.saturation)})`)
  return { transform, filter: filters.length ? filters.join(' ') : undefined }
}

/** Corner radius in rendered pixels, scaled to the box's shorter side so thumbnails and exports match. */
export const photoRadius = (radius: number | undefined, width: number, height: number) =>
  radius ? radius * Math.min(width, height) : undefined

export type AlignKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type DistributeAxis = 'x' | 'y'
export type Rect = { x: number; y: number; w: number; h: number }

const EPSILON = 1e-6

/** Axis-aligned edges and center of several frames together, in the same shape as `frameLines`. */
export function unionLines(frames: readonly Frame[]): { x: [number, number, number]; y: [number, number, number] } | null {
  if (frames.length === 0) return null
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
  for (const f of frames) {
    const lines = frameLines(f)
    if (lines.x[0] < left) left = lines.x[0]
    if (lines.x[2] > right) right = lines.x[2]
    if (lines.y[0] < top) top = lines.y[0]
    if (lines.y[2] > bottom) bottom = lines.y[2]
  }
  return {
    x: [left, (left + right) / 2, right],
    y: [top, (top + bottom) / 2, bottom],
  }
}

/** Axis-aligned bounding box around several frames, in slide pixels. */
export function selectionBounds(frames: readonly Frame[]): Frame | null {
  const lines = unionLines(frames)
  if (!lines) return null
  return {
    cx: lines.x[1],
    cy: lines.y[1],
    w: lines.x[2] - lines.x[0],
    h: lines.y[2] - lines.y[0],
    rotation: 0,
  }
}

/** Whether a frame's axis-aligned bounds intersect a selection rectangle (handles reversed drag rects). */
export function frameIntersectsRect(frame: Frame, rect: Rect): boolean {
  const lines = frameLines(frame)
  const rLeft = Math.min(rect.x, rect.x + rect.w)
  const rRight = Math.max(rect.x, rect.x + rect.w)
  const rTop = Math.min(rect.y, rect.y + rect.h)
  const rBottom = Math.max(rect.y, rect.y + rect.h)
  return lines.x[2] >= rLeft && lines.x[0] <= rRight && lines.y[2] >= rTop && lines.y[0] <= rBottom
}

const cleanShift = (n: number) => (Math.abs(n) < EPSILON ? 0 : n)

/** Pixel shift for each frame that aligns its visual edge or center to the group's union bounds. */
export function alignShifts(frames: readonly Frame[], align: AlignKind): Vec[] {
  const zero = frames.map(() => ({ x: 0, y: 0 }))
  if (frames.length < 2) return zero
  const union = unionLines(frames)
  if (!union) return zero
  const axis: DistributeAxis = align === 'left' || align === 'center' || align === 'right' ? 'x' : 'y'
  const index = align === 'left' || align === 'top' ? 0 : align === 'center' || align === 'middle' ? 1 : 2
  const target = union[axis][index]
  return frames.map((f) => {
    const delta = cleanShift(target - frameLines(f)[axis][index])
    return axis === 'x' ? { x: delta, y: 0 } : { x: 0, y: delta }
  })
}

/** Pixel shift for each frame that creates equal gaps along `axis`, keeping the outer pair fixed. */
export function distributeShifts(frames: readonly Frame[], axis: DistributeAxis): Vec[] {
  const shifts = frames.map(() => ({ x: 0, y: 0 }))
  if (frames.length < 3) return shifts
  const measured = frames.map((f, index) => {
    const [start, center, end] = frameLines(f)[axis]
    return { index, start, center, end, span: end - start }
  })
  const ordered = [...measured].sort((a, b) => a.start - b.start || a.center - b.center || a.index - b.index)
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  const totalSpan = ordered.reduce((sum, item) => sum + item.span, 0)
  const gap = (last.end - first.start - totalSpan) / (ordered.length - 1)
  let cursor = first.start
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]
    if (i > 0 && i < ordered.length - 1) {
      const delta = cleanShift(cursor - item.start)
      shifts[item.index] = axis === 'x' ? { x: delta, y: 0 } : { x: 0, y: delta }
    }
    cursor += item.span + gap
  }
  return shifts
}
