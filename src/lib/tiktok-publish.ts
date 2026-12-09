// TikTok Direct Post settings and the rules from TikTok's Content Sharing Guidelines, shared by the settings
// form (client) and the TikTok publisher (server), so the server refuses what the form would never send.
// https://developers.tiktok.com/doc/content-sharing-guidelines
import { z } from 'zod'
import type { MediaKind, PublishError } from './publish'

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
    z.object({ kind: z.literal('video'), ...common, allowDuet: z.boolean(), allowStitch: z.boolean() }),
    // Photo posts have no Duet or Stitch (guideline 2c). auto_add_music adds TikTok's recommended music:
    // https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post
    z.object({ kind: z.literal('image'), ...common, autoAddMusic: z.boolean() }),
  ])
  .refine((s) => s.disclose === (s.yourBrand || s.brandedContent), { message: 'disclosure', path: ['disclose'] })
  .refine((s) => !(s.brandedContent && s.privacyLevel === 'SELF_ONLY'), { message: 'branded_private', path: ['privacyLevel'] })
export type TiktokSettings = z.infer<typeof tiktokSettings>

/** A photo post takes up to 35 photos (photo_images), JPEG or WebP up to 1080p and 20 MB each: our photos are
 *  JPEGs of at most 8 MB, so only the size in pixels can be over. Media transfer guide, image restrictions. */
export const TIKTOK_MAX_PHOTOS = 35
const fits1080p = ({ width, height }: { width: number | null; height: number | null }) =>
  width === null || height === null || (Math.min(width, height) <= 1080 && Math.max(width, height) <= 1920)

type TiktokFile = { kind: MediaKind; durationMs: number | null; width: number | null; height: number | null }
type TiktokProblem = Extract<
  PublishError,
  'unsupported_media' | 'invalid_settings' | 'privacy_not_allowed' | 'interaction_disabled' | 'video_too_long' | 'photo_too_large'
>

/** Whether the files and settings break what TikTok takes or what creator_info allows. A post of more than one file
 *  is a photo post, and the settings must be for the kind of file posted. */
export function tiktokProblem(creator: TiktokCreator, settings: TiktokSettings, media: readonly TiktokFile[]): TiktokProblem | null {
  if (media.length > 1 && media.some((file) => file.kind !== 'image')) return 'unsupported_media'
  if (media.some((file) => file.kind !== settings.kind)) return 'invalid_settings'
  if (!creator.privacyLevels.includes(settings.privacyLevel)) return 'privacy_not_allowed'
  if (
    (settings.allowComment && creator.commentDisabled) ||
    (settings.kind === 'video' && ((settings.allowDuet && creator.duetDisabled) || (settings.allowStitch && creator.stitchDisabled)))
  ) {
    return 'interaction_disabled'
  }
  if (media.some((file) => file.durationMs !== null && file.kind === 'video' && file.durationMs > creator.maxDurationSec * 1000)) {
    return 'video_too_long'
  }
  if (settings.kind === 'image' && !media.every(fits1080p)) return 'photo_too_large'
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
