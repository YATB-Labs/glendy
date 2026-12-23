// Instagram accounts and Facebook Pages through Facebook Login for Business (Instagram API with Unified Login).
// Each card has its own login configuration (config_id) in the Glendy Meta app; both return a system user
// access token that never expires and covers every asset the user shared.
// Never log request URLs: they carry the app secret and the access token.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import type { ConnectFeature } from '#/lib/connect'
import { log, type LogFields } from '#/server/log'
import { PlatformError, type Grant, type PlatformPost, type PlatformProfile, type PostPage } from './types'

const GRAPH_VERSION = 'v27.0'

export type MetaPlatform = 'instagram' | 'facebook'

export const metaConfigured = () => Boolean(env.META_APP_ID && env.META_APP_SECRET)
/** The app's own credentials. Empty when unset, which Meta refuses. */
const client = () => ({ client_id: env.META_APP_ID ?? '', client_secret: env.META_APP_SECRET ?? '' })

/**
 * Instagram's login configuration for each selection, keyed by its features in order. Meta ignores a scope parameter:
 * the configuration decides the permissions, so each selection has its own (docs/app-review/meta.md, "Login
 * configurations"), and an unset one makes that selection unavailable rather than asking for a broader one. The comment
 * and message permissions live only in the replies ones, never in META_INSTAGRAM_CONFIG_ID.
 */
const INSTAGRAM_CONFIGS: Record<string, () => string> = {
  view: () => env.META_INSTAGRAM_VIEW_CONFIG_ID,
  'view,publish': () => env.META_INSTAGRAM_CONFIG_ID,
  'view,replies': () => env.META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID,
  'view,publish,replies': () => env.META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID,
}

/** The configuration for exactly this selection, or '' when it has none. Pages have one configuration. */
export function metaConfigId(platform: MetaPlatform, features: readonly ConnectFeature[]) {
  if (platform === 'facebook') return env.META_PAGES_CONFIG_ID
  const key = (['view', 'publish', 'replies'] as const).filter((f) => features.includes(f)).join()
  return INSTAGRAM_CONFIGS[key]?.() ?? ''
}

