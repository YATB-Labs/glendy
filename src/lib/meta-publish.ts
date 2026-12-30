// A reel's options (the content calendar spec, "reels: cover and trial"), shared by the composer (client) and the
// publishers (server). What Instagram and Facebook take of the files is in publish-rules.ts.
import { z } from 'zod'

/** A moment of the video, which Instagram (thumb_offset) and TikTok (video_cover_timestamp_ms) take in milliseconds. */
export const coverFrame = z.object({ kind: z.literal('frame'), ms: z.number().int().min(0) })
/** An uploaded JPEG of the brand's. */
export const coverImage = z.object({ kind: z.literal('image'), mediaId: z.string().min(1) })
export const cover = z.discriminatedUnion('kind', [coverFrame, coverImage])
export type Cover = z.infer<typeof cover>

/** Instagram's reel cover photo: a JPEG of up to 8 MB. Facebook's video thumbnail: up to 10 MB.
 *  https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media#reels-specs
 *  https://developers.facebook.com/docs/graph-api/reference/video/thumbnails
 *  YouTube's thumbnail: up to 50 MB. https://developers.google.com/youtube/v3/docs/thumbnails/set */
export const COVER_MAX_BYTES = { instagram: 8 * 1024 ** 2, facebook: 10 * 1024 ** 2, youtube: 50 * 1024 ** 2 } as const

/** A trial reel shows to non-followers first; `shareIfGood` has Instagram share it with followers if it does well. */
export const trial = z.object({ shareIfGood: z.boolean() })
export type Trial = z.infer<typeof trial>

/** Both options are for a single video only (checkAccount). */
export const instagramSettings = z.object({ cover: cover.optional(), trial: trial.optional() }).strict()
export type InstagramSettings = z.infer<typeof instagramSettings>
/** Facebook takes a cover only as an image: the composer cuts a chosen frame to a JPEG. */
export const facebookSettings = z.object({ cover: coverImage.optional() }).strict()
