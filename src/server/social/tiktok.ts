// TikTok Login Kit (web) and Display API. Endpoints: docs/design/creator-profile-onboarding.md 4.1.
// Never log request URLs or bodies: they carry the client secret and tokens.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { PlatformError, type Grant, type PlatformProfile, type TokenSet } from './types'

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

async function tokenRequest(form: Record<string, string>): Promise<Grant> {
  let response: Response
  try {
    response = await fetch(new URL('/v2/oauth/token/', env.TIKTOK_API_ORIGIN), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, ...form }),
    })
  } catch {
    throw new PlatformError('transient')
  }
  if (response.status >= 500) throw new PlatformError('transient')
  const body: unknown = await response.json().catch(() => null)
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

const PROFILE_FIELDS = 'open_id,union_id,username,display_name,avatar_url,follower_count'
const userInfo = z.object({
  data: z.object({
    user: z.object({
      open_id: z.string().min(1),
      union_id: z.string().min(1),
      username: z.string().nullish(),
      display_name: z.string().nullish(),
      avatar_url: z.string().nullish(),
      follower_count: z.number().nullish(),
    }),
  }),
})
const apiError = z.object({ error: z.object({ code: z.string(), log_id: z.string().optional() }) })

const API_ERROR_KINDS: Record<string, PlatformError['kind']> = {
  access_token_invalid: 'auth_invalid',
  scope_not_authorized: 'scope_missing',
  rate_limit_exceeded: 'rate_limited',
}

export async function tiktokProfile(accessToken: string): Promise<PlatformProfile> {
  let response: Response
  try {
    response = await fetch(new URL(`/v2/user/info/?fields=${PROFILE_FIELDS}`, env.TIKTOK_API_ORIGIN), {
      headers: { authorization: `Bearer ${accessToken}` },
    })
  } catch {
    throw new PlatformError('transient')
  }
  if (response.status >= 500) throw new PlatformError('transient')
  const body: unknown = await response.json().catch(() => null)
  const ok = userInfo.safeParse(body)
  if (ok.success) {
    const u = ok.data.data.user
    return {
      platformAccountId: u.union_id,
      appUserId: u.open_id,
      handle: u.username ?? null,
      displayName: u.display_name ?? null,
      avatarUrl: u.avatar_url ?? null,
      followerCount: u.follower_count ?? null,
    }
  }
  const error = apiError.safeParse(body)
  const kind = (error.success && API_ERROR_KINDS[error.data.error.code]) || 'bad_response'
  throw new PlatformError(kind, error.success ? { code: error.data.error.code, logId: error.data.error.log_id } : {})
}
