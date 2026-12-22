import { describe, expect, it } from 'vitest'
import { defaultTextLayer, type Slide } from './carousel-doc'
import { DEMO_CAROUSEL } from './landing-demo'
import { AGENT_SKINS, accentOf, agentJob, lookSlideOf, lookSlides, restyle } from './welcome-story'

const htmlOf = (slide: Slide) => slide.layers.map((l) => (l.type === 'html' ? l.html : '')).join('')
// The slide the look scene restyles: the snapshot's closing slide, in DM Sans with a cornflower accent.
const cover = lookSlideOf(DEMO_CAROUSEL.slides)

describe('accentOf', () => {
  it('is the color a slide names most that is not near gray', () => {
    expect(accentOf(cover)).toBe('#6495ed')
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
    expect(html).not.toMatch(/#6495ed/i)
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

describe('lookSlideOf', () => {
  it('is the last slide with an accent, and the first slide when none has one', () => {
    expect(cover).toBe(DEMO_CAROUSEL.slides.at(-1))
    const gray: Slide = { id: 'sl_gray', layers: [] }
    expect(lookSlideOf([gray, { ...gray, id: 'sl_gray2' }])).toBe(gray)
  })
})

describe('agentJob', () => {
  const { ms, at } = agentJob(5)
  const states = (beat: number) => at(beat).calls.map((c) => c.state[0]).join('')

  it('asks, runs each call for a beat, opens the carousel once it is created, and lands a slide per finished frame', () => {
    expect(at(0)).toMatchObject({ asked: false, opened: false, landed: 0, replied: false })
    expect(states(2)).toBe('rwwwwwww')
    expect(at(4)).toMatchObject({ opened: false, landed: 0 })
    expect(states(5)).toBe('dddrwwww')
    expect(at(5)).toMatchObject({ opened: true, landed: 0 })
    expect(at(7)).toMatchObject({ landed: 2, replied: false })
    expect(states(10)).toBe('dddddddd')
    expect(at(10)).toMatchObject({ landed: 5, replied: true, skin: AGENT_SKINS[0] })
  })

  it('then shows the finished job in each other agent, and holds the last', () => {
    expect(Array.from({ length: 4 }, (_, i) => at(10 + i).skin.id)).toEqual(AGENT_SKINS.map((s) => s.id))
    // A scene holds the beat after its last duration, which reduced motion starts on.
    expect(at(ms.length)).toMatchObject({ skin: AGENT_SKINS.at(-1), landed: 5, replied: true })
  })
})