export function metaAuthorizeUrl(platform: MetaPlatform, state: string, redirectUri: string, features: readonly ConnectFeature[]) {
  const url = new URL(`/${GRAPH_VERSION}/dialog/oauth`, env.META_AUTH_ORIGIN)
  url.search = new URLSearchParams({
    client_id: client().client_id,
    config_id: metaConfigId(platform, features),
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
  error: z.object({
    code: z.number(),
    error_subcode: z.number().optional(),
    fbtrace_id: z.string().optional(),
    message: z.string().optional(),
    type: z.string().optional(),
    /** Meta's word that the same call may pass if made again, such as a timeout fetching the media (-2, 2207003). */
    is_transient: z.boolean().optional(),
  }),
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
  // Instagram's daily publishing limit (subcode 2207042).
  9: 'rate_limited',
  // Too many calls to a Page.
  80001: 'rate_limited',
  80002: 'rate_limited',
}

/** Account ids can exceed Number.MAX_SAFE_INTEGER, so quote any numeric id before JSON.parse rounds it. */
const quoteIds = (text: string) => text.replace(/"(id|ig_id|recipient_id|video_id)"\s*:\s*(\d+)/g, '"$1":"$2"')

function parseJson(text: string): unknown {
  try {
    return JSON.parse(quoteIds(text))
  } catch {
    return null
  }
}

const GRAPH_TIMEOUT_MS = 15_000
const UPLOAD_TIMEOUT_MS = 5 * 60_000

async function graph<T>(
  path: string,
  params: Record<string, string>,
  schema: z.ZodType<T>,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
): Promise<T> {
  const url = new URL(`/${GRAPH_VERSION}${path}`, env.META_GRAPH_ORIGIN)
  const form = new URLSearchParams(params)
  if (method !== 'POST') url.search = form.toString()
  return send(url, method === 'POST' ? { method, body: form } : { method }, schema)
}

const usage = z.object({ call_count: z.number(), total_cputime: z.number(), total_time: z.number() }).partial()
const appUsage = usage.catch({})
/** By business id, then one entry for each kind of call. */
const businessUsage = z
  .record(z.string(), z.array(usage.extend({ type: z.string().regex(/^\w{1,40}$/), estimated_time_to_regain_access: z.number().optional() })))
  .catch({})

/**
 * Logs how much of its allowance the app has used, in percent, as Meta counts it: for each call that writes and each one
 * its rate limit refuses. Reads are left out, since one sync makes thousands. The path's ids are masked, and the query,
 * which carries the token, stays out.
 */
function logUsage(url: URL, method: string, response: Response, started: number, limited: boolean) {
  const app = appUsage.parse(parseJson(response.headers.get('x-app-usage') ?? '{}'))
  const business = Object.values(businessUsage.parse(parseJson(response.headers.get('x-business-use-case-usage') ?? '{}'))).flat()
  const fields: LogFields = { app_call_count: app.call_count, app_total_cputime: app.total_cputime, app_total_time: app.total_time }
  for (const { type, call_count, total_cputime, total_time, estimated_time_to_regain_access } of business) {
    fields[`${type}_call_count`] = call_count
    fields[`${type}_total_cputime`] = total_cputime
    fields[`${type}_total_time`] = total_time
    fields[`${type}_regain_access_minutes`] = estimated_time_to_regain_access
  }
  // Meta leaves the headers out of some answers.
  if (Object.values(fields).every((value) => value === undefined)) return
  const operation = url.pathname.split('/').slice(2).map((part) => (/\d/.test(part) ? ':id' : part)).join('/')
  log(limited ? 'warn' : 'info', 'Meta API usage', { operation: `${method} /${operation}`, http_status: response.status, rate_limited: limited, duration_ms: Date.now() - started, ...fields })
}

/** Makes a Graph request and parses its answer, mapping a timeout, a 5xx or Graph's error body to a PlatformError. */
async function send<T>(url: URL, init: RequestInit, schema: z.ZodType<T>, timeoutMs = GRAPH_TIMEOUT_MS): Promise<T> {
  let response: Response
  const started = Date.now()
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    throw new PlatformError('transient', { network: error instanceof Error ? error.name : undefined })
  }
  const down = response.status >= 500
  // A 5xx is `transient` whatever it says: its body only adds detail, so one that can't be read changes nothing.
  const json = parseJson(await (down ? response.text().catch(() => '') : response.text()))
  const error = graphError.safeParse(json)
  const limited = response.status === 429 || (error.success && ERROR_KINDS[error.data.error.code] === 'rate_limited')
  if (limited || init.method === 'POST') logUsage(url, init.method ?? 'GET', response, started, limited)
  if (!down) {
    const ok = schema.safeParse(json)
    if (ok.success) return ok.data
  }
  const kind = (down && 'transient') || (response.status === 429 && 'rate_limited') || (error.success && (error.data.error.is_transient ? 'transient' : ERROR_KINDS[error.data.error.code])) || 'bad_response'
  const { code, error_subcode: subcode, fbtrace_id: logId, message, type, is_transient: isTransient } = error.data?.error ?? {}
  throw new PlatformError(kind, { httpStatus: response.status, code, subcode, logId, message, type, isTransient })
}

/** Code → system user access token, and the scopes it carries within `requested`. The token doesn't expire and has
 *  no refresh token. */
export async function metaExchangeCode(code: string, redirectUri: string, requested: readonly string[]): Promise<Grant> {
  const { access_token } = await graph(
    '/oauth/access_token',
    { ...client(), redirect_uri: redirectUri, code },
    tokenResponse,
  )
  const tokens = { accessToken: access_token, accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null }
  const granted: string[] = await metaGrantedScopes(access_token).catch((error: unknown) => {
    if (!(error instanceof PlatformError) || error.kind === 'auth_invalid') throw error
    return []
  })
  // Unproven for system user tokens: when Meta lists nothing, assume what the configuration asked for, as before this
  // lookup existed. Comment replies are the exception: they only ever count when Meta says they were granted.
  const scopes = granted.length
    ? requested.filter((s) => granted.includes(s))
    : requested.filter((s) => !(INSTAGRAM_REPLY_SCOPES as readonly string[]).includes(s))
  return { tokens, scopes }
}
/** Comment replies' permissions; features.ts maps the replies feature to these. */
export const INSTAGRAM_REPLY_SCOPES = ['instagram_manage_comments', 'instagram_manage_messages'] as const

const debugToken = z.object({
  // Meta leaves app_id out of an invalid token's answer.
  data: z.object({ app_id: z.string().nullish(), is_valid: z.boolean(), scopes: z.array(z.string()).nullish() }),
})
const permissions = z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() })) })

