// YouTube: Google OAuth (web server flow), the YouTube Data API v3 (channel, uploads, counts, posting) and the YouTube
// Analytics API v2 (shares). It uses the same Google client as sign-in (auth.ts). Never log request URLs or bodies: they carry
// the client secret and tokens.
// https://developers.google.com/identity/protocols/oauth2/web-server
// https://developers.google.com/youtube/v3/docs and https://developers.google.com/youtube/analytics
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { PlatformError, type Grant, type PlatformPost, type PlatformProfile, type PostPage, type TokenSet } from './types'

/** Reads the channel, its public videos and their counts. Google shows it as "View your YouTube account". */
export const YOUTUBE_READ_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly'
/** Reads YouTube Analytics reports: the only place YouTube gives a video's shares. */
export const YOUTUBE_ANALYTICS_SCOPE = 'https://www.googleapis.com/auth/yt-analytics.readonly'

/** Uploads videos to the channel and sets their thumbnails. */
export const YOUTUBE_UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload'

export const youtubeConfigured = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
const client = () => ({ client_id: env.GOOGLE_CLIENT_ID ?? '', client_secret: env.GOOGLE_CLIENT_SECRET ?? '' })

const GOOGLE = {
  auth: 'https://accounts.google.com',
  token: 'https://oauth2.googleapis.com',
  data: 'https://www.googleapis.com',
  analytics: 'https://youtubeanalytics.googleapis.com',
} as const
/** One of Google's hosts, or the fake server in its place (scripts/fake-youtube.ts), where the paths don't collide. */
const urlOf = (host: keyof typeof GOOGLE, path: string, query: Record<string, string> = {}) => {
  const url = new URL(path, env.YOUTUBE_API_BASE_URL || GOOGLE[host])
  url.search = new URLSearchParams(query).toString()
  return url
}

export const youtubeAuthorizeUrl = (state: string, redirectUri: string, scopes: readonly string[]) =>
  urlOf('auth', '/o/oauth2/v2/auth', {
    client_id: client().client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    state,
    // A refresh token, which Google gives only with the consent screen. select_account: a second channel can be added.
    access_type: 'offline',
    prompt: 'consent select_account',
  })

type Answer = { status: number; headers: Headers; body: unknown }

/** Sends a request to Google and returns its status, headers and JSON body, or null. Network failures and 5xx are transient. */
async function send(url: URL | string, init: RequestInit): Promise<Answer> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new PlatformError('transient')
  }
  if (response.status >= 500) throw new PlatformError('transient', { httpStatus: response.status })
  return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) }
}

const postForm = (path: string, form: Record<string, string>) =>
  send(urlOf('token', path), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  })

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  refresh_token: z.string().min(1).optional(),
  // Only when the person gave access for a limited time.
  refresh_token_expires_in: z.number().optional(),
  scope: z.string(),
})
const tokenError = z.object({ error: z.string() })

/** Google ends a refresh token nobody used for six months. Every refresh restarts that. */
const REFRESH_TTL_SEC = 180 * 86_400

/** `keep`: the refresh token in use, which Google doesn't send again on a refresh. */
async function tokenRequest(form: Record<string, string>, keep: string | null = null): Promise<Grant> {
  const { body } = await postForm('/token', { ...client(), ...form })
  const ok = tokenResponse.safeParse(body)
  if (ok.success) {
    const now = Date.now()
    const refreshToken = ok.data.refresh_token ?? keep
    return {
      tokens: {
        accessToken: ok.data.access_token,
        accessExpiresAt: new Date(now + ok.data.expires_in * 1000),
        refreshToken,
        refreshExpiresAt: refreshToken ? new Date(now + (ok.data.refresh_token_expires_in ?? REFRESH_TTL_SEC) * 1000) : null,
      },
      scopes: ok.data.scope.split(' ').filter(Boolean),
    }
  }
  const error = tokenError.safeParse(body)
  if (!error.success) throw new PlatformError('bad_response')
  // invalid_grant: the code or refresh token was used, expired, or revoked.
  throw new PlatformError(error.data.error === 'invalid_grant' ? 'auth_invalid' : 'bad_response', { code: error.data.error })
}

export const youtubeExchangeCode = (code: string, redirectUri: string) =>
  tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri })

export async function youtubeRefresh({ refreshToken }: TokenSet): Promise<TokenSet> {
  if (!refreshToken) throw new PlatformError('auth_invalid', { code: 'no_refresh_token' })
  return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, refreshToken)).tokens
}

