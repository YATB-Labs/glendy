// TikTok Direct Post settings and the rules from TikTok's Content Sharing Guidelines, shared by the settings
// form (client) and the TikTok publisher (server), so the server refuses what the form would never send.
// https://developers.tiktok.com/doc/content-sharing-guidelines
import { z } from 'zod'

export const TIKTOK_PRIVACY_LEVELS = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'] as const
export type TiktokPrivacyLevel = (typeof TIKTOK_PRIVACY_LEVELS)[number]

export const PRIVACY_LABEL: Record<TiktokPrivacyLevel, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
}

/** What creator_info says about the account right now. Queried before every post. */
export type TiktokCreator = {
  nickname: string
  username: string | null
  avatarUrl: string | null
  privacyLevels: TiktokPrivacyLevel[]
  commentDisabled: boolean
  duetDisabled: boolean
  stitchDisabled: boolean
  maxDurationSec: number
}

export const tiktokSettings = z
  .object({
    // No default: the creator must pick one (guideline 2b).
    privacyLevel: z.enum(TIKTOK_PRIVACY_LEVELS),
    allowComment: z.boolean(),
    allowDuet: z.boolean(),
    allowStitch: z.boolean(),
    /** The content disclosure switch. When on, at least one of the two below is required. */
    disclose: z.boolean(),
    yourBrand: z.boolean(),
    brandedContent: z.boolean(),
  })
  .refine((s) => s.disclose === (s.yourBrand || s.brandedContent), { message: 'disclosure', path: ['disclose'] })
  .refine((s) => !(s.brandedContent && s.privacyLevel === 'SELF_ONLY'), { message: 'branded_private', path: ['privacyLevel'] })
export type TiktokSettings = z.infer<typeof tiktokSettings>

type TiktokProblem = 'privacy_not_allowed' | 'interaction_disabled' | 'video_too_long'

/** Whether the settings and video break what creator_info allows. */
export function tiktokProblem(creator: TiktokCreator, settings: TiktokSettings, durationMs: number | null): TiktokProblem | null {
  if (!creator.privacyLevels.includes(settings.privacyLevel)) return 'privacy_not_allowed'
  if (
    (settings.allowComment && creator.commentDisabled) ||
    (settings.allowDuet && creator.duetDisabled) ||
    (settings.allowStitch && creator.stitchDisabled)
  ) {
    return 'interaction_disabled'
  }
  if (durationMs !== null && durationMs > creator.maxDurationSec * 1000) return 'video_too_long'
  return null
}

/** The label TikTok puts on the post (guideline 3a), or null without a disclosure. */
export function disclosureLabel(s: Pick<TiktokSettings, 'yourBrand' | 'brandedContent'>) {
  if (s.brandedContent) return "Your video will be labeled as 'Paid partnership'"
  if (s.yourBrand) return "Your video will be labeled as 'Promotional content'"
  return null
}

export const MUSIC_USAGE_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en'
export const BRANDED_CONTENT_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en'

/** m:ss, rounded up, for duration limits. */
export const minutes = (ms: number) => {
  const total = Math.ceil(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
