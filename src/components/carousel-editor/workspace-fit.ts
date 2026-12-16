// Fit-box and visibility math for the freeform carousel board.
// Every frame is SLIDE_W world units wide.
export const SLIDE_W = 400
export const HEADER = 48
// The slide badge hangs 16px (-bottom-4) + 2px ring below the frame.
const BADGE_OVERHANG = 18
// Floating controls (bottom-4 + 46px desktop / 54px phone zoom group) + a small gap above them.
const CONTROLS_DESKTOP = 62
const CONTROLS_TOUCH = 70
const CLEARANCE_GAP = 8
const FIT_PAD_X = 48
const FIT_PAD_Y = 24
export const MIN_ZOOM = 0.15
export const MAX_ZOOM = 4

export type BoardViewState = { zoom: number; cx: number; cy: number }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export const workspaceBottomClearance = (showZoom: boolean, touch: boolean) =>
  (showZoom ? (touch ? CONTROLS_TOUCH : CONTROLS_DESKTOP) : 0) + BADGE_OVERHANG + CLEARANCE_GAP

export function fitBoardBox(
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  bottomClearance: number,
  maxZoom = MAX_ZOOM,
): BoardViewState {
  const zoom = clamp(
    Math.min((size.height - HEADER - bottomClearance - FIT_PAD_Y) / height, (size.width - FIT_PAD_X) / width),
    MIN_ZOOM,
    maxZoom,
  )
  return { zoom, cx: x + width / 2, cy: y + height / 2 + (bottomClearance - HEADER) / 2 / zoom }
}

export function isSlideOnScreen(
  v: BoardViewState,
  origin: { x: number; y: number },
  slideHeight: number,
  size: { width: number; height: number },
  bottomClearance: number,
) {
  const left = (origin.x - v.cx) * v.zoom + size.width / 2
  const top = (origin.y - v.cy) * v.zoom + size.height / 2
  return left >= 0 && left + SLIDE_W * v.zoom <= size.width && top >= HEADER && top + slideHeight * v.zoom <= size.height - bottomClearance
}