/** Revokes everything the person granted this Google project, sign-in's basic profile included. */
export async function youtubeRevoke(token: string): Promise<void> {
  const { status, body } = await postForm('/revoke', { token })
  if (status !== 200) throw new PlatformError('bad_response', { code: tokenError.safeParse(body).data?.error, httpStatus: status })
}

const apiError = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })).min(1) }) })
const API_ERROR_KINDS: Record<string, PlatformError['kind']> = {
  authError: 'auth_invalid',
  insufficientPermissions: 'scope_missing',
  quotaExceeded: 'rate_limited',
  rateLimitExceeded: 'rate_limited',
  userRateLimitExceeded: 'rate_limited',
  // The channel's own daily limit.
  uploadLimitExceeded: 'rate_limited',
}

/** An answer Google refused with, as a PlatformError that keeps Google's reason. */
function refusal({ status, body }: Answer) {
  const code = apiError.safeParse(body).data?.error.errors[0]?.reason
  const kind = (code && API_ERROR_KINDS[code]) || (status === 429 ? 'rate_limited' : 'bad_response')
  return new PlatformError(kind, { code, httpStatus: status })
}

const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` })

/** A GET to a YouTube API, parsed with `schema`. */
async function read<T>(accessToken: string, url: URL, schema: z.ZodType<T>): Promise<T> {
  const answer = await send(url, { headers: bearer(accessToken) })
  const ok = answer.status === 200 ? schema.safeParse(answer.body) : null
  if (ok?.success) return ok.data
  throw refusal(answer)
}

// YouTube sends every count as a string, and leaves out a count its owner hides.
const count = z.coerce.number().nullish()
const image = z.object({ url: z.string().min(1) }).optional()

const channelList = z.object({
  // Left out when the Google account has no channel.
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        snippet: z.object({
          title: z.string(),
          description: z.string().nullish(),
          customUrl: z.string().nullish(),
          thumbnails: z.object({ default: image, medium: image, high: image }).nullish(),
        }),
        statistics: z.object({ subscriberCount: count, hiddenSubscriberCount: z.boolean().nullish(), videoCount: count }),
        contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string().nullish() }) }),
      }),
    )
    .default([]),
})

/** The channel the person picked on Google's screen, or null when that Google account has none. */
async function ownChannel(accessToken: string) {
  const url = urlOf('data', '/youtube/v3/channels', { part: 'snippet,statistics,contentDetails', mine: 'true' })
  try {
    return (await read(accessToken, url, channelList)).items[0] ?? null
  } catch (error) {
    if (error instanceof PlatformError && error.detail.code === 'youtubeSignupRequired') return null
    throw error
  }
}

export async function youtubeProfile(accessToken: string): Promise<PlatformProfile | null> {
  const channel = await ownChannel(accessToken)
  if (!channel) return null
  const { snippet: s, statistics } = channel
  const handle = s.customUrl?.replace(/^@/, '') || null
  return {
    platformAccountId: channel.id,
    appUserId: null,
    handle,
    displayName: s.title,
    avatarUrl: (s.thumbnails?.high ?? s.thumbnails?.medium ?? s.thumbnails?.default)?.url ?? null,
    bio: s.description || null,
    profileUrl: `https://www.youtube.com/${handle ? `@${handle}` : `channel/${channel.id}`}`,
    isVerified: null,
    followerCount: statistics.hiddenSubscriberCount ? null : (statistics.subscriberCount ?? null),
    followingCount: null,
    likesCount: null,
    postCount: statistics.videoCount ?? null,
  }
}

const uploadList = z.object({
  nextPageToken: z.string().nullish(),
  items: z.array(z.object({ snippet: z.object({ position: z.number(), resourceId: z.object({ videoId: z.string().min(1) }) }) })),
})
const videoList = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      snippet: z.object({
        publishedAt: z.string(),
        title: z.string(),
        description: z.string().nullish(),
        // `none` once a stream or premiere is over, and for every plain upload.
        liveBroadcastContent: z.string(),
        thumbnails: z.object({ shortsAspectRatio: image, maxres: image, standard: image, high: image }).nullish(),
      }),
      contentDetails: z.object({ duration: z.string().nullish() }),
      status: z.object({ privacyStatus: z.string(), uploadStatus: z.string(), containsSyntheticMedia: z.boolean().nullish() }),
      statistics: z.object({ viewCount: count, likeCount: count, commentCount: count }).nullish(),
    }),
  ),
})

