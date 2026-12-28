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

/** Room kept between a slide and the edge of the board when an open comment pans it into view. */
const REVEAL_GAP = 16

/**
 * Pans so that an open comment shows, at the same zoom. `drawer` is the height a phone's drawer covers at the bottom:
 * the slide is centered and the pin sits above it. Without one, on desktop, it moves no more than it has to.
 */
export function revealSpot(
  v: BoardViewState,
  origin: { x: number; y: number },
  slideHeight: number,
  spot: { x: number; y: number },
  size: { width: number; height: number },
  drawer: number | null,
): BoardViewState {
  const width = SLIDE_W * v.zoom
  const left = (origin.x - v.cx) * v.zoom + size.width / 2
  const pinX = left + spot.x * width
  const pinY = (origin.y + spot.y * slideHeight - v.cy) * v.zoom + size.height / 2
  const past = (from: number, to: number, min: number, max: number) => (to > max ? to - max : from < min ? from - min : 0)
  if (drawer !== null) {
    const above = Math.max(60, (size.height - drawer) * 0.55)
    // Zoomed in, a pin near the slide's edge would be past the screen's.
    const aside = (spot.x - 0.5) * width
    const off = past(aside, aside, REVEAL_GAP - size.width / 2, size.width / 2 - 40)
    return { ...v, cx: origin.x + SLIDE_W / 2 + off / v.zoom, cy: v.cy + (pinY - above) / v.zoom }
  }
  // Zoomed in past the board's width, the pin is what has to show.
  const fits = width + 2 * REVEAL_GAP <= size.width
  const [start, end] = fits ? [left, left + width] : [pinX - 40, pinX + 40]
  return {
    ...v,
    cx: v.cx + past(start, end, REVEAL_GAP, size.width - REVEAL_GAP) / v.zoom,
    cy: v.cy + past(pinY - 30, pinY, REVEAL_GAP, size.height - CONTROLS_DESKTOP - CLEARANCE_GAP) / v.zoom,
  }
}