/**
 * The permissions a token really carries: someone can turn some off on the consent screen. Asks debug_token with the
 * app token first, which also proves the token is this app's; /me/permissions is the fallback when it can't answer.
 * shortcut: neither is proven live for a Business Integration System User token, see docs/app-review/meta.md.
 */
export async function metaGrantedScopes(accessToken: string): Promise<string[]> {
  try {
    const { data } = await graph(
      '/debug_token',
      { input_token: accessToken, access_token: `${env.META_APP_ID}|${env.META_APP_SECRET}` },
      debugToken,
    )
    if (!data.is_valid || data.app_id !== env.META_APP_ID) throw new PlatformError('auth_invalid', { code: 'debug_token' })
    // An empty list says nothing either: /me/permissions may still know.
    if (data.scopes?.length) return data.scopes
  } catch (error) {
    if (!(error instanceof PlatformError) || error.kind === 'auth_invalid') throw error
  }
  const { data } = await graph('/me/permissions', { access_token: accessToken }, permissions)
  return data.filter((p) => p.status === 'granted').map((p) => p.permission)
}

/** Invalidates a login's system user token, which cuts off every asset shared in that login. */
export async function metaRevoke(accessToken: string): Promise<void> {
  await graph(
    '/oauth/revoke',
    { ...client(), revoke_token: accessToken, access_token: accessToken },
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

const PAGE_FIELDS = 'id,name,username,link,about,picture.type(large){url},followers_count,fan_count'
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
// What the Instagram app shows: Instagram, Facebook and ads together. `views`, `like_count` and `comments_count` are
// Instagram's alone.
const IG_TOTALS = 'total_views,total_likes,total_comments'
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
  // One refused metric fails the whole request, so ask for less each time: a post not shared to Facebook refuses
  // facebook_views, and one that can't report totals keeps its Instagram insights.
  for (const metric of [`${IG_INSIGHTS},${IG_TOTALS},facebook_views`, `${IG_INSIGHTS},${IG_TOTALS}`, IG_INSIGHTS]) {
    try {
      const r = await graph(`/${mediaId}/insights`, { metric, access_token: accessToken }, insights)
      return Object.fromEntries(r.data.map((m) => [m.name, m.total_value?.value ?? m.values?.[0]?.value ?? 0]))
    } catch (error) {
      // An unsupported metric, a post too old for insights or a missing insights permission still leaves the
      // post's counts; only an invalid token and rate limits stop the page.
      if (!(error instanceof PlatformError && (error.kind === 'bad_response' || error.kind === 'scope_missing'))) throw error
    }
  }
  return {}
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
          viewCount: i.total_views ?? i.views ?? null,
          // Instagram omits like_count when the owner hides likes.
          likeCount: i.total_likes ?? m.like_count ?? null,
          commentCount: i.total_comments ?? m.comments_count ?? null,
          shareCount: i.shares ?? null,
          saveCount: i.saved ?? null,
          reach: i.reach ?? null,
          instagramViewCount: i.views ?? null,
          instagramLikeCount: m.like_count ?? null,
          instagramCommentCount: m.comments_count ?? null,
          facebookViewCount: i.facebook_views ?? null,
        },
      }
    }),
  )
  return { posts, next: nextCursor(list) } satisfies PostPage
}

