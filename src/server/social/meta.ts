// Instagram accounts and Facebook Pages through Facebook Login for Business (Instagram API with Unified Login).
// Each card has its own login configuration (config_id) in the Glendy Meta app; both return a system user
// access token that never expires and covers every asset the user shared.
// Never log request URLs: they carry the app secret and the access token.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { PlatformError, type Grant, type PlatformProfile } from './types'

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

const page = <T extends z.ZodTypeAny>(item: T) => z.object({ data: z.array(item) })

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

/** Every Instagram professional account the user shared with this login. */
export async function metaInstagramAccounts(accessToken: string): Promise<PlatformProfile[]> {
  const shared = await graph('/me/assigned_instagram_accounts', { fields: 'id', access_token: accessToken }, page(z.object({ id: z.string() })))
  return Promise.all(
    shared.data.map(async ({ id }) => {
      const a = await graph(`/${id}`, { fields: IG_FIELDS, access_token: accessToken }, igAccount)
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
    }),
  )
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

/** Every Facebook Page the user shared with this login. */
export async function metaPages(accessToken: string): Promise<PlatformProfile[]> {
  const pages = await graph('/me/accounts', { fields: PAGE_FIELDS, access_token: accessToken }, page(fbPage))
  return pages.data.map((p) => ({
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
  }))
}
