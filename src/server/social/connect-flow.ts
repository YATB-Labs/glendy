// The OAuth start and callback routes (docs/design/creator-profile-onboarding.md 4.2, code flow).
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import type { ConnectError } from '#/lib/connect'
import { requireBrand } from '#/server/brands'
import { OAUTH_RETURN_TOS } from '#/server/db/schema'
import { verifiedUser } from '#/server/session'
import { consumeOAuthState, createOAuthState, finishConnect, type ReturnTo } from './connections'
import { TIKTOK_SCOPES, tiktokAuthorizeUrl, tiktokConfigured, tiktokExchangeCode, tiktokProfile } from './tiktok'
import { PlatformError, type SocialAccountId } from './types'

const RETURN_PATH: Record<ReturnTo, string> = {
  onboarding: '/onboarding/connect',
  // The posts and settings screens arrive in later phases.
  app: '/app',
  settings: '/app',
}

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } })
}
const back = (returnTo: ReturnTo, params: Record<string, string>) =>
  redirect(`${RETURN_PATH[returnTo]}?${new URLSearchParams({ platform: 'tiktok', ...params })}`)
const notFound = () => new Response('Not found', { status: 404 })
const tiktokRedirectUri = () => new URL('/api/auth/tiktok/callback', env.BETTER_AUTH_URL).toString()

const startParams = z.object({ brand: z.string().min(1), return: z.enum(OAUTH_RETURN_TOS).default('onboarding') })

export async function startTiktokConnect(request: Request) {
  if (!tiktokConfigured()) return notFound()
  const user = await verifiedUser({ fresh: true })
  if (!user) return redirect('/login')
  const params = startParams.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!params.success) return notFound()
  const { brand: brandId, return: returnTo } = params.data
  if (!(await requireBrand(user.id, brandId))) return notFound()
  const { success } = await env.AUTH_LIMITER.limit({ key: `${user.id}:connect:tiktok` })
  if (!success) return back(returnTo, { error: 'rate_limited' })
  const state = await createOAuthState({ userId: user.id, brandId, platform: 'tiktok', returnTo })
  return redirect(tiktokAuthorizeUrl(state, tiktokRedirectUri()).toString())
}

const grantedAll = (scopes: string[]) => TIKTOK_SCOPES.every((scope) => scopes.includes(scope))

function errorFor(error: unknown): ConnectError {
  if (!(error instanceof PlatformError)) return 'unknown'
  if (error.kind === 'transient' || error.kind === 'rate_limited') return 'platform_unavailable'
  if (error.kind === 'scope_missing') return 'missing_scope'
  return 'unknown'
}

/** Imports the profile and every post in the background. The connection is already saved, so a failure here
 *  is logged and the user still sees the account as connected. */
async function startSync(accountId: SocialAccountId) {
  try {
    await env.ACCOUNT_SYNC.create({ params: { accountId } })
  } catch (error) {
    console.error('Could not start the account sync', String(error))
  }
}

export async function finishTiktokConnect(request: Request) {
  const query = new URL(request.url).searchParams
  const row = await consumeOAuthState(query.get('state') ?? '')
  const user = await verifiedUser({ fresh: true })
  // A missing, expired or replayed state, or one started by another signed-in user.
  if (!row || !user || row.userId !== user.id || row.platform !== 'tiktok') {
    return back('onboarding', { error: 'expired' })
  }
  const error = query.get('error')
  if (error) return back(row.returnTo, { error: error === 'access_denied' ? 'denied' : 'unknown' })
  const code = query.get('code')
  if (!code) return back(row.returnTo, { error: 'unknown' })
  // TikTok lets the user untick permissions on the consent screen.
  if (!grantedAll((query.get('scopes') ?? '').split(','))) return back(row.returnTo, { error: 'missing_scope' })

  try {
    const grant = await tiktokExchangeCode(code, tiktokRedirectUri())
    if (!grantedAll(grant.scopes)) return back(row.returnTo, { error: 'missing_scope' })
    const profile = await tiktokProfile(grant.tokens.accessToken)
    const { outcome, accountId } = await finishConnect({
      userId: user.id,
      brandId: row.brandId,
      platform: 'tiktok',
      profile,
      grant,
    })
    await startSync(accountId)
    const handle = profile.handle ?? profile.displayName ?? ''
    return back(row.returnTo, outcome === 'connected' ? { connected: handle } : { error: 'already_connected', handle })
  } catch (caught) {
    const detail = caught instanceof PlatformError ? { kind: caught.kind, ...caught.detail } : String(caught)
    console.error('TikTok connect failed', detail)
    return back(row.returnTo, { error: errorFor(caught) })
  }
}