/** The posts an Instagram account published after `since`, oldest first: only their ids and when each went out. */
export async function metaMediaSince(accessToken: string, igId: string, since: Date) {
  const media = page(z.object({ id: z.string().min(1), timestamp: z.string() }))
  const found: { mediaId: string; postedAt: Date }[] = []
  for (let after: string | null = null; ; ) {
    const list: z.infer<typeof media> = await graph(
      `/${igId}/media`,
      { fields: 'id,timestamp', limit: PAGE_SIZE, access_token: accessToken, ...(after ? { after } : {}) },
      media,
    )
    const newer = list.data.map((m) => ({ mediaId: m.id, postedAt: graphTime(m.timestamp) })).filter((m) => m.postedAt > since)
    found.push(...newer)
    after = nextCursor(list)
    // Newest first: a page that reaches back past `since` is the last one needed.
    if (!after || newer.length < list.data.length) return found.reverse()
  }
}

const pageToken = z.object({ access_token: z.string().min(1) })

/** A Page's own access token. Page endpoints need it; the system user token hands it out. */
export async function metaPageToken(accessToken: string, pageId: string) {
  return (await graph(`/${pageId}`, { fields: 'access_token', access_token: accessToken }, pageToken)).access_token
}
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
  const pageAccessToken = await metaPageToken(accessToken, pageId)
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
        instagramViewCount: null,
        instagramLikeCount: null,
        instagramCommentCount: null,
        facebookViewCount: null,
      },
    }),
  )
  return { posts, next: nextCursor(result) } satisfies PostPage
}

// Publishing (Content Publishing for Instagram, Pages API for Facebook). Docs: docs/app-review/meta.md.
const created = z.object({ id: z.string().min(1) })

/** An Instagram media container: a photo for the feed, or a video as a Reel. Meta fetches `url` itself. With
 *  `carouselItem`, a child of a carousel (metaInstagramCarousel): the caption goes on the carousel, and a video is
 *  a plain `VIDEO`, not a Reel. */
/** A reel's cover, as a moment of the video or an image Meta fetches, and whether it is a trial reel. */
export type ReelOptions = { thumbOffsetMs?: number; coverUrl?: string; graduation?: 'MANUAL' | 'SS_PERFORMANCE' }

/** Meta uses cover_url over thumb_offset, so only one is sent. A trial reel is shown to non-followers, so it leaves out
 *  share_to_feed, as the trial reel example does: https://developers.facebook.com/docs/instagram-platform/content-publishing#trial-reels-posts */
const reelParams = ({ thumbOffsetMs, coverUrl, graduation }: ReelOptions): Record<string, string> => ({
  ...(graduation ? { trial_params: JSON.stringify({ graduation_strategy: graduation }) } : { share_to_feed: 'true' }),
  ...(coverUrl ? { cover_url: coverUrl } : thumbOffsetMs !== undefined ? { thumb_offset: String(thumbOffsetMs) } : {}),
})

export async function metaInstagramContainer(
  accessToken: string,
  igId: string,
  media: { kind: 'image' | 'video'; url: string } & ({ caption: string; reel?: ReelOptions } | { carouselItem: true }),
) {
  const params: Record<string, string> =
    'carouselItem' in media
      ? { ...(media.kind === 'image' ? { image_url: media.url } : { media_type: 'VIDEO', video_url: media.url }), is_carousel_item: 'true' }
      : {
          ...(media.kind === 'image' ? { image_url: media.url } : { media_type: 'REELS', video_url: media.url, ...reelParams(media.reel ?? {}) }),
          caption: media.caption,
        }
  const { id } = await graph(`/${igId}/media`, { ...params, access_token: accessToken }, created, 'POST')
  return id
}

/** The container of a carousel, made of the containers `metaInstagramContainer` made with `carouselItem` (2 to 20,
 *  in the order they show). Poll it with metaContainerStatus, then publish it like any container. */
export async function metaInstagramCarousel(accessToken: string, igId: string, childIds: readonly string[], caption: string) {
  const params = { media_type: 'CAROUSEL', children: childIds.join(','), caption, access_token: accessToken }
  const { id } = await graph(`/${igId}/media`, params, created, 'POST')
  return id
}

const containerStatus = z.object({ status_code: z.string(), status: z.string().nullish() })

