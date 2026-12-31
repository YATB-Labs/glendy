// The browser adapter for connecting accounts: the /api/auth/{platform} start and callback routes. It resolves
// the signed-in user, parses the query, calls the operations in connect.ts and turns their results into
// redirects. A headless client calls those operations directly.
import type { ReturnTo } from './connections'
import { completeConnect, startConnect, startConnectInput, type CodeFlowPlatform } from './connect'
import { verifiedUser } from '#/server/session'
import { startReconnect } from './accounts'

const RETURN_PATH: Record<ReturnTo, string> = {
  onboarding: '/onboarding/connect',
  // The posts and settings screens arrive in later phases.
  app: '/accounts',
  settings: '/accounts',
  replies: '/replies',
  publish: '/calendar',
}

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })
const notFound = () => new Response('Not found', { status: 404 })
const back = (platform: CodeFlowPlatform, returnTo: ReturnTo, params: Record<string, string>) =>
  redirect(`${RETURN_PATH[returnTo]}?${new URLSearchParams({ platform, ...params })}`)

export async function startConnectRoute(platform: CodeFlowPlatform, request: Request) {
  const user = await verifiedUser({ fresh: true })
  if (!user) return redirect('/login')
  const query = new URL(request.url).searchParams
  // The picker sends picked=1, so a selection with nothing ticked is refused rather than read as "no selection".
  const features = query.getAll('feature')
  if (query.has('picked') && features.length === 0) return notFound()
  const input = startConnectInput.safeParse({
    platform,
    brandId: query.get('brand'),
    returnTo: query.get('return') ?? undefined,
    features: features.length ? features : undefined,
  })
  if (!input.success) return notFound()
  // ?connection= reconnects one of the brand's connections, through its own platform's flow.
  const connectionId = query.get('connection')
  const result = connectionId
    ? await startReconnect({ userId: user.id }, { ...input.data, connectionId })
    : await startConnect({ userId: user.id }, input.data)
  if (result.ok) return redirect(result.authorizeUrl)
  return result.error === 'rate_limited' ? back(platform, input.data.returnTo, { error: 'rate_limited' }) : notFound()
}

export async function finishConnectRoute(platform: CodeFlowPlatform, request: Request) {
  const user = await verifiedUser({ fresh: true })
  if (!user) return back(platform, 'onboarding', { error: 'expired' })
  const query = new URL(request.url).searchParams
  const result = await completeConnect(
    { userId: user.id },
    {
      platform,
      state: query.get('state') ?? '',
      code: query.get('code') ?? undefined,
      error: query.get('error') ?? undefined,
    },
  )
  if (!result.ok) return back(platform, result.returnTo, { error: result.error })
  const names = (outcome: 'connected' | 'already_connected') =>
    result.accounts.filter((a) => a.outcome === outcome).map((a) => a.name)
  const added = names('connected')
  return back(platform, result.returnTo, {
    ...(added.length ? { connected: added.join(',') } : { error: 'already_connected', handle: names('already_connected').join(',') }),
    ...(result.missing.length ? { missing: result.missing.join(',') } : {}),
    ...(result.on.length && !added.length ? { on: result.on.join(',') } : {}),
  })
}
