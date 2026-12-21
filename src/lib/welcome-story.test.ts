import { describe, expect, it } from 'vitest'
import { defaultTextLayer, type Slide } from './carousel-doc'
import { DEMO_CAROUSEL } from './landing-demo'
import { accentOf, lookSlides, restyle } from './welcome-story'

const htmlOf = (slide: Slide) => slide.layers.map((l) => (l.type === 'html' ? l.html : '')).join('')
const cover = DEMO_CAROUSEL.slides[0]

describe('accentOf', () => {
  it('is the color a slide names most that is not near gray', () => {
    expect(accentOf(cover)).toBe('#2f5bff')
  })

  it('is null for a slide in grays', () => {
    expect(accentOf({ id: 'sl_gray', layers: [{ ...defaultTextLayer(), id: 'ly_gray', color: '#f4f4f5' }] })).toBeNull()
  })
})

describe('restyle', () => {
  it('swaps every font and the accent, and leaves the slide it was given alone', () => {
    const before = htmlOf(cover)
    const html = htmlOf(restyle(cover, { font: 'Anton', accent: '#e11d48' }))
    expect(html).toContain('font-family:Anton')
    expect(html).not.toMatch(/font-family:(?!Anton)/)
    expect(html).toContain('#e11d48')
    expect(html).not.toContain('#2f5bff')
    expect(htmlOf(cover)).toBe(before)
  })

  it('restyles text layers too', () => {
    const slide: Slide = { id: 'sl_text', layers: [{ ...defaultTextLayer(), id: 'ly_text', color: '#2F5BFF' }] }
    expect(restyle(slide, { font: 'Anton', accent: '#e11d48' }).layers[0]).toMatchObject({ font: 'Anton', color: '#e11d48' })
  })

  it('draws a different slide at each step of the look scene', () => {
    const steps = lookSlides(cover).map(htmlOf)
    expect(new Set(steps).size).toBe(3)
    expect(steps[0]).toBe(htmlOf(cover))
  })
})
