// Finds the downloadable files of one post: Apify for TikTok and Instagram, the Graph API for Facebook Pages.
// Every source returns a ScrapedPost, so nothing past this file sees Apify or Graph fields.
import { z } from 'zod'
import type { AssetRole } from '#/lib/carousel'
import { captureServerException } from '#/server/posthog'
import { viewToken } from '#/server/publish/platforms'
import { metaInstagramMedia, metaPageVideoSource } from '#/server/social/meta'
import type { Platform, SocialAccountId } from '#/server/social/types'
import { datasetItems } from './apify'
import { ProcessFailure } from './failure'

export type ScrapedItem = { role: AssetRole; ordinal: number; url: string; contentType: string | null }
export type ScrapedPost = {
  kind: 'video' | 'carousel' | 'image'
  /** Who posted it and what it says, for a post pasted by URL. Null when the source doesn't say. */
  author?: string | null
  caption?: string | null
  durationMs: number | null
  width: number | null
  height: number | null
  items: ScrapedItem[]
}
export type ScrapeSource = 'apify' | 'graph'

const str = z.string().min(1).nullish()
const num = z.number().nullish()
const seconds = (s: number | null | undefined) => (s ? Math.round(s * 1000) : null)
const item = (role: AssetRole, ordinal: number, url: string | null | undefined, contentType: string | null = null) =>
  url ? [{ role, ordinal, url, contentType }] : []

// An item for a URL Apify couldn't scrape carries `error` (for example "Post not found or private").
const failed = z.object({ error: z.string() })

const tiktokItem = z.object({
  isSlideshow: z.boolean().nullish(),
  mediaUrls: z.array(z.string()).nullish(),
  videoUrl: str,
  slideshowImageLinks: z.array(z.object({ downloadLink: str, tiktokLink: str })).nullish(),
  videoMeta: z.object({ coverUrl: str, duration: num, width: num, height: num }).nullish(),
  authorMeta: z.object({ name: str }).nullish(),
  text: str,
})

export function parseTiktok(raw: unknown): ScrapedPost {
  const t = tiktokItem.parse(raw)
  const cover = item('cover', 0, t.videoMeta?.coverUrl, 'image/jpeg')
  const about = { author: t.authorMeta?.name ?? null, caption: t.text ?? null }
  if (t.isSlideshow) {
    const images = (t.slideshowImageLinks ?? []).flatMap((l, i) => item('image', i, l.downloadLink ?? l.tiktokLink, 'image/jpeg'))
    return { kind: 'carousel', ...about, durationMs: null, width: null, height: null, items: [...images, ...cover] }
  }
  return {
    kind: 'video',
    ...about,
    durationMs: seconds(t.videoMeta?.duration),
    width: t.videoMeta?.width ?? null,
    height: t.videoMeta?.height ?? null,
    items: [...item('video', 0, t.mediaUrls?.[0] ?? t.videoUrl, 'video/mp4'), ...cover],
  }
}

const instagramItem = z.object({
  type: z.string().nullish(),
  videoUrl: str,
  displayUrl: str,
  images: z.array(z.string()).nullish(),
  childPosts: z.array(z.object({ type: z.string().nullish(), videoUrl: str, displayUrl: str })).nullish(),
  audioUrl: str,
  videoDuration: num,
  dimensionsWidth: num,
  dimensionsHeight: num,
  ownerUsername: str,
  caption: str,
})

export function parseInstagram(raw: unknown): ScrapedPost {
  const p = instagramItem.parse(raw)
  const size = { width: p.dimensionsWidth ?? null, height: p.dimensionsHeight ?? null, author: p.ownerUsername ?? null, caption: p.caption ?? null }
  const cover = item('cover', 0, p.displayUrl, 'image/jpeg')
  if (p.childPosts?.length) {
    const children = p.childPosts.flatMap((c, i) =>
      c.type === 'Video' ? item('video', i, c.videoUrl, 'video/mp4') : item('image', i, c.displayUrl, 'image/jpeg'),
    )
    return { kind: 'carousel', durationMs: null, ...size, items: [...children, ...cover] }
  }
  if (p.videoUrl) {
    return {
      kind: 'video',
      durationMs: seconds(p.videoDuration),
      ...size,
      items: [...item('video', 0, p.videoUrl, 'video/mp4'), ...item('audio', 0, p.audioUrl), ...cover],
    }
  }
  return { kind: 'image', durationMs: null, ...size, items: item('image', 0, p.images?.[0] ?? p.displayUrl, 'image/jpeg') }
}

