import { describe, expect, it } from 'vitest'
import { ASPECT_RATIO, ASPECTS, type Aspect } from '#/lib/carousel-doc'
import { SLIDE_W, fitBoardBox, isSlideOnScreen, revealSpot, workspaceBottomClearance } from './workspace-fit'

const BADGE_OVERHANG = 18
const DESKTOP_CONTROLS_TOP_FROM_BOTTOM = 62
const PHONE_CONTROLS_TOP_FROM_BOTTOM = 70

function slideBottom(aspect: Aspect, size: { width: number; height: number }, showZoom: boolean, touch: boolean) {
  const height = SLIDE_W / ASPECT_RATIO[aspect]
  const clearance = workspaceBottomClearance(showZoom, touch)
  const view = fitBoardBox({ x: 0, y: 0, width: SLIDE_W, height }, size, clearance)
  const top = (0 - view.cy) * view.zoom + size.height / 2
  const bottom = top + height * view.zoom
  return { view, clearance, top, bottom, badgeBottom: bottom + BADGE_OVERHANG }
}

describe('workspace fit clearance', () => {
  it.each(ASPECTS)('clears the floating controls on desktop (1280x800 narrow board) for %s', (aspect) => {
    const size = { width: 540, height: 491 }
    const { view, clearance, badgeBottom } = slideBottom(aspect, size, true, false)
    const controlsTop = size.height - DESKTOP_CONTROLS_TOP_FROM_BOTTOM
    expect(badgeBottom).toBeLessThan(controlsTop)
    expect(isSlideOnScreen(view, { x: 0, y: 0 }, SLIDE_W / ASPECT_RATIO[aspect], size, clearance)).toBe(true)
  })

  it.each(ASPECTS)('clears the floating controls on 390px phone for %s', (aspect) => {
    const size = { width: 390, height: 440 }
    const { view, clearance, badgeBottom } = slideBottom(aspect, size, true, true)
    const controlsTop = size.height - PHONE_CONTROLS_TOP_FROM_BOTTOM
    expect(badgeBottom).toBeLessThan(controlsTop)
    expect(isSlideOnScreen(view, { x: 0, y: 0 }, SLIDE_W / ASPECT_RATIO[aspect], size, clearance)).toBe(true)
  })

  it('uses minimal bottom clearance when floating controls are hidden (phone sheet open)', () => {
    const withControls = workspaceBottomClearance(true, true)
    const withoutControls = workspaceBottomClearance(false, true)
    expect(withoutControls).toBeLessThan(withControls)
    const size = { width: 390, height: 320 }
    const { badgeBottom } = slideBottom('4:5', size, false, true)
    expect(badgeBottom).toBeLessThan(size.height)
  })

  it('flags a slide whose badge would sit under the floating controls as off-screen', () => {
    const size = { width: 540, height: 491 }
    const height = SLIDE_W / ASPECT_RATIO['4:5']
    const clearance = workspaceBottomClearance(true, false)
    // Old fit geometry at 74% zoom puts slide bottom at 443px (48px from bottom), under the 62px controls.
    const obscuredView = { zoom: 0.74, cx: SLIDE_W / 2, cy: height / 2 + (24 - 48) / 2 / 0.74 }
    expect(isSlideOnScreen(obscuredView, { x: 0, y: 0 }, height, size, clearance)).toBe(false)
  })
})

describe('revealSpot', () => {
  const size = { width: 800, height: 700 }
  const view = { zoom: 1, cx: 200, cy: 250 }
  const place = (v: typeof view, box: { width: number; height: number }, x: number, y: number) => ({ x: (x - v.cx) * v.zoom + box.width / 2, y: (y - v.cy) * v.zoom + box.height / 2 })

  it('leaves the board alone when the commented slide already shows', () => {
    expect(revealSpot(view, { x: 0, y: 0 }, 500, { x: 0.5, y: 0.5 }, size, null)).toEqual(view)
  })

  it('pans a slide past the edge just into view', () => {
    const next = revealSpot(view, { x: 480, y: 0 }, 500, { x: 0.5, y: 0.5 }, size, null)
    expect(place(next, size, 480 + SLIDE_W, 0).x).toBe(size.width - 16)
    expect(next.cy).toBe(view.cy)
  })

  it('shows the pin when the slide is wider than the board', () => {
    const next = revealSpot({ zoom: 4, cx: 0, cy: 0 }, { x: 0, y: 0 }, 500, { x: 0.9, y: 0.9 }, size, null)
    const pin = place(next, size, 0.9 * SLIDE_W, 0.9 * 500)
    expect(pin.x).toBeLessThan(size.width)
    expect(pin.y).toBeLessThan(size.height)
  })

  it('puts the pin above a phone\'s drawer, with the slide in the middle', () => {
    const phone = { width: 390, height: 700 }
    const next = revealSpot(view, { x: 480, y: 0 }, 500, { x: 0.1, y: 0.95 }, phone, 400)
    expect(place(next, phone, 480 + SLIDE_W / 2, 0).x).toBe(195)
    expect(place(next, phone, 0, 0.95 * 500).y).toBeCloseTo(165)
    // Zoomed in, the slide moves over as far as the pin needs.
    const close = revealSpot({ ...view, zoom: 2 }, { x: 480, y: 0 }, 500, { x: 0.9, y: 0.5 }, phone, 400)
    expect(place(close, phone, 480 + 0.9 * SLIDE_W, 0).x).toBeCloseTo(350)
  })
})
