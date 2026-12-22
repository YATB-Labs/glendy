import { describe, expect, it } from 'vitest'
import en from '#/i18n/locales/en'
import { createI18n } from '#/i18n/translate'
import { disclosureLabel, tiktokProblem, tiktokSettings, type TiktokCreator } from './tiktok-publish'

const creator: TiktokCreator = {
  nickname: 'Dana',
  username: 'dana',
  avatarUrl: null,
  privateOnly: false,
  privacyLevels: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
  commentDisabled: false,
  duetDisabled: true,
  stitchDisabled: false,
  maxDurationSec: 60,
}
const base = {
  kind: 'video',
  privacyLevel: 'PUBLIC_TO_EVERYONE',
  allowComment: true,
  allowDuet: false,
  allowStitch: false,
  disclose: false,
  yourBrand: false,
  brandedContent: false,
} as const

describe('tiktokSettings', () => {
  it("keeps a video's cover frame, which TikTok takes as video_cover_timestamp_ms, and takes no image cover", () => {
    expect(tiktokSettings.parse({ ...base, cover: { kind: 'frame', ms: 1200 } })).toHaveProperty('cover', { kind: 'frame', ms: 1200 })
    expect(tiktokSettings.safeParse({ ...base, cover: { kind: 'image', mediaId: 'm1' } }).success).toBe(false)
  })

  it.each(['SELF_ONLY', 'FOLLOWER_OF_CREATOR'])('rejects paid partnerships for %s', (privacyLevel) => {
    expect(tiktokSettings.safeParse({ ...base, privacyLevel, disclose: true, brandedContent: true }).success).toBe(false)
  })

  it('limits a photo title to 90 UTF-16 units', () => {
    expect(tiktokSettings.safeParse({ ...photos, title: '🌅'.repeat(45) }).success).toBe(true)
    expect(tiktokSettings.safeParse({ ...photos, title: '🌅'.repeat(46) }).success).toBe(false)
  })

  it('needs a privacy level: there is no default', () => {
    expect(tiktokSettings.safeParse({ ...base, privacyLevel: undefined }).success).toBe(false)
  })

  it('needs a choice when disclosure is on, and none when it is off', () => {
    expect(tiktokSettings.safeParse({ ...base, disclose: true }).success).toBe(false)
    expect(tiktokSettings.safeParse({ ...base, disclose: true, yourBrand: true }).success).toBe(true)
    expect(tiktokSettings.safeParse({ ...base, brandedContent: true }).success).toBe(false)
  })

})

const photos = { kind: 'image', privacyLevel: 'PUBLIC_TO_EVERYONE', allowComment: false, disclose: false, yourBrand: false, brandedContent: false, autoAddMusic: true } as const
const photo = (width: number, height: number) => ({ kind: 'image' as const, sizeBytes: 1, durationMs: null, width, height })
const video = (durationMs: number) => ({ kind: 'video' as const, sizeBytes: 1, durationMs, width: 1080, height: 1920 })

describe('tiktokSettings for photos', () => {
  it('takes a music choice and no Duet or Stitch, which photo posts lack', () => {
    expect(tiktokSettings.safeParse(photos).success).toBe(true)
    expect(tiktokSettings.safeParse({ ...photos, autoAddMusic: undefined }).success).toBe(false)
    expect(tiktokSettings.safeParse({ ...base, autoAddMusic: true, kind: undefined }).success).toBe(false)
  })
})

describe('tiktokProblem', () => {
  it.each([
    ['a privacy level creator_info did not offer', { privacyLevel: 'MUTUAL_FOLLOW_FRIENDS' as const }, 30_000, 'privacy_not_allowed'],
    ['an interaction the creator turned off', { allowDuet: true }, 30_000, 'interaction_disabled'],
    ['a video over the maximum duration', {}, 60_001, 'video_too_long'],
    ['settings within every limit', {}, 60_000, null],
  ])('reports %s', (_, over, durationMs, problem) => {
    expect(tiktokProblem(creator, { ...base, ...over }, [video(durationMs)])).toBe(problem)
  })

  it.each([
    ['35 slides at 1080 × 1920', Array.from({ length: 35 }, () => photo(1080, 1920)), photos, null],
    ['a video among photos', [photo(1080, 1350), video(1000)], photos, 'unsupported_media'],
    ['two videos', [video(1000), video(1000)], base, 'unsupported_media'],
    ['photo settings for a video', [video(1000)], photos, 'invalid_settings'],
    ['video settings for photos', [photo(1080, 1350)], base, 'invalid_settings'],
    ['a photo over 1080p', [photo(1080, 1350), photo(1440, 1800)], photos, 'photo_too_large'],
    ['a privacy level creator_info did not offer', [photo(1080, 1080)], { ...photos, privacyLevel: 'FOLLOWER_OF_CREATOR' as const }, 'privacy_not_allowed'],
  ])('for a photo post, reports %s', (_, media, settings, problem) => {
    expect(tiktokProblem(creator, settings, media)).toBe(problem)
  })
})

describe('disclosureLabel', () => {
  const { t } = createI18n('en', en)
  const words = (...args: Parameters<typeof disclosureLabel>) => t(disclosureLabel(...args)!)

  it("labels branded content 'Paid partnership', also with Your brand, and Your brand alone 'Promotional content'", () => {
    expect(words({ yourBrand: true, brandedContent: false }, 'video')).toBe("Your video will be labeled as 'Promotional content'")
    expect(words({ yourBrand: false, brandedContent: true }, 'video')).toBe("Your video will be labeled as 'Paid partnership'")
    expect(words({ yourBrand: true, brandedContent: true }, 'image')).toBe("Your photo will be labeled as 'Paid partnership'")
  })
})