/** The Apify actor and input for one post URL, and the parser for its dataset item (from Yorby's setup). */
export const APIFY_ACTORS = {
  tiktok: {
    actor: 'OtzYfK1ndEGdwWFKQ',
    input: (url: string) => ({
      postURLs: [url],
      resultsPerPage: 1,
      shouldDownloadVideos: true,
      shouldDownloadCovers: true,
      shouldDownloadSlideshowImages: true,
      shouldDownloadSubtitles: false,
    }),
    parse: parseTiktok,
  },
  instagram: {
    actor: 'shu8hvrXbJbY3Eb9W',
    input: (url: string) => ({ directUrls: [url], resultsLimit: 1 }),
    parse: parseInstagram,
  },
} satisfies Partial<Record<Platform, { actor: string; input: (url: string) => unknown; parse: (raw: unknown) => ScrapedPost }>>

type ApifyPlatform = keyof typeof APIFY_ACTORS
export const usesApify = (platform: Platform): platform is ApifyPlatform => platform in APIFY_ACTORS

/** Reads a finished run's dataset into a ScrapedPost. */
export async function apifyResult(platform: ApifyPlatform, datasetId: string): Promise<ScrapedPost> {
  const [first] = await datasetItems(datasetId)
  const error = failed.safeParse(first)
  if (first === undefined || error.success) throw new ProcessFailure('post_unavailable', error.success ? error.data.error : 'empty dataset')
  try {
    return APIFY_ACTORS[platform].parse(first)
  } catch (e) {
    captureServerException(e, 'workflow', { platform })
    throw new ProcessFailure('scrape_failed', `unexpected dataset item: ${String(e).slice(0, 200)}`)
  }
}

/** A Facebook Page video, read with the Page's own token. */
export async function graphPageVideo(accountId: SocialAccountId, pageId: string, platformPostId: string): Promise<ScrapedPost> {
  const video = await metaPageVideoSource(await viewToken(accountId, 'facebook'), pageId, platformPostId)
  if (!video) throw new ProcessFailure('post_unavailable', 'Graph returned no video source')
  return {
    kind: 'video',
    durationMs: seconds(video.lengthSeconds),
    width: null,
    height: null,
    items: [...item('video', 0, video.url, 'video/mp4'), ...item('cover', 0, video.picture, 'image/jpeg')],
  }
}

/**
 * An Instagram post's files from Instagram's own API with the account's token: free, unlike Apify. Null when Meta
 * leaves out a URL (Reels with copyrighted music) or the call fails, and the caller scrapes with Apify instead.
 */
export async function graphInstagramMedia(accountId: SocialAccountId, mediaId: string): Promise<ScrapedPost | null> {
  // Without a connection granted "View posts" there is no token to ask with: scrape with Apify instead.
  const media = await viewToken(accountId, 'instagram')
    .then((token) => metaInstagramMedia(token, mediaId))
    .catch((error: unknown) => {
      console.warn('Instagram API gave no media; falling back to Apify', { mediaId, error: String(error) })
      return null
    })
  if (!media) return null
  const blank = { durationMs: null, width: null, height: null }
  if (media.media_type === 'CAROUSEL_ALBUM') {
    const children = media.children?.data ?? []
    if (!children.length || children.some((c) => !c.media_url)) return null
    const items = children.flatMap((c, i) => (c.media_type === 'VIDEO' ? item('video', i, c.media_url, 'video/mp4') : item('image', i, c.media_url, 'image/jpeg')))
    return { kind: 'carousel', ...blank, items }
  }
  if (!media.media_url) return null
  if (media.media_type === 'VIDEO') {
    return { kind: 'video', ...blank, items: [...item('video', 0, media.media_url, 'video/mp4'), ...item('cover', 0, media.thumbnail_url, 'image/jpeg')] }
  }
  return { kind: 'image', ...blank, items: item('image', 0, media.media_url, 'image/jpeg') }
}
