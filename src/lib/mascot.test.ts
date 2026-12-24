import { describe, expect, it } from 'vitest'
import { ANIMATIONS, BLINK_EVERY, MOODS, poseAt, poseAttrs } from './mascot'

const commands = (d: string) => d.replace(/[^A-Z]/g, '')

describe('poseAt', () => {
  it('draws every frame of every mood with the same path shape, so any two frames morph', () => {
    const rest = poseAttrs(ANIMATIONS.idle.still)
    for (const mood of MOODS) {
      for (let ms = 0; ms < 4000; ms += 37) {
        const a = poseAttrs(poseAt(mood, ms))
        expect(commands(a.body)).toBe(commands(rest.body))
        expect(commands(a.mouth)).toBe(commands(rest.mouth))
        expect(`${a.body}${a.face}${a.eyes}${a.ry}${a.mouth}${a.brows}${a.brow.join('')}`).not.toMatch(/NaN/)
      }
    }
  })

  it('plays the error shake once, then holds a frown', () => {
    const settled = poseAt('error', 10_000, BLINK_EVERY / 2)
    expect(settled.smile).toBeLessThan(0)
    expect(settled).toEqual(ANIMATIONS.error.still)
  })

  it('shows eyebrows only while curious or convinced, the brand art has none', () => {
    const withBrows = MOODS.filter((mood) => Array.from({ length: 100 }, (_, i) => poseAt(mood, i * 50).brows).some((b) => b > 0))
    expect(withBrows).toEqual(['curious', 'convinced'])
  })

  it('blinks briefly once per blink period', () => {
    const open = Array.from({ length: BLINK_EVERY / 10 }, (_, i) => poseAt('idle', i * 10).open)
    expect(Math.min(...open)).toBeLessThan(0.2)
    expect(open.filter((o) => o < 1).length * 10).toBeLessThan(200)
  })
})
