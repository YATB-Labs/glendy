// Instagram accounts and Facebook Pages through Facebook Login for Business (Instagram API with Unified Login).
// Each card has its own login configuration (config_id) in the Glendy Meta app; both return a system user
// access token that never expires and covers every asset the user shared.
// Never log request URLs: they carry the app secret and the access token.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { PlatformError, type Grant, type PlatformPost, type PlatformProfile, type PostPage } from './types'

const GRAPH_VERSION = 'v27.0'

/** The permissions each configuration requests (set in the App Dashboard). Meta requires every one, so a
 *  successful login has granted all of them. */
export const META_SCOPES = {
  instagram: ['instagram_basic', 'instagram_manage_messages', 'instagram_content_publish', 'instagram_manage_insights'],
  facebook: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management'],
} as const
export type MetaPlatform = keyof typeof META_SCOPES

export const metaConfigured = () => Boolean(env.META_APP_ID && env.META_APP_SECRET)

const CONFIG_ID: Record<MetaPlatform, () => string> = {
  instagram: () => env.META_INSTAGRAM_CONFIG_ID,
  facebook: () => env.META_PAGES_CONFIG_ID,
}

export function metaAuthorizeUrl(platform: MetaPlatform, state: string, redirectUri: string) {
  const url = new URL(`/${GRAPH_VERSION}/dialog/oauth`, env.META_AUTH_ORIGIN)
  url.search = new URLSearchParams({
    client_id: env.META_APP_ID,
    config_id: CONFIG_ID[platform](),
    redirect_uri: redirectUri,
    response_type: 'code',
    override_default_response_type: 'true',
    state,
    // Shows both the Facebook and Instagram options, and lets someone already signed in to Facebook switch.
    prompt: 'login',
  }).toString()
  return url
}

const tokenResponse = z.object({ access_token: z.string().min(1) })
const graphError = z.object({
  error: z.object({ code: z.number(), error_subcode: z.number().optional(), fbtrace_id: z.string().optional() }),
})
const ERROR_KINDS: Record<number, PlatformError['kind']> = {
  190: 'auth_invalid',
  // A permission the token doesn't carry.
  10: 'scope_missing',
  200: 'scope_missing',
  4: 'rate_limited',
  17: 'rate_limited',
  32: 'rate_limited',
  613: 'rate_limited',
  80002: 'rate_limited',
}

/** Account ids can exceed Number.MAX_SAFE_INTEGER, so quote any numeric id before JSON.parse rounds it. */
const quoteIds = (text: string) => text.replace(/"(id|ig_id)"\s*:\s*(\d+)/g, '"$1":"$2"')

function parseJson(text: string): unknown {
  try {
    return JSON.parse(quoteIds(text))
  } catch {
    return null
  }
}

async function graph<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>): Promise<T> {
  const url = new URL(`/${GRAPH_VERSION}${path}`, env.META_GRAPH_ORIGIN)
  url.search = new URLSearchParams(params).toString()
  let response: Response
  try {
    response = await fetch(url)
  } catch {
    throw new PlatformError('transient')
  }
  if (response.status >= 500) throw new PlatformError('transient')
  const json = parseJson(await response.text())
  const ok = schema.safeParse(json)
  if (ok.success) return ok.data
  const error = graphError.safeParse(json)
  const kind = (error.success && ERROR_KINDS[error.data.error.code]) || 'bad_response'
  throw new PlatformError(kind, error.success ? { code: error.data.error.code, logId: error.data.error.fbtrace_id } : {})
}

/** Code → system user access token. It doesn't expire and has no refresh token. */
export function metaExchangeCode(platform: MetaPlatform) {
  return async (code: string, redirectUri: string): Promise<Grant> => {
    const { access_token } = await graph(
      '/oauth/access_token',
      { client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, redirect_uri: redirectUri, code },
      tokenResponse,
    )
    const tokens = { accessToken: access_token, accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null }
    return { tokens, scopes: [...META_SCOPES[platform]] }
  }
}

/** Invalidates a login's system user token, which cuts off every asset shared in that login. */
export async function metaRevoke(accessToken: string): Promise<void> {
  await graph(
    '/oauth/revoke',
    { client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, revoke_token: accessToken, access_token: accessToken },
    z.object({ success: z.union([z.boolean(), z.literal('true')]) }),
  )
}

const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ data: z.array(item), paging: z.object({ cursors: z.object({ after: z.string() }).nullish(), next: z.string().nullish() }).nullish() })
/** The cursor for the next page, or null on the last one. Graph omits `next` when there's nothing after. */
const nextCursor = (p: z.infer<ReturnType<typeof page>>) => (p.paging?.next && p.paging.cursors?.after) || null

const IG_FIELDS = 'id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count'
const igAccount = z.object({
  id: z.string().min(1),
  username: z.string().nullish(),
  name: z.string().nullish(),
  biography: z.string().nullish(),
  profile_picture_url: z.string().nullish(),
  followers_count: z.number().nullish(),
  follows_count: z.number().nullish(),
  media_count: z.number().nullish(),
})

