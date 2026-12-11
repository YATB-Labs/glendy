// TikTok Login Kit (web), Display API and Content Posting API (Direct Post).
// Endpoints: docs/design/creator-profile-onboarding.md 4.1 and docs/app-review/tiktok.md.
// Never log request URLs or bodies: they carry the client secret and tokens.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { TIKTOK_PRIVACY_LEVELS, type TiktokCreator, type TiktokPrivacyLevel } from '#/lib/tiktok-publish'
import { PlatformError, type Grant, type PlatformProfile, type PostPage, type TokenSet } from './types'

/** The scopes viewing an account needs (FEATURE_SCOPES.tiktok.view in features.ts). */
export const TIKTOK_SCOPES = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list'] as const

/** Direct Post. Offered only while TIKTOK_PUBLISH_ENABLED is "true", because asking for a scope the TikTok app doesn't
 *  have makes TikTok refuse the whole connect. A creator who unticks it still connects. */
export const TIKTOK_PUBLISH_SCOPE = 'video.publish'
// wrangler types the value as the literal in wrangler.jsonc; .dev.vars overrides it.
export const tiktokPublishEnabled = () => String(env[FEATURE_FLAGS.tiktokPublish.workerVar]) === 'true'

export const tiktokConfigured = () => Boolean(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET)

/** `scopes`: requestedScopes() for the user's selection. */
export function tiktokAuthorizeUrl(state: string, redirectUri: string, scopes: readonly string[]) {
  const url = new URL('/v2/auth/authorize/', env.TIKTOK_AUTH_ORIGIN)
  url.search = new URLSearchParams({
    client_key: env.TIKTOK_CLIENT_KEY,
    scope: scopes.join(','),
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

/** Post ids are int64, above Number.MAX_SAFE_INTEGER, so quote them before JSON.parse rounds them. */
const quotePostIds = (text: string) =>
  text.replace(
    /"publicaly_available_post_id"\s*:\s*\[([\d,\s]*)\]/,
    (_, ids: string) => `"publicaly_available_post_id":[${ids.match(/\d+/g)?.map((id) => `"${id}"`).join(',') ?? ''}]`,
  )

/** Sends a request to TikTok's API and returns its JSON body, or null. Network failures and 5xx are transient. */
async function send(path: string, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(new URL(path, env.TIKTOK_API_ORIGIN), init)
  } catch {
    throw new PlatformError('transient')
  }
  if (response.status >= 500) throw new PlatformError('transient')
  try {
    return JSON.parse(quotePostIds(await response.text()))
  } catch {
    return null
  }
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

/** The user info fields each scope unlocks. TikTok refuses a request for a field the token's scopes don't cover. */
const PROFILE_FIELDS = {
  'user.info.basic': ['open_id', 'union_id', 'display_name', 'avatar_url'],
  'user.info.profile': ['username', 'bio_description', 'profile_deep_link', 'is_verified'],
  'user.info.stats': ['follower_count', 'following_count', 'likes_count', 'video_count'],
} as const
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

/** The account's profile, with the fields `scopes` cover: a connect for posting only reads just who it is. */
export async function tiktokProfile(accessToken: string, scopes: readonly string[]): Promise<PlatformProfile> {
  const fields = Object.entries(PROFILE_FIELDS).flatMap(([scope, names]) => (scope === 'user.info.basic' || scopes.includes(scope) ? names : []))
  const { user: u } = (await apiRequest(accessToken, `/v2/user/info/?fields=${fields.join(',')}`, userInfo)).data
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

const creatorInfo = z.object({
  data: z.object({
    creator_avatar_url: z.string().nullish(),
    creator_username: z.string().nullish(),
    creator_nickname: z.string().nullish(),
    privacy_level_options: z.array(z.string()),
    comment_disabled: z.boolean().nullish(),
    duet_disabled: z.boolean().nullish(),
    stitch_disabled: z.boolean().nullish(),
    max_video_post_duration_sec: z.number(),
  }),
})

const isPrivacyLevel = (level: string): level is TiktokPrivacyLevel => (TIKTOK_PRIVACY_LEVELS as readonly string[]).includes(level)

/** Who will post and what they may do right now. A creator who can't post now (daily cap, ban, the app's
 *  active-user cap) comes back as a PlatformError whose code is TikTok's. */
export async function tiktokCreatorInfo(accessToken: string): Promise<TiktokCreator> {
  const { data: c } = await apiRequest(accessToken, '/v2/post/publish/creator_info/query/', creatorInfo, {})
  return {
    nickname: c.creator_nickname || c.creator_username || '',
    username: c.creator_username ?? null,
    avatarUrl: c.creator_avatar_url ?? null,
    privacyLevels: c.privacy_level_options.filter(isPrivacyLevel),
    commentDisabled: Boolean(c.comment_disabled),
    duetDisabled: Boolean(c.duet_disabled),
    stitchDisabled: Boolean(c.stitch_disabled),
    maxDurationSec: c.max_video_post_duration_sec,
  }
}

/** What a post says and who may see it. Photo posts take no Duet or Stitch. */
type PostInfo = {
  privacy_level: TiktokPrivacyLevel
  disable_comment: boolean
  brand_content_toggle: boolean
  brand_organic_toggle: boolean
}
type TiktokPostInfo = PostInfo & { title: string; disable_duet: boolean; disable_stitch: boolean; video_cover_timestamp_ms?: number }
type TiktokPhotoInfo = PostInfo & { description: string; auto_add_music: boolean }

const CHUNK_BYTES = 10_000_000

/** TikTok's chunks are 5 to 64 MB and the last absorbs the remainder (up to 128 MB). A file under two chunks
 *  goes whole. */
export function chunkPlan(size: number) {
  if (size < 2 * CHUNK_BYTES) return { chunkSize: size, count: 1 }
  return { chunkSize: CHUNK_BYTES, count: Math.floor(size / CHUNK_BYTES) }
}

const videoInit = z.object({ data: z.object({ publish_id: z.string().min(1), upload_url: z.string().url() }) })

/** Starts a Direct Post with FILE_UPLOAD. The upload URL is valid for an hour. */
export async function tiktokInitVideo(accessToken: string, postInfo: TiktokPostInfo, size: number) {
  const { chunkSize, count } = chunkPlan(size)
  const { data } = await apiRequest(accessToken, '/v2/post/publish/video/init/', videoInit, {
    post_info: postInfo,
    source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count },
  })
  return { publishId: data.publish_id, uploadUrl: data.upload_url }
}

/** Sends the video to the upload URL, chunk by chunk, in order. `read` returns the bytes of a range. */
export async function tiktokUpload(
  uploadUrl: string,
  size: number,
  contentType: string,
  read: (range: { offset: number; length: number }) => Promise<ArrayBuffer>,
) {
  const { chunkSize, count } = chunkPlan(size)
  for (let n = 0; n < count; n++) {
    const offset = n * chunkSize
    const length = n === count - 1 ? size - offset : chunkSize
    const body = await read({ offset, length })
    let response: Response
    try {
      response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'content-type': contentType,
          'content-length': String(length),
          'content-range': `bytes ${offset}-${offset + length - 1}/${size}`,
        },
        body,
      })
    } catch {
      throw new PlatformError('transient')
    }
    await response.body?.cancel()
    if (response.status >= 500) throw new PlatformError('transient')
    // 206 for each chunk but the last, 201 once TikTok has the whole file. A 4xx refuses the chunk; any other
    // answer is unexpected, so it carries no code and leaves the post unconfirmed.
    if (response.status !== 206 && response.status !== 201) {
      const refused = response.status >= 400 && response.status < 500
      throw new PlatformError('bad_response', refused ? { code: `upload_${response.status}` } : {})
    }
  }
}

