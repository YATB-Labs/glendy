// Zoom and position of a picture in a viewport, in viewport pixels from its top left corner.

export const MAX_ZOOM = 5

export type Size = { width: number; height: number }
/** `zoom` 1 is the picture at the size it fits; `x` and `y` are its top left corner. */
export type PanZoom = { zoom: number; x: number; y: number }

export const FIT: PanZoom = { zoom: 1, x: 0, y: 0 }

/** Along one axis: centered when the picture is smaller than the viewport, else without a gap at either edge. */
const settle = (at: number, picture: number, viewport: number) => (picture <= viewport ? (viewport - picture) / 2 : Math.min(0, Math.max(viewport - picture, at)))

/** Keeps the picture, `fitted` large at zoom 1, inside the viewport. */
export const clampPan = ({ zoom, x, y }: PanZoom, fitted: Size, viewport: Size): PanZoom => ({
  zoom,
  x: settle(x, fitted.width * zoom, viewport.width),
  y: settle(y, fitted.height * zoom, viewport.height),
})

/** Zooms to `zoom` (kept within 1 and MAX_ZOOM) around the point `px`, `py`, which stays where it is on screen. */
export function zoomAt(from: PanZoom, zoom: number, px: number, py: number): PanZoom {
  const next = Math.min(MAX_ZOOM, Math.max(1, zoom))
  const scale = next / from.zoom
  return { zoom: next, x: px - (px - from.x) * scale, y: py - (py - from.y) * scale }
}
