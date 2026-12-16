import { describe, expect, it } from 'vitest'
import { ASPECT_RATIO, type Aspect } from '#/lib/carousel-doc'
import { SLIDE_W, fitBoardBox, isSlideOnScreen, workspaceBottomClearance } from './workspace-fit'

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
  it.each(['4:5', '1:1', '9:16'] as const)('clears the floating controls on desktop (1280x800 narrow board) for %s', (aspect) => {
    const size = { width: 540, height: 491 }
    const { view, clearance, badgeBottom } = slideBottom(aspect, size, true, false)
    const controlsTop = size.height - DESKTOP_CONTROLS_TOP_FROM_BOTTOM
    expect(badgeBottom).toBeLessThan(controlsTop)
    expect(isSlideOnScreen(view, { x: 0, y: 0 }, SLIDE_W / ASPECT_RATIO[aspect], size, clearance)).toBe(true)
  })

  it.each(['4:5', '1:1', '9:16'] as const)('clears the floating controls on 390px phone for %s', (aspect) => {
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