/** One shared Instagram professional account, by its Instagram account id. */
export async function metaInstagramAccount(accessToken: string, igId: string): Promise<PlatformProfile> {
  const a = await graph(`/${igId}`, { fields: IG_FIELDS, access_token: accessToken }, igAccount)
  return {
    platformAccountId: a.id,
    // Unified Login has no app-scoped Instagram user id: /me is the system user.
    appUserId: null,
    handle: a.username ?? null,
    displayName: a.name || null,
    avatarUrl: a.profile_picture_url ?? null,
    bio: a.biography || null,
    profileUrl: a.username ? `https://www.instagram.com/${a.username}/` : null,
    isVerified: null,
    followerCount: a.followers_count ?? null,
    followingCount: a.follows_count ?? null,
    likesCount: null,
    postCount: a.media_count ?? null,
  }
}

/** Every Instagram professional account the user shared with this login. */
export async function metaInstagramAccounts(accessToken: string): Promise<PlatformProfile[]> {
  const shared = await graph('/me/assigned_instagram_accounts', { fields: 'id', access_token: accessToken }, page(z.object({ id: z.string() })))
  return Promise.all(shared.data.map(({ id }) => metaInstagramAccount(accessToken, id)))
}

const PAGE_FIELDS = 'id,name,username,link,about,picture{url},followers_count,fan_count'
const fbPage = z.object({
  id: z.string().min(1),
  name: z.string().nullish(),
  username: z.string().nullish(),
  link: z.string().nullish(),
  about: z.string().nullish(),
  picture: z.object({ data: z.object({ url: z.string().nullish() }) }).nullish(),
  followers_count: z.number().nullish(),
  fan_count: z.number().nullish(),
})

const pageProfile = (p: z.infer<typeof fbPage>): PlatformProfile => ({
  platformAccountId: p.id,
  appUserId: null,
  // Pages are known by their name; the vanity username stays in profileUrl.
  handle: null,
  displayName: p.name || null,
  avatarUrl: p.picture?.data.url ?? null,
  bio: p.about || null,
  profileUrl: p.link ?? `https://www.facebook.com/${p.id}`,
  isVerified: null,
  followerCount: p.followers_count ?? null,
  followingCount: null,
  likesCount: p.fan_count ?? null,
  postCount: null,
})

/** Every Facebook Page the user shared with this login. */
export async function metaPages(accessToken: string): Promise<PlatformProfile[]> {
  const pages = await graph('/me/accounts', { fields: PAGE_FIELDS, access_token: accessToken }, page(fbPage))
  return pages.data.map(pageProfile)
}

/** One shared Facebook Page, by its Page id. */
export async function metaPage(accessToken: string, pageId: string): Promise<PlatformProfile> {
  return pageProfile(await graph(`/${pageId}`, { fields: PAGE_FIELDS, access_token: accessToken }, fbPage))
}

const PAGE_SIZE = '25'
const DAY_MS = 24 * 60 * 60_000

/** Graph timestamps end in "+0000", which not every Date parser accepts. */
const graphTime = (t: string) => new Date(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))

/** Meta CDN URLs carry their expiry as hex seconds in `oe`; assume a day without it. */
function coverFor(url: string | null | undefined, now: Date): PlatformPost['cover'] {
  if (!url) return null
  const oe = new URL(url).searchParams.get('oe')
  const expiresAt = oe && /^[0-9a-f]+$/i.test(oe) ? new Date(parseInt(oe, 16) * 1000) : new Date(now.getTime() + DAY_MS)
  return { url, expiresAt }
}

const IG_MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count'
const igMedia = z.object({
  id: z.string().min(1),
  caption: z.string().nullish(),
  media_type: z.string(),
  media_product_type: z.string().nullish(),
  permalink: z.string().min(1),
  thumbnail_url: z.string().nullish(),
  media_url: z.string().nullish(),
  timestamp: z.string(),
  like_count: z.number().nullish(),
  comments_count: z.number().nullish(),
})
const IG_MEDIA_TYPES: Record<string, PlatformPost['mediaType']> = { IMAGE: 'image', VIDEO: 'video', CAROUSEL_ALBUM: 'carousel' }
const IG_SURFACES: Record<string, PlatformPost['surface']> = { FEED: 'feed', REELS: 'reel' }

// The insights an Instagram post can report. Meta returns an error for a metric a media type doesn't support.
const IG_INSIGHTS = 'views,reach,saved,shares'
const insights = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      values: z.array(z.object({ value: z.number() })).nullish(),
      total_value: z.object({ value: z.number() }).nullish(),
    }),
  ),
})

