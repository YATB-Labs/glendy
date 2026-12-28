import { describe, expect, it } from 'vitest'
import {
  TIKTOK_SAFE_ZONES,
  clampSlideIndex,
  defaultPreviewPlatform,
  fitSlideSize,
  instagramCropFraction,
  instagramSupportsAspect,
  resolvePreviewAccount,
  resolvePreviewCaption,
} from './safe-zones'

describe('safe-zones', () => {
  it('keeps TikTok safe-zone bands within [0, 1] and non-overlapping between right and bottom', () => {
    for (const band of TIKTOK_SAFE_ZONES) {
      expect(band.top).toBeGreaterThanOrEqual(0)
      expect(band.left).toBeGreaterThanOrEqual(0)
      expect(band.top + band.height).toBeLessThanOrEqual(1)
      expect(band.left + band.width).toBeLessThanOrEqual(1)
    }
    const right = TIKTOK_SAFE_ZONES.find((b) => b.id === 'right')!
    const bottom = TIKTOK_SAFE_ZONES.find((b) => b.id === 'bottom')!
    expect(right.top + right.height).toBeLessThanOrEqual(bottom.top)
  })

  it('chooses TikTok by default for 9:16 or TikTok-only active accounts, otherwise Instagram', () => {
    expect(defaultPreviewPlatform('9:16', [])).toBe('tiktok')
    expect(defaultPreviewPlatform('9:16', ['instagram'])).toBe('tiktok')
    expect(defaultPreviewPlatform('4:5', ['tiktok'])).toBe('tiktok')
    expect(defaultPreviewPlatform('4:5', ['tiktok', 'instagram'])).toBe('instagram')
    expect(defaultPreviewPlatform('4:5', [])).toBe('instagram')
    expect(defaultPreviewPlatform('1:1', [])).toBe('instagram')
    expect(defaultPreviewPlatform('16:9', [])).toBe('instagram')
  })

  it('fits slides cleanly inside a 9:18 phone viewport without overflowing', () => {
    const w = 240
    const h = 480
    expect(fitSlideSize(w, h, '9:16')).toEqual({ width: 240, height: 240 / (9 / 16) })
    expect(fitSlideSize(w, h, '4:5')).toEqual({ width: 240, height: 300 })
    expect(fitSlideSize(w, h, '1:1')).toEqual({ width: 240, height: 240 })
    expect(fitSlideSize(w, h, '16:9')).toEqual({ width: 240, height: 135 })
    // Short viewport constrains by height
    const short = fitSlideSize(300, 320, '9:16')
    expect(short.height).toBeCloseTo(320)
    expect(short.width).toBeCloseTo(180)
    expect(fitSlideSize(0, 480, '4:5')).toEqual({ width: 0, height: 0 })
  })

  it('clamps slide indices safely including NaN and empty lists', () => {
    expect(clampSlideIndex(-2, 5)).toBe(0)
    expect(clampSlideIndex(10, 5)).toBe(4)
    expect(clampSlideIndex(1.6, 5)).toBe(2)
    expect(clampSlideIndex(Number.NaN, 5)).toBe(0)
    expect(clampSlideIndex(2, 0)).toBe(0)
  })

  it('resolves platform caption and account when unambiguous', () => {
    const accounts = [
      { platform: 'tiktok', name: '@tt1', caption: 'TT caption' },
      { platform: 'instagram', name: '@ig1', caption: 'IG caption' },
    ]
    expect(resolvePreviewCaption('tiktok', 'Shared', accounts)).toBe('TT caption')
    expect(resolvePreviewCaption('instagram', 'Shared', accounts)).toBe('IG caption')
    expect(resolvePreviewAccount('tiktok', accounts)).toBe('@tt1')

    // Multiple accounts on same platform with differing captions fall back to shared caption and neutral account
    const twoIg = [
      { platform: 'instagram', name: '@ig1', caption: 'One' },
      { platform: 'instagram', name: '@ig2', caption: 'Two' },
    ]
    expect(resolvePreviewCaption('instagram', 'Shared', twoIg)).toBe('Shared')
    expect(resolvePreviewAccount('instagram', twoIg)).toBeNull()
  })

  it('flags 9:16 as unsupported on Instagram and computes its 4:5 crop bands', () => {
    expect(instagramSupportsAspect('4:5')).toBe(true)
    expect(instagramSupportsAspect('1:1')).toBe(true)
    expect(instagramSupportsAspect('16:9')).toBe(true)
    expect(instagramSupportsAspect('9:16')).toBe(false)
    expect(instagramCropFraction('4:5')).toBe(0)
    expect(instagramCropFraction('16:9')).toBe(0)
    expect(instagramSupportsAspect('2000x1000')).toBe(false)
    expect(instagramCropFraction('2000x1000')).toBe(0)
    expect(instagramCropFraction('9:16')).toBeCloseTo((1 - (9 / 16) / (4 / 5)) / 2)
  })
})
