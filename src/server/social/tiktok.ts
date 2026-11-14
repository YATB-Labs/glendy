// TikTok Login Kit (web) and Display API. Endpoints: docs/design/creator-profile-onboarding.md 4.1.
// Never log request URLs or bodies: they carry the client secret and tokens.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { PlatformError, type Grant, type PlatformProfile, type PostPage, type TokenSet } from './types'

/** Every connect asks for the full reviewed list, so every grant looks the same. */
export const TIKTOK_SCOPES = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list'] as const

export const tiktokConfigured = () => Boolean(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET)

export function tiktokAuthorizeUrl(state: string, redirectUri: string) {
  const url = new URL('/v2/auth/authorize/', env.TIKTOK_AUTH_ORIGIN)
  url.search = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    scope: TIKTOK_SCOPES.join(','),
    response_type: 'code',
    redirect_uri: redirectUri,
    state,
    // Show TikTok's account chooser, so a second account can be added instead of reusing the signed-in one.
    disable_auto_auth: '1',
  }).toString()
  return url
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  refresh_token: z.string().min(1),
  refresh_expires_in: z.number(),
  scope: z.string(),
})
const tokenError = z.object({ error: z.string(), log_id: z.string().optional() })

/** Sends a request to TikTok's API and returns its JSON body, or null. Network failures and 5xx are transient. */
async function send(path: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(new URL(path, env.TIKTOK_API_ORIGIN), init)
  } catch {
    throw new PlatformError('transient')
  }
  if (response.status >= 500) throw new PlatformError('transient')
  return response.json().catch(() => null)
}

async function tokenRequest(form: Record<string, string>): Promise<Grant> {
  const body = await send('/v2/oauth/token/', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, ...form }),
  })
  const ok = tokenResponse.safeParse(body)
  if (ok.success) {
    const now = Date.now()
    const tokens: TokenSet = {
      accessToken: ok.data.access_token,
      accessExpiresAt: new Date(now + ok.data.expires_in * 1000),
      refreshToken: ok.data.refresh_token,
      refreshExpiresAt: new Date(now + ok.data.refresh_expires_in * 1000),
    }
    return { tokens, scopes: ok.data.scope.split(',').filter(Boolean) }
  }
  const error = tokenError.safeParse(body)
  if (!error.success) throw new PlatformError('bad_response')
  // invalid_grant: the code or refresh token was used, expired, or revoked.
  const kind = error.data.error === 'invalid_grant' ? 'auth_invalid' : 'bad_response'
  throw new PlatformError(kind, { code: error.data.error, logId: error.data.log_id })
}

export const tiktokExchangeCode = (code: string, redirectUri: string) =>
  tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri })

export async function tiktokRefresh(tokens: TokenSet): Promise<TokenSet> {
  if (!tokens.refreshToken) throw new PlatformError('auth_invalid', { code: 'no_refresh_token' })
  return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken })).tokens
}

/** Revokes the access token, which disconnects Glendy from the TikTok account (every token it holds for it). */
export async function tiktokRevoke(accessToken: string): Promise<void> {
  const body = await send('/v2/oauth/revoke/', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, token: accessToken }),
  })
  const error = tokenError.safeParse(body)
  if (error.success) throw new PlatformError('bad_response', { code: error.data.error, logId: error.data.log_id })
}

const PROFILE_FIELDS = [
  'open_id',
  'union_id',
  'username',
  'display_name',
  'avatar_url',
  'bio_description',
  'profile_deep_link',
  'is_verified',
  'follower_count',
  'following_count',
  'likes_count',
  'video_count',
].join(',')
const userInfo = z.object({
  data: z.object({
    user: z.object({
      open_id: z.string().min(1),
      union_id: z.string().min(1),
      username: z.string().nullish(),
      display_name: z.string().nullish(),
      avatar_url: z.string().nullish(),
      bio_description: z.string().nullish(),
      profile_deep_link: z.string().nullish(),
      is_verified: z.boolean().nullish(),
      follower_count: z.number().nullish(),
      following_count: z.number().nullish(),
      likes_count: z.number().nullish(),
      video_count: z.number().nullish(),
    }),
  }),
})