/** An ISO 8601 duration, such as PT1M5S or P1DT2H, in milliseconds. */
export function durationMs(iso: string) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso)
  if (!m) return null
  const [days, hours, minutes, seconds] = m.slice(1).map((n) => Number(n ?? 0))
  return ((days * 24 + hours) * 60 + minutes) * 60_000 + seconds * 1000
}

const COVER_TTL_MS = 6 * 60 * 60_000
/** The most one list call returns. */
const PAGE = 50
// shortcut: only a channel's newest 500 uploads, because every channel shares the Google project's 10,000 units a day and
// each page costs 2. Raise it with a bigger quota.
const MAX_VIDEOS = 500

/** One page of the channel's public videos, newest first. `cursor` is the previous page's `next`: the uploads playlist
 *  and Google's page token. */
export async function youtubeListPosts(accessToken: string, cursor: string | null, now = new Date()): Promise<PostPage> {
  const [uploads, pageToken] = cursor ? cursor.split(' ') : [(await ownChannel(accessToken))?.contentDetails.relatedPlaylists.uploads]
  if (!uploads) return { posts: [], next: null }
  let page: z.infer<typeof uploadList>
  try {
    page = await read(
      accessToken,
      urlOf('data', '/youtube/v3/playlistItems', { part: 'snippet', playlistId: uploads, maxResults: String(PAGE), ...(pageToken ? { pageToken } : {}) }),
      uploadList,
    )
  } catch (error) {
    // A channel that never uploaded has an uploads playlist id with nothing behind it.
    if (error instanceof PlatformError && error.detail.code === 'playlistNotFound') return { posts: [], next: null }
    throw error
  }
  const last = page.items.at(-1)?.snippet.position ?? MAX_VIDEOS
  const next = page.nextPageToken && last + 1 < MAX_VIDEOS ? `${uploads} ${page.nextPageToken}` : null
  const ids = page.items.map((i) => i.snippet.resourceId.videoId)
  if (!ids.length) return { posts: [], next }

  const [{ items }, shares] = await Promise.all([
    read(accessToken, urlOf('data', '/youtube/v3/videos', { part: 'snippet,contentDetails,status,statistics', id: ids.join(',') }), videoList),
    videoShares(accessToken, ids, now),
  ])
  const live = items.filter((v) => v.status.privacyStatus === 'public' && v.status.uploadStatus === 'processed' && v.snippet.liveBroadcastContent === 'none')
  return {
    next,
    posts: live.map(({ id, snippet: s, contentDetails, status, statistics }): PlatformPost => {
      const cover = s.thumbnails?.shortsAspectRatio ?? s.thumbnails?.maxres ?? s.thumbnails?.standard ?? s.thumbnails?.high
      return {
        platformPostId: id,
        permalink: `https://www.youtube.com/watch?v=${id}`,
        mediaType: 'video',
        surface: null,
        title: s.title || null,
        caption: s.description || null,
        durationMs: contentDetails.duration ? durationMs(contentDetails.duration) : null,
        width: null,
        height: null,
        embedUrl: `https://www.youtube.com/embed/${id}`,
        isAiGenerated: status.containsSyntheticMedia ?? null,
        postedAt: new Date(s.publishedAt),
        cover: cover ? { url: cover.url, expiresAt: new Date(now.getTime() + COVER_TTL_MS) } : null,
        metrics: {
          viewCount: statistics?.viewCount ?? null,
          likeCount: statistics?.likeCount ?? null,
          commentCount: statistics?.commentCount ?? null,
          shareCount: shares.get(id) ?? null,
          saveCount: null,
          reach: null,
          instagramViewCount: null,
          instagramLikeCount: null,
          instagramCommentCount: null,
          facebookViewCount: null,
        },
      }
    }),
  }
}

const day = (date: Date) => date.toISOString().slice(0, 10)
/** The month YouTube opened, so a report covers a video's whole life. */
const YOUTUBE_EPOCH = '2005-02-01'
const report = z.object({ rows: z.array(z.tuple([z.string(), z.number(), z.number()])).default([]) })

/** Each video's lifetime shares. YouTube Analytics runs two to three days behind, so a new video has none yet, and shares
 *  never hold up a sync: without the report, every count but this one is still right. */