async function mediaInsights(accessToken: string, mediaId: string): Promise<Record<string, number>> {
  try {
    const r = await graph(`/${mediaId}/insights`, { metric: IG_INSIGHTS, access_token: accessToken }, insights)
    return Object.fromEntries(r.data.map((m) => [m.name, m.total_value?.value ?? m.values?.[0]?.value ?? 0]))
  } catch (error) {
    // An unsupported metric, a post too old for insights or a missing insights permission still leaves the
    // post's counts; only an invalid token and rate limits stop the page.
    if (error instanceof PlatformError && (error.kind === 'bad_response' || error.kind === 'scope_missing')) return {}
    throw error
  }
}

/** One page of an Instagram account's media, newest first, each with its insights. */
export async function metaInstagramPosts(accessToken: string, igId: string, cursor: string | null, now = new Date()) {
  const list = await graph(
    `/${igId}/media`,
    { fields: IG_MEDIA_FIELDS, limit: PAGE_SIZE, access_token: accessToken, ...(cursor ? { after: cursor } : {}) },
    page(igMedia),
  )
  const posts = await Promise.all(
    list.data.map(async (m): Promise<PlatformPost> => {
      const i = await mediaInsights(accessToken, m.id)
      return {
        platformPostId: m.id,
        permalink: m.permalink,
        mediaType: IG_MEDIA_TYPES[m.media_type] ?? 'image',
        surface: (m.media_product_type && IG_SURFACES[m.media_product_type]) || null,
        title: null,
        caption: m.caption || null,
        durationMs: null,
        width: null,
        height: null,
        embedUrl: null,
        isAiGenerated: null,
        postedAt: graphTime(m.timestamp),
        // A video's media_url is the video itself; its thumbnail is the cover.
        cover: coverFor(m.thumbnail_url ?? (m.media_type === 'VIDEO' ? null : m.media_url), now),
        metrics: {
          viewCount: i.views ?? null,
          // Instagram omits like_count when the owner hides likes.
          likeCount: m.like_count ?? null,
          commentCount: m.comments_count ?? null,
          shareCount: i.shares ?? null,
          saveCount: i.saved ?? null,
          reach: i.reach ?? null,
        },
      }
    }),
  )
  return { posts, next: nextCursor(list) } satisfies PostPage
}

const pageToken = z.object({ access_token: z.string().min(1) })
const FB_POST_FIELDS = 'id,permalink_url,created_time,message,full_picture,attachments{media_type},shares'
// Reaction and comment totals need pages_read_user_content, which the Pages configuration doesn't request.
const FB_ENGAGEMENT_FIELDS = 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)'
const fbPost = z.object({
  id: z.string().min(1),
  permalink_url: z.string().min(1),
  created_time: z.string(),
  message: z.string().nullish(),
  full_picture: z.string().nullish(),
  attachments: z.object({ data: z.array(z.object({ media_type: z.string().nullish() })) }).nullish(),
  shares: z.object({ count: z.number() }).nullish(),
  reactions: z.object({ summary: z.object({ total_count: z.number() }) }).nullish(),
  comments: z.object({ summary: z.object({ total_count: z.number() }) }).nullish(),
})
const FB_MEDIA_TYPES: Record<string, PlatformPost['mediaType']> = {
  photo: 'image',
  video: 'video',
  album: 'carousel',
  link: 'link',
  share: 'link',
}

/** One page of a Facebook Page's published posts, newest first. Page endpoints need the Page's own token,
 *  which the system user token hands out. */
export async function metaPagePosts(accessToken: string, pageId: string, cursor: string | null, now = new Date()) {
  const { access_token: pageAccessToken } = await graph(`/${pageId}`, { fields: 'access_token', access_token: accessToken }, pageToken)
  const list = (fields: string) =>
    graph(
      `/${pageId}/published_posts`,
      { fields, limit: PAGE_SIZE, access_token: pageAccessToken, ...(cursor ? { after: cursor } : {}) },
      page(fbPost),
    )
  const withEngagement = await list(`${FB_POST_FIELDS},${FB_ENGAGEMENT_FIELDS}`).catch((error: unknown) => {
    if (error instanceof PlatformError && error.kind === 'scope_missing') return null
    throw error
  })
  const result = withEngagement ?? (await list(FB_POST_FIELDS))
  const posts = result.data.map(
    (p): PlatformPost => ({
      platformPostId: p.id,
      permalink: p.permalink_url,
      mediaType: FB_MEDIA_TYPES[p.attachments?.data[0]?.media_type ?? ''] ?? 'text',
      surface: null,
      title: null,
      caption: p.message || null,
      durationMs: null,
      width: null,
      height: null,
      embedUrl: null,
      isAiGenerated: null,
      postedAt: graphTime(p.created_time),
      cover: coverFor(p.full_picture, now),
      metrics: {
        // Views and reach need read_insights.
        viewCount: null,
        likeCount: p.reactions?.summary.total_count ?? null,
        commentCount: p.comments?.summary.total_count ?? null,
        // Graph leaves out `shares` when nobody shared the post.
        shareCount: p.shares?.count ?? 0,
        saveCount: null,
        reach: null,
      },
    }),
  )
  return { posts, next: nextCursor(result) } satisfies PostPage
}
