// A YouTube Short's settings, shared by the settings form (client) and the YouTube publisher (server). The post's caption is
// the video's description. https://developers.google.com/youtube/v3/docs/videos
import { z } from 'zod'
import { coverImage } from './meta-publish'
import { ANGLE_BRACKETS } from './publish-rules'

export const YOUTUBE_PRIVACY = ['public', 'unlisted', 'private'] as const
export type YoutubePrivacy = (typeof YOUTUBE_PRIVACY)[number]

export const YOUTUBE_TITLE_MAX = 100

export const youtubeSettings = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(YOUTUBE_TITLE_MAX)
      .refine((title) => !ANGLE_BRACKETS.test(title), { message: 'angle_brackets' }),
    privacyStatus: z.enum(YOUTUBE_PRIVACY),
    /** No default: the law (COPPA) makes it the creator's own statement. */
    madeForKids: z.boolean(),
    /** Like Facebook, YouTube takes a cover only as an image: the composer cuts a chosen frame to a JPEG. */
    cover: coverImage.optional(),
  })
  .strict()
export type YoutubeSettings = z.infer<typeof youtubeSettings>

export const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms'
export const YOUTUBE_GUIDELINES_URL = 'https://www.youtube.com/howyoutubeworks/policies/community-guidelines/'