/** IN_PROGRESS, FINISHED (ready to publish), PUBLISHED, ERROR or EXPIRED. `status` holds the error subcode. */
export async function metaContainerStatus(accessToken: string, containerId: string) {
  const r = await graph(`/${containerId}`, { fields: 'status_code,status', access_token: accessToken }, containerStatus)
  return { statusCode: r.status_code, status: r.status ?? null }
}

export async function metaInstagramPublish(accessToken: string, igId: string, containerId: string) {
  const { id } = await graph(`/${igId}/media_publish`, { creation_id: containerId, access_token: accessToken }, created, 'POST')
  return id
}

export async function metaInstagramPermalink(accessToken: string, mediaId: string) {
  const r = await graph(`/${mediaId}`, { fields: 'permalink', access_token: accessToken }, z.object({ permalink: z.string().nullish() }))
  return r.permalink ?? null
}

/** Posts a photo to the Page's feed. Meta fetches `url`. Returns the feed post's id. */
export async function metaPagePhoto(pageAccessToken: string, pageId: string, url: string, caption: string) {
  const r = await graph(
    `/${pageId}/photos`,
    { url, caption, published: 'true', access_token: pageAccessToken },
    z.object({ post_id: z.string().min(1) }),
    'POST',
  )
  return { postId: r.post_id }
}

/** Uploads a photo to the Page without posting it, for metaPageMultiPhoto. Facebook deletes it after about 24 hours
 *  unless a post attaches it. Page Photos: https://developers.facebook.com/docs/graph-api/reference/page/photos/ */
export async function metaPageUnpublishedPhoto(pageAccessToken: string, pageId: string, url: string) {
  const { id } = await graph(`/${pageId}/photos`, { url, published: 'false', access_token: pageAccessToken }, created, 'POST')
  return id
}

/** Posts unpublished photos (metaPageUnpublishedPhoto) to the Page's feed as one post, in order. Returns the post's id.
 *  Page Feed: https://developers.facebook.com/docs/graph-api/reference/page/feed */
export async function metaPageMultiPhoto(pageAccessToken: string, pageId: string, photoIds: readonly string[], message: string) {
  const attached = photoIds.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })])
  const { id } = await graph(`/${pageId}/feed`, { message, ...Object.fromEntries(attached), access_token: pageAccessToken }, created, 'POST')
  return id
}

// A single Page video goes up as a Reel: start a session, have Meta fetch the file, then publish it.
// Reels Publishing: https://developers.facebook.com/documentation/video-api/guides/reels-publishing

const succeeded = z.object({ success: z.literal(true) })

/** Starts a Reel upload session on the Page. Nothing is on the Page until metaPageReelFinish. */
export async function metaPageReelStart(pageAccessToken: string, pageId: string) {
  const r = await graph(
    `/${pageId}/video_reels`,
    { upload_phase: 'start', access_token: pageAccessToken },
    z.object({ video_id: z.string().min(1), upload_url: z.string().url() }),
    'POST',
  )
  return { videoId: r.video_id, uploadUrl: r.upload_url }
}

/** Has Meta fetch `fileUrl` into the session, at the `upload_url` metaPageReelStart returned. That URL must be Meta's
 *  upload host (or the configured Graph origin, the fake's), since the Page token goes to it. */
export async function metaPageReelUpload(pageAccessToken: string, uploadUrl: string, fileUrl: string) {
  const url = new URL(uploadUrl)
  const meta = url.protocol === 'https:' && url.hostname === 'rupload.facebook.com'
  if (!meta && url.origin !== new URL(env.META_GRAPH_ORIGIN).origin) throw new PlatformError('bad_response')
  // Meta fetches the whole file before it answers, so a large video needs far longer than a Graph call.
  await send(url, { method: 'POST', headers: { Authorization: `OAuth ${pageAccessToken}`, file_url: fileUrl } }, succeeded, UPLOAD_TIMEOUT_MS)
}

/** Publishes the uploaded Reel on the Page. Meta answers only `success`; poll metaPageReelStatus. Its limit of 30
 *  API-published Reels a Page per 24 hours is enforced here. */