async function videoShares(accessToken: string, ids: string[], now: Date) {
  const url = urlOf('analytics', '/v2/reports', {
    ids: 'channel==MINE',
    startDate: YOUTUBE_EPOCH,
    endDate: day(now),
    dimensions: 'video',
    metrics: 'views,shares',
    filters: `video==${ids.join(',')}`,
    // A report by video needs both.
    sort: '-views',
    maxResults: String(PAGE),
  })
  try {
    const { rows } = await read(accessToken, url, report)
    return new Map(rows.map(([id, , shares]) => [id, shares]))
  } catch (error) {
    if (!(error instanceof PlatformError)) throw error
    console.warn('No YouTube shares this sync', { kind: error.kind, code: error.detail.code })
    return new Map<string, number>()
  }
}

// Posting: a resumable upload. https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol

export type YoutubeVideo = { title: string; description: string; privacyStatus: string; madeForKids: boolean }
type UploadFile = { sizeBytes: number; contentType: string }

/** Opens an upload and returns its URL. The video exists only once Google has its last byte. */
export async function youtubeStartUpload(accessToken: string, video: YoutubeVideo, file: UploadFile): Promise<string> {
  const answer = await send(urlOf('data', '/upload/youtube/v3/videos', { uploadType: 'resumable', part: 'snippet,status' }), {
    method: 'POST',
    headers: {
      ...bearer(accessToken),
      'content-type': 'application/json; charset=UTF-8',
      'x-upload-content-length': String(file.sizeBytes),
      'x-upload-content-type': file.contentType,
    },
    body: JSON.stringify({
      snippet: { title: video.title, description: video.description },
      status: { privacyStatus: video.privacyStatus, selfDeclaredMadeForKids: video.madeForKids },
    }),
  })
  const session = answer.headers.get('location')
  if (answer.status !== 200 || !session) throw refusal(answer)
  return session
}

const uploaded = z.object({ id: z.string().min(1) })

/**
 * Sends the file's bytes up to `end`, from wherever Google has it, so a retry goes on where the last try stopped and never
 * makes a second video. Returns the video's id once Google has the whole file. `read` gives the bytes [offset, end).
 */
export async function youtubeUploadUntil(
  accessToken: string,
  session: string,
  { sizeBytes }: Pick<UploadFile, 'sizeBytes'>,
  end: number,
  read: (offset: number) => Promise<ArrayBuffer>,
): Promise<string | null> {
  const put = async (range: string, body?: ArrayBuffer) => {
    const answer = await send(session, {
      method: 'PUT',
      headers: { ...bearer(accessToken), 'content-range': `bytes ${range}/${sizeBytes}` },
      body,
      // 308 is Google's "send me more", not a redirect.
      redirect: 'manual',
    })
    if (answer.status === 308) {
      const last = answer.headers.get('range')?.split('-')[1]
      return { videoId: null, received: last ? Number(last) + 1 : 0 }
    }
    const video = answer.status === 200 || answer.status === 201 ? uploaded.safeParse(answer.body) : null
    if (video?.success) return { videoId: video.data.id, received: sizeBytes }
    // An upload Google no longer knows may have become a video, so this one carries no reason that would say it didn't.
    if (answer.status === 404) throw new PlatformError('bad_response', { httpStatus: 404 })
    throw refusal(answer)
  }
  let state = await put('*')
  if (!state.videoId && state.received < end) state = await put(`${state.received}-${end - 1}`, await read(state.received))
  // Google may keep less than it was sent: the retry sends the rest.
  if (!state.videoId && (state.received < end || end === sizeBytes)) throw new PlatformError('transient')
  return state.videoId
}

const statusList = z.object({
  items: z
    .array(z.object({ status: z.object({ uploadStatus: z.string(), failureReason: z.string().optional(), rejectionReason: z.string().optional() }) }))
    .default([]),
})

/** How far YouTube is with a video: `processed` once people can watch it. Null while YouTube doesn't list it yet. */
export async function youtubeVideoStatus(accessToken: string, videoId: string) {
  const { items } = await read(accessToken, urlOf('data', '/youtube/v3/videos', { part: 'status', id: videoId }), statusList)
  return items[0]?.status ?? null
}

export async function youtubeSetThumbnail(accessToken: string, videoId: string, jpeg: ArrayBuffer): Promise<void> {
  const answer = await send(urlOf('data', '/upload/youtube/v3/thumbnails/set', { videoId }), {
    method: 'POST',
    headers: { ...bearer(accessToken), 'content-type': 'image/jpeg' },
    body: jpeg,
  })
  if (answer.status !== 200) throw refusal(answer)
}