const contentInit = z.object({ data: z.object({ publish_id: z.string().min(1) }) })

/**
 * Starts a Direct Post of photos, which TikTok pulls from `urls` in order, the first as the cover. Photos take only
 * PULL_FROM_URL, up to 35 https URLs that don't redirect, each under a domain or URL prefix verified for the app, else
 * url_ownership_unverified. TikTok starts the post from this call: there is no upload step after it.
 * https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post
 * https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide
 */
export async function tiktokInitPhotos(accessToken: string, postInfo: TiktokPhotoInfo, urls: readonly string[]) {
  const { data } = await apiRequest(accessToken, '/v2/post/publish/content/init/', contentInit, {
    post_info: postInfo,
    source_info: { source: 'PULL_FROM_URL', photo_images: urls, photo_cover_index: 0 },
    post_mode: 'DIRECT_POST',
    media_type: 'PHOTO',
  })
  return data.publish_id
}

const publishStatus = z.object({
  data: z.object({
    status: z.string(),
    fail_reason: z.string().nullish(),
    // TikTok's spelling. Set only for public posts, once moderation passes.
    publicaly_available_post_id: z.array(z.union([z.number(), z.string()])).nullish(),
  }),
})

export async function tiktokPublishStatus(accessToken: string, publishId: string) {
  const { data } = await apiRequest(accessToken, '/v2/post/publish/status/fetch/', publishStatus, { publish_id: publishId })
  return {
    status: data.status,
    failReason: data.fail_reason || null,
    postId: data.publicaly_available_post_id?.[0] === undefined ? null : String(data.publicaly_available_post_id[0]),
  }
}