export async function metaPageReelFinish(pageAccessToken: string, pageId: string, videoId: string, description: string) {
  await graph(
    `/${pageId}/video_reels`,
    { upload_phase: 'finish', video_id: videoId, video_state: 'PUBLISHED', description, access_token: pageAccessToken },
    succeeded,
    'POST',
  )
}

const phaseError = z.object({ message: z.string().nullish() })
// The uploading phase reports `errors` (a list); the others `error`.
const phase = z.object({ status: z.string().nullish(), error: phaseError.nullish(), errors: z.array(phaseError).nullish() }).nullish()
const reelStatus = z.object({
  status: z.object({ video_status: z.string(), uploading_phase: phase, processing_phase: phase, publishing_phase: phase }),
})

/** 'ready' once the Reel is published; 'failed', with Meta's reason, when a phase errored or Meta gave up on it. */
export async function metaPageReelStatus(pageAccessToken: string, videoId: string) {
  const { status } = await graph(`/${videoId}`, { fields: 'status', access_token: pageAccessToken }, reelStatus)
  const phases = [status.uploading_phase, status.processing_phase, status.publishing_phase]
  const failed = phases.find((p) => p?.status === 'error' || p?.error || p?.errors?.length)
  if (failed || ['error', 'upload_failed', 'expired'].includes(status.video_status)) {
    return { state: 'failed' as const, reason: failed?.error?.message ?? failed?.errors?.[0]?.message ?? status.video_status }
  }
  // Meta's guide names the finished phase `completed`; Graph has also answered `complete`.
  const published = ['complete', 'completed'].includes(status.publishing_phase?.status ?? '')
  return { state: published ? ('ready' as const) : ('processing' as const), reason: null }
}

/** Sets a Page video's preferred thumbnail: a JPEG of up to 10 MB, sent as a file.
 *  https://developers.facebook.com/docs/graph-api/reference/video/thumbnails */
export async function metaPageVideoThumbnail(pageAccessToken: string, videoId: string, jpeg: ArrayBuffer) {
  const body = new FormData()
  body.set('access_token', pageAccessToken)
  body.set('is_preferred', 'true')
  body.set('source', new Blob([jpeg], { type: 'image/jpeg' }), 'cover.jpg')
  await send(new URL(`/${GRAPH_VERSION}/${videoId}/thumbnails`, env.META_GRAPH_ORIGIN), { method: 'POST', body }, succeeded)
}

/** A Page video's or Reel's absolute link. */
export async function metaPageVideoPermalink(pageAccessToken: string, videoId: string) {
  const r = await graph(`/${videoId}`, { fields: 'permalink_url', access_token: pageAccessToken }, z.object({ permalink_url: z.string().min(1) }))
  return new URL(r.permalink_url, 'https://www.facebook.com').toString()
}

// Downloading a Page's video for video-to-carousel (docs/design/video-to-carousel.md).
const fbVideoAttachment = z.object({
  attachments: z
    .object({ data: z.array(z.object({ media_type: z.string().nullish(), target: z.object({ id: z.string() }).nullish() })) })
    .nullish(),
})
const fbVideo = z.object({ source: z.string().nullish(), length: z.number().nullish(), picture: z.string().nullish() })

/** A Page post's video file: a short-lived URL, its length in seconds and a thumbnail. Null when the post has no
 *  video or Graph withholds its source. */
export async function metaPageVideoSource(accessToken: string, pageId: string, postId: string) {
  const pageAccessToken = await metaPageToken(accessToken, pageId)
  const post = await graph(`/${postId}`, { fields: 'attachments{media_type,target}', access_token: pageAccessToken }, fbVideoAttachment)
  const videoId = post.attachments?.data.find((a) => a.media_type === 'video')?.target?.id
  if (!videoId) return null
  const video = await graph(`/${videoId}`, { fields: 'source,length,picture', access_token: pageAccessToken }, fbVideo)
  return video.source ? { url: video.source, lengthSeconds: video.length ?? null, picture: video.picture ?? null } : null
}

const igMediaFile = z.object({
  media_type: z.string(),
  media_url: z.string().nullish(),
  thumbnail_url: z.string().nullish(),
  children: z.object({ data: z.array(z.object({ media_type: z.string(), media_url: z.string().nullish() })) }).nullish(),
})

