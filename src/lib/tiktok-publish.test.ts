import { describe, expect, it } from 'vitest'
import { disclosureLabel, tiktokProblem, tiktokSettings, type TiktokCreator } from './tiktok-publish'

const creator: TiktokCreator = {
  nickname: 'Dana',
  username: 'dana',
  avatarUrl: null,
  privacyLevels: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
  commentDisabled: false,
  duetDisabled: true,
  stitchDisabled: false,
  maxDurationSec: 60,
}
const base = {
  privacyLevel: 'PUBLIC_TO_EVERYONE',
  allowComment: true,
  allowDuet: false,
  allowStitch: false,
  disclose: false,
  yourBrand: false,
  brandedContent: false,
} as const

describe('tiktokSettings', () => {
  it('needs a privacy level: there is no default', () => {
    expect(tiktokSettings.safeParse({ ...base, privacyLevel: undefined }).success).toBe(false)
  })

  it('needs a choice when disclosure is on, and none when it is off', () => {
    expect(tiktokSettings.safeParse({ ...base, disclose: true }).success).toBe(false)
    expect(tiktokSettings.safeParse({ ...base, disclose: true, yourBrand: true }).success).toBe(true)
    expect(tiktokSettings.safeParse({ ...base, brandedContent: true }).success).toBe(false)
  })

  it('refuses branded content that only the creator can view', () => {
    expect(tiktokSettings.safeParse({ ...base, privacyLevel: 'SELF_ONLY', disclose: true, brandedContent: true }).success).toBe(false)
  })
})

describe('tiktokProblem', () => {
  it.each([
    ['a privacy level creator_info did not offer', { privacyLevel: 'MUTUAL_FOLLOW_FRIENDS' as const }, 30_000, 'privacy_not_allowed'],
    ['an interaction the creator turned off', { allowDuet: true }, 30_000, 'interaction_disabled'],
    ['a video over the maximum duration', {}, 60_001, 'video_too_long'],
    ['settings within every limit', {}, 60_000, null],
  ])('reports %s', (_, over, durationMs, problem) => {
    expect(tiktokProblem(creator, { ...base, ...over }, durationMs)).toBe(problem)
  })
})

describe('disclosureLabel', () => {
  it("labels branded content 'Paid partnership', also with Your brand, and Your brand alone 'Promotional content'", () => {
    expect(disclosureLabel({ yourBrand: true, brandedContent: false })).toBe("Your video will be labeled as 'Promotional content'")
    expect(disclosureLabel({ yourBrand: false, brandedContent: true })).toBe("Your video will be labeled as 'Paid partnership'")
    expect(disclosureLabel({ yourBrand: true, brandedContent: true })).toBe("Your video will be labeled as 'Paid partnership'")
  })
})