const VIDEO_FIELDS = [
  'id',
  'create_time',
  'share_url',
  'title',
  'video_description',
  'duration',
  'width',
  'height',
  'embed_link',
  'is_aigc',
  'cover_image_url',
  'view_count',
  'like_count',
  'comment_count',
  'share_count',
].join(',')
const videoList = z.object({
  data: z.object({
    videos: z.array(
      z.object({
        id: z.string().min(1),
        create_time: z.number(),
        share_url: z.string().min(1),
        title: z.string().nullish(),
        video_description: z.string().nullish(),
        duration: z.number().nullish(),
        width: z.number().nullish(),
        height: z.number().nullish(),
        embed_link: z.string().nullish(),
        is_aigc: z.boolean().nullish(),
        cover_image_url: z.string().nullish(),
        view_count: z.number().nullish(),
        like_count: z.number().nullish(),
        comment_count: z.number().nullish(),
        share_count: z.number().nullish(),
      }),
    ),
    cursor: z.number(),
    has_more: z.boolean(),
  }),
})
const apiError = z.object({ error: z.object({ code: z.string(), log_id: z.string().optional() }) })

const API_ERROR_KINDS: Record<string, PlatformError['kind']> = {
  access_token_invalid: 'auth_invalid',
  scope_not_authorized: 'scope_missing',
  rate_limit_exceeded: 'rate_limited',
}

/** A Display API call, parsed with `schema`. TikTok reports errors in the body, so the status alone isn't enough. */
async function apiRequest<T>(accessToken: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  const json = await send(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const ok = schema.safeParse(json)
  if (ok.success) return ok.data
  const error = apiError.safeParse(json)
  const kind = (error.success && API_ERROR_KINDS[error.data.error.code]) || 'bad_response'
  throw new PlatformError(kind, error.success ? { code: error.data.error.code, logId: error.data.error.log_id } : {})
}

export async function tiktokProfile(accessToken: string): Promise<PlatformProfile> {
  const { user: u } = (await apiRequest(accessToken, `/v2/user/info/?fields=${PROFILE_FIELDS}`, userInfo)).data
  return {
    platformAccountId: u.union_id,
    appUserId: u.open_id,
    handle: u.username ?? null,
    displayName: u.display_name ?? null,
    avatarUrl: u.avatar_url ?? null,
    bio: u.bio_description || null,
    profileUrl: u.profile_deep_link ?? null,
    isVerified: u.is_verified ?? null,
    followerCount: u.follower_count ?? null,
    followingCount: u.following_count ?? null,
    likesCount: u.likes_count ?? null,
    postCount: u.video_count ?? null,
  }
}

const COVER_TTL_MS = 6 * 60 * 60_000

/** One page of the account's public videos, newest first. `cursor` is the previous page's `next`. */
export async function tiktokListPosts(accessToken: string, cursor: string | null, now = new Date()): Promise<PostPage> {
  const page = (
    await apiRequest(accessToken, `/v2/video/list/?fields=${VIDEO_FIELDS}`, videoList, {
      max_count: 20,
      ...(cursor ? { cursor: Number(cursor) } : {}),
    })
  ).data
  return {
    next: page.has_more ? String(page.cursor) : null,
    posts: page.videos.map((v) => ({
      platformPostId: v.id,
      permalink: v.share_url,
      mediaType: 'video',
      surface: null,
      title: v.title || null,
      caption: v.video_description || null,
      durationMs: v.duration == null ? null : v.duration * 1000,
      width: v.width ?? null,
      height: v.height ?? null,
      embedUrl: v.embed_link ?? null,
      isAiGenerated: v.is_aigc ?? null,
      postedAt: new Date(v.create_time * 1000),
      cover: v.cover_image_url ? { url: v.cover_image_url, expiresAt: new Date(now.getTime() + COVER_TTL_MS) } : null,
      metrics: {
        viewCount: v.view_count ?? null,
        likeCount: v.like_count ?? null,
        commentCount: v.comment_count ?? null,
        shareCount: v.share_count ?? null,
        saveCount: null,
        reach: null,
      },
    })),
  }
}