/** One Instagram post's file URLs, for video to carousel. Meta leaves out `media_url` for media with copyrighted
 *  music, so a missing URL is normal, not an error. */
export function metaInstagramMedia(accessToken: string, mediaId: string) {
  return graph(`/${mediaId}`, { fields: 'media_type,media_url,thumbnail_url,children{media_type,media_url}', access_token: accessToken }, igMediaFile)
}

// Comment auto-replies (docs/design/auto-replies.md). Calls use the connection's own token, which holds the comment and
// message permissions (connectionAccessToken in tokens.ts).

/** Asks Meta to send this Instagram account's comments, messages and button taps to the app's webhook. Always all three
 *  fields: if the call sets the list rather than adding to it, a shorter one would drop the others. */
export async function metaSubscribeReplies(accessToken: string, igId: string) {
  const r = await graph(
    `/${igId}/subscribed_apps`,
    { subscribed_fields: 'comments,messages,messaging_postbacks', access_token: accessToken },
    z.object({ success: z.union([z.boolean(), z.literal('true')]) }),
    'POST',
  )
  return r.success === true || r.success === 'true'
}

/** Replies under a comment, publicly, as the account. Returns the reply's own comment id. */
export async function metaReplyToComment(accessToken: string, commentId: string, message: string) {
  const { id } = await graph(`/${commentId}/replies`, { message, access_token: accessToken }, created, 'POST')
  return id
}

export async function metaCommentText(accessToken: string, commentId: string) {
  return (await graph(`/${commentId}`, { fields: 'text', access_token: accessToken }, z.object({ text: z.string() }))).text
}

/** Deletes a comment on the account's own post. */
export async function metaDeleteComment(accessToken: string, commentId: string) {
  await graph(`/${commentId}`, { access_token: accessToken }, z.object({ success: z.literal([true, 'true']) }), 'DELETE')
}

/** One private reply to a comment's author, as text: Instagram allows one per comment, within 7 days of it. Returns
 *  the message's id and the id Instagram gave the person in the message thread. */
export async function metaPrivateReply(accessToken: string, igId: string, commentId: string, text: string) {
  const r = await graph(
    `/${igId}/messages`,
    { recipient: JSON.stringify({ comment_id: commentId }), message: JSON.stringify({ text }), access_token: accessToken },
    z.object({ recipient_id: z.string().min(1), message_id: z.string().min(1) }),
    'POST',
  )
  return { messageId: r.message_id, recipientId: r.recipient_id }
}

/** One message with a button: Graph's button template, sent as the comment's one private reply, `buttons` as given. */
const buttonMessage = (text: string, button: { type: 'postback'; title: string; payload: string } | { type: 'web_url'; title: string; url: string }) =>
  JSON.stringify({ attachment: { type: 'template', payload: { template_type: 'button', text, buttons: [button] } } })

/** Ask first's opening: the comment's one private reply, with a button whose tap comes back as a postback carrying
 *  `payload`. */
export async function metaPrivateButtonReply(accessToken: string, igId: string, commentId: string, text: string, title: string, payload: string) {
  const r = await graph(
    `/${igId}/messages`,
    {
      recipient: JSON.stringify({ comment_id: commentId }),
      message: buttonMessage(text, { type: 'postback', title, payload }),
      access_token: accessToken,
    },
    z.object({ recipient_id: z.string().min(1), message_id: z.string().min(1) }),
    'POST',
  )
  return { messageId: r.message_id, recipientId: r.recipient_id }
}

/** Ask first's link, after the tap opened the conversation: a message to the person with a button that opens `url`. */
export async function metaLinkMessage(accessToken: string, igId: string, recipientId: string, text: string, title: string, url: string) {
  const r = await graph(
    `/${igId}/messages`,
    { recipient: JSON.stringify({ id: recipientId }), message: buttonMessage(text, { type: 'web_url', title, url }), access_token: accessToken },
    z.object({ message_id: z.string().min(1) }),
    'POST',
  )
  return r.message_id
}
