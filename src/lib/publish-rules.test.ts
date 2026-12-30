import { describe, expect, it } from 'vitest'
import { formatOf, LONGEST_CAPTION, whatAccountGets, type MediaFacts } from './publish-rules'

const photo = (width = 1080, height = 1350, sizeBytes = 1): MediaFacts => ({ kind: 'image', sizeBytes, durationMs: null, width, height })
const video = (durationMs: number | null = 30_000, sizeBytes = 1): MediaFacts => ({ kind: 'video', sizeBytes, durationMs, width: 1080, height: 1920 })
const photos = (n: number) => Array.from({ length: n }, () => photo())

const gets = (...args: Parameters<typeof whatAccountGets>) => {
  const result = whatAccountGets(...args)
  return result.ok ? result.format : `✕ ${result.reason}`
}

// The board's "what each platform gets" table: one row per set of files, one column per platform.
describe('what each platform gets', () => {
  it.each([
    ['one photo', [photo()], 'photo', 'photo', 'photo_post', '✕ unsupported_media'],
    ['2 to 20 photos', photos(6), 'carousel', 'multi_photo', 'photo_post', '✕ unsupported_media'],
    ['21 to 35 photos', photos(28), '✕ too_many_files', '✕ too_many_files', 'photo_post', '✕ unsupported_media'],
    ['36 photos', photos(36), '✕ too_many_files', '✕ too_many_files', '✕ too_many_files', '✕ unsupported_media'],
    ['one video', [video(161_000)], 'reel', '✕ video_too_long', 'video', 'short'],
    ['one 30-second video', [video()], 'reel', 'reel', 'video', 'short'],
    ['photos and videos', [photo(), video(), photo(), video()], 'carousel', '✕ unsupported_media', '✕ unsupported_media', '✕ unsupported_media'],
    ['2 or more videos', [video(), video(), video()], 'carousel', '✕ unsupported_media', '✕ unsupported_media', '✕ unsupported_media'],
  ])('%s', (_, media, instagram, facebook, tiktok, youtube) => {
    expect([gets('instagram', media), gets('facebook', media), gets('tiktok', media), gets('youtube', media)]).toEqual([instagram, facebook, tiktok, youtube])
  })
})

describe('file limits', () => {
  it.each([
    ['Instagram: a 1.91:1 photo', 'instagram', [photo(1910, 1000)], 'photo'],
    ['Instagram: a 1920x1080 photo', 'instagram', [photo(1920, 1080)], 'photo'],
    ['Instagram: a photo taller than 4:5', 'instagram', [photo(1080, 1920)], '✕ bad_aspect_ratio'],
    ['Instagram: a photo wider than 1.91:1, anywhere in a carousel', 'instagram', [photo(), photo(2000, 1000)], '✕ bad_aspect_ratio'],
    ['Instagram: a photo over 8 MB', 'instagram', [photo(1080, 1350, 8 * 1024 ** 2 + 1)], '✕ file_too_large'],
    ['Instagram: a Reel under 3 seconds', 'instagram', [video(2999)], '✕ video_too_short'],
    ['Instagram: a Reel over 15 minutes', 'instagram', [video(15 * 60_000 + 1)], '✕ video_too_long'],
    ['Instagram: a Reel over 300 MB', 'instagram', [video(10_000, 300 * 1024 ** 2 + 1)], '✕ file_too_large'],
    ['Facebook: a 9:16 photo', 'facebook', [photo(1080, 1920)], 'photo'],
    ['Facebook: a 1920x1080 photo', 'facebook', [photo(1920, 1080)], 'photo'],
    ['Facebook: a 3-second Reel', 'facebook', [video(3000)], 'reel'],
    ['Facebook: a 90-second Reel', 'facebook', [video(90_000)], 'reel'],
    ['Facebook: a Reel under 3 seconds', 'facebook', [video(2999)], '✕ video_too_short'],
    ['Facebook: a video of unknown length', 'facebook', [video(null)], 'reel'],
    ['TikTok: a 1080x1920 photo', 'tiktok', [photo(1080, 1920)], 'photo_post'],
    ['TikTok: a 1920x1080 photo', 'tiktok', [photo(1920, 1080)], 'photo_post'],
    ['TikTok: a photo over 1080p', 'tiktok', [photo(1440, 1800)], '✕ photo_too_large'],
    ['TikTok: a video over 4 GB', 'tiktok', [video(30_000, 4 * 1024 ** 3 + 1)], '✕ file_too_large'],
    ['YouTube: a 3-minute video', 'youtube', [video(180_000)], 'short'],
    ['YouTube: a video over 3 minutes', 'youtube', [video(180_001)], '✕ video_too_long'],
    ['YouTube: a square video', 'youtube', [{ ...video(), height: 1080 }], 'short'],
    ['YouTube: a landscape video', 'youtube', [{ ...video(), height: 1079 }], '✕ not_vertical'],
    ['YouTube: a video of any size', 'youtube', [video(30_000, 200 * 1024 ** 3)], 'short'],
  ] as const)('%s', (_, platform, media, expected) => {
    expect(gets(platform, media)).toBe(expected)
  })

  it("holds a TikTok video to the creator's longest length only when it is known", () => {
    expect([gets('tiktok', [video(601_000)]), gets('tiktok', [video(601_000)], { tiktokMaxDurationSec: 600 }), gets('tiktok', [video(600_000)], { tiktokMaxDurationSec: 600 })]).toEqual([
      'video',
      '✕ video_too_long',
      'video',
    ])
  })
})

describe('captions', () => {
  it("counts each caption against its own platform's limit for the format", () => {
    const caption = (n: number) => 'a'.repeat(n)
    expect([
      gets('instagram', [photo()], { caption: caption(2200) }),
      gets('instagram', [photo()], { caption: caption(2201) }),
      gets('tiktok', [video()], { caption: caption(2201) }),
      gets('tiktok', [photo()], { caption: caption(4000) }),
      gets('tiktok', [photo()], { caption: caption(4001) }),
    ]).toEqual(['photo', '✕ caption_too_long', '✕ caption_too_long', 'photo_post', '✕ caption_too_long'])
    expect(whatAccountGets('tiktok', [photo()])).toEqual({ ok: true, format: 'photo_post', captionMax: 4000 })
    expect(LONGEST_CAPTION).toBe(5000)
  })

  it("counts YouTube's in bytes, and refuses angle brackets there only", () => {
    const youtube = (caption: string) => gets('youtube', [video()], { caption })
    expect([youtube('é'.repeat(2500)), youtube('é'.repeat(2501)), youtube('I <3 this'), gets('tiktok', [video()], { caption: 'I <3 this' })]).toEqual([
      'short',
      '✕ caption_too_long',
      '✕ angle_brackets',
      'video',
    ])
  })
})

describe('formatOf', () => {
  it('names the format from the kinds alone, for posts already made', () => {
    expect([formatOf('instagram', ['video', 'image']), formatOf('facebook', ['image', 'image']), formatOf('tiktok', ['video']), formatOf('tiktok', [])]).toEqual([
      'carousel',
      'multi_photo',
      'video',
      null,
    ])
  })
})
