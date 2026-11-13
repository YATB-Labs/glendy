import { describe, expect, it } from 'vitest'
import { markSrcSet } from './ui'

describe('markSrcSet', () => {
  it('serves the smallest mascot that stays sharp at each density', () => {
    expect(markSrcSet(32)).toBe('/brand/glendy-32.png 1x, /brand/glendy-64.png 2x, /brand/glendy-128.png 3x')
    expect(markSrcSet(56)).toBe('/brand/glendy-64.png 1x, /brand/glendy-128.png 2x, /brand/glendy-180.png 3x')
  })

  it('caps at the largest shipped size', () => {
    expect(markSrcSet(600)).toBe('/brand/glendy-1024.png 1x, /brand/glendy-1024.png 2x, /brand/glendy-1024.png 3x')
  })
})
