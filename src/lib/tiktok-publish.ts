// TikTok Direct Post settings and the rules from TikTok's Content Sharing Guidelines, shared by the settings
// form (client) and the TikTok publisher (server), so the server refuses what the form would never send.
// https://developers.tiktok.com/doc/content-sharing-guidelines
import { z } from 'zod'
import { coverFrame } from './meta-publish'
import type { MediaKind, PublishError } from './publish'
import { whatAccountGets, type MediaFacts, type TargetReason } from './publish-rules'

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
  privateOnly: boolean
  privacyLevels: TiktokPrivacyLevel[]
  commentDisabled: boolean
  duetDisabled: boolean
  stitchDisabled: boolean
  maxDurationSec: number
}

export const PHOTO_TITLE_MAX = 90
export const allowsBrandedContent = (level: TiktokPrivacyLevel) => level === 'PUBLIC_TO_EVERYONE' || level === 'MUTUAL_FOLLOW_FRIENDS'

const common = {
  // No default: the creator must pick one (guideline 2b).
  privacyLevel: z.enum(TIKTOK_PRIVACY_LEVELS),
  allowComment: z.boolean(),
  /** The content disclosure switch. When on, at least one of the two below is required. */
  disclose: z.boolean(),
  yourBrand: z.boolean(),
  brandedContent: z.boolean(),
}

/** A video post's settings, or a photo post's: `kind` is the kind of file the post is made of. */
export const tiktokSettings = z
  .discriminatedUnion('kind', [
    // TikTok takes a cover only as a moment of the video (post_info.video_cover_timestamp_ms).
    z.object({ kind: z.literal('video'), ...common, allowDuet: z.boolean(), allowStitch: z.boolean(), cover: coverFrame.optional() }),
    // Photo posts have no Duet or Stitch (guideline 2c). auto_add_music adds TikTok's recommended music:
    // https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post
    z.object({
      kind: z.literal('image'),
      ...common,
      title: z
        .string()
        .refine((title) => title.length <= PHOTO_TITLE_MAX)
        .optional(),
      autoAddMusic: z.boolean(),
    }),
  ])
  .refine((s) => s.disclose === (s.yourBrand || s.brandedContent), {
    message: 'disclosure',
    path: ['disclose'],
  })
  .refine((s) => !s.brandedContent || allowsBrandedContent(s.privacyLevel), {
    message: 'branded_private',
    path: ['privacyLevel'],
  })
export type TiktokSettings = z.infer<typeof tiktokSettings>

type TiktokProblem = Extract<PublishError, 'invalid_settings' | 'privacy_not_allowed' | 'interaction_disabled'> | TargetReason

/** Whether the files and settings break what TikTok takes or what creator_info allows: the shared rules with the
 *  creator's longest video, then the settings, which must be for the kind of file posted. */
export function tiktokProblem(creator: TiktokCreator, settings: TiktokSettings, media: readonly MediaFacts[]): TiktokProblem | null {
  const gets = whatAccountGets('tiktok', media, { tiktokMaxDurationSec: creator.maxDurationSec })
  if (!gets.ok) return gets.reason
  if (media.some((file) => file.kind !== settings.kind)) return 'invalid_settings'
  if (!creator.privacyLevels.includes(settings.privacyLevel)) return 'privacy_not_allowed'
  if (
    (settings.allowComment && creator.commentDisabled) ||
    (settings.kind === 'video' && ((settings.allowDuet && creator.duetDisabled) || (settings.allowStitch && creator.stitchDisabled)))
  ) {
    return 'interaction_disabled'
  }
  return null
}

/** The label TikTok puts on the post (guideline 3a), or null without a disclosure. */
export function disclosureLabel(s: Pick<TiktokSettings, 'yourBrand' | 'brandedContent'>, kind: MediaKind) {
  const noun = kind === 'image' ? 'photo' : 'video'
  if (s.brandedContent) return `Your ${noun} will be labeled as 'Paid partnership'`
  if (s.yourBrand) return `Your ${noun} will be labeled as 'Promotional content'`
  return null
}

export const MUSIC_USAGE_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en'
export const BRANDED_CONTENT_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en'

/** m:ss, rounded up, for duration limits. */
export const minutes = (ms: number) => {
  const total = Math.ceil(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
