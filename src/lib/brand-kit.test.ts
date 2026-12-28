import { describe, expect, it } from 'vitest'
import { BrandColor, BrandKitSchema, MAX_BRAND_COLORS, MAX_BRAND_FONTS, mergeSwatches, orderFonts } from './brand-kit'
import { FONTS } from './fonts'

describe('brand kit helpers', () => {
  it('normalizes valid hex colors and rejects invalid ones', () => {
    expect(BrandColor.parse(' #548CFF ')).toBe('#548cff')
    expect(BrandColor.parse('#FFF')).toBe('#ffffff')
    expect(BrandColor.safeParse('#ffff').success).toBe(false)
    expect(BrandColor.safeParse('548cff').success).toBe(false)
    expect(BrandColor.safeParse('#gggggg').success).toBe(false)
  })

  it('enforces max colors and fonts', () => {
    const tooManyColors = Array.from({ length: MAX_BRAND_COLORS + 1 }, (_, i) => `#${i.toString(16).padStart(6, '0')}`)
    expect(BrandKitSchema.safeParse({ colors: tooManyColors, fonts: [] }).success).toBe(false)
    const tooManyFonts = FONTS.slice(0, MAX_BRAND_FONTS + 1)
    expect(BrandKitSchema.safeParse({ colors: [], fonts: tooManyFonts }).success).toBe(false)
  })

  it('puts brand swatches first and removes duplicates from defaults', () => {
    const defaults = ['#ffffff', '#000000', '#548cff']
    expect(mergeSwatches(['#112233', '#548cff', '#112233'], defaults)).toEqual({
      brand: ['#112233', '#548cff'],
      rest: ['#ffffff', '#000000'],
    })
    expect(mergeSwatches([], defaults)).toEqual({ brand: [], rest: defaults })
  })

  it('orders brand fonts first with brand flag and preserves remaining catalog', () => {
    const ordered = orderFonts(['Playfair Display', 'Oswald', 'Playfair Display'])
    expect(ordered.slice(0, 2)).toEqual([
      { font: 'Playfair Display', brand: true },
      { font: 'Oswald', brand: true },
    ])
    expect(ordered).toHaveLength(FONTS.length)
    expect(ordered.slice(2).every((entry) => !entry.brand)).toBe(true)
  })
})
