import { describe, expect, it } from 'vitest'
import { DEMO_CAROUSEL, DEMO_LOOK } from './landing-demo'
import { LOOK_SLIDES, restyle } from './welcome-story'

const htmlOf = (slide: (typeof LOOK_SLIDES)[number]) => slide.layers.map((l) => (l.type === 'html' ? l.html : '')).join('')

describe('restyle', () => {
  const cover = DEMO_CAROUSEL.slides[0]

  it('swaps the font, accent and paper, and leaves the slide it was given alone', () => {
    const before = htmlOf(cover)
    const html = htmlOf(restyle(cover, { font: 'Anton', accent: '#e11d48', paper: '#fff7ed' }))
    expect(html).toContain('font-family:Anton')
    expect(html).toContain('#e11d48')
    expect(html).toContain('background:#fff7ed')
    expect(html).not.toContain(DEMO_LOOK.font)
    expect(html).not.toContain(DEMO_LOOK.accent)
    expect(htmlOf(cover)).toBe(before)
  })

  it('draws a different slide at each step of the look scene', () => {
    expect(new Set(LOOK_SLIDES.map(htmlOf)).size).toBe(LOOK_SLIDES.length)
    expect(htmlOf(LOOK_SLIDES[0])).toBe(htmlOf(cover))
  })
})
