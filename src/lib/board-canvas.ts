// The board's freeform canvas (docs/design/carousel-boards.md, PR 6): where each carousel sits in world units, and the
// view onto them. A view shows world point (cx, cy) at the middle of the screen, scaled by zoom.
import { ASPECT_RATIO, type Aspect } from '#/lib/carousel-doc'

/** Every slide on the board is SLIDE_W world units wide, in a row with SLIDE_GAP between, under a HEADER_H header. */
export const SLIDE_W = 200
export const SLIDE_GAP = 12
export const HEADER_H = 52
/** The room between the rows the canvas places carousels in. */
const ROW_GAP = 64
/** A row fits the tallest shape, so carousels the canvas places never overlap. */
export const ROW_H = HEADER_H + SLIDE_W / ASPECT_RATIO['9:16'] + ROW_GAP
export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 2

export type Box = { x: number; y: number; width: number; height: number }
export type View = { zoom: number; cx: number; cy: number }
type Placeable = { aspect: Aspect; x: number | null; y: number | null; slides: readonly unknown[]; alternates?: Readonly<Record<string, readonly unknown[]>> }

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** How many alternates the carousel's tallest stack holds: they stack under their slide. */
const stackDepth = (c: Pick<Placeable, 'alternates'>) => Math.max(0, ...Object.values(c.alternates ?? {}).map((list) => list.length))

/**
 * Each carousel's box, in order. One the creator moved keeps its spot. The rest go in a column, one row each, oldest on
 * top; a row grows to fit the carousel's tallest stack of alternates. Moving a carousel never moves another. One with
 * no slides yet takes one slide's room.
 */
export function boardLayout(carousels: readonly Placeable[]): Box[] {
  let row = 0
  return carousels.map((c) => {
    const n = Math.max(1, c.slides.length)
    const depth = stackDepth(c)
    const height = HEADER_H + (depth + 1) * (SLIDE_W / ASPECT_RATIO[c.aspect]) + depth * SLIDE_GAP
    const box = { x: c.x ?? 0, y: c.y ?? row, width: n * SLIDE_W + (n - 1) * SLIDE_GAP, height }
    row += Math.max(ROW_H, height + ROW_GAP)
    return box
  })
}

/** The view that shows every box, with `pad` screen pixels around them, never zoomed in past 100%. */
export function fitView(boxes: readonly Box[], screen: { width: number; height: number }, pad = 32): View {
  if (boxes.length === 0) return { zoom: 1, cx: 0, cy: 0 }
  const left = Math.min(...boxes.map((b) => b.x))
  const top = Math.min(...boxes.map((b) => b.y))
  const right = Math.max(...boxes.map((b) => b.x + b.width))
  const bottom = Math.max(...boxes.map((b) => b.y + b.height))
  const zoom = clamp(Math.min((screen.width - 2 * pad) / (right - left), (screen.height - 2 * pad) / (bottom - top)), MIN_ZOOM, 1)
  return { zoom, cx: (left + right) / 2, cy: (top + bottom) / 2 }
}

/** The view zoomed by `factor` about screen point (px, py), which stays over the same world point. */
export function zoomAt(v: View, factor: number, px: number, py: number, screen: { width: number; height: number }): View {
  const zoom = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM)
  const wx = (px - screen.width / 2) / v.zoom + v.cx
  const wy = (py - screen.height / 2) / v.zoom + v.cy
  return { zoom, cx: wx - (px - screen.width / 2) / zoom, cy: wy - (py - screen.height / 2) / zoom }
}
