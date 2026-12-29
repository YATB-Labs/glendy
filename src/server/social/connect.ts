// Connecting a social account (docs/design/creator-profile-onboarding.md 4.2): the operations behind every
// connect client. No Request, cookies or redirects here; the browser adapter is connect-flow.ts.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { CONNECT_FEATURES, type ConnectError, type ConnectFeature } from '#/lib/connect'
import { ownedBrand, requireBrand } from '#/server/brands'
import type { ActorVia } from '#/server/carousel/carousels'
import { and, eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { accountSync, OAUTH_RETURN_TOS } from '#/server/db/schema'
import { flagEnabledForUser, flagOverride } from '#/server/feature-flags'
import { storeAvatar } from '#/server/sync/avatars'
import { consumeOAuthState, createOAuthState, finishConnect, listLiveConnections, type ReturnTo } from './connections'
import { captureServerException, captureUserEvent } from '#/server/posthog'
import { commentAutoReplyEnabled, commentAutoReplyEnabledForUser } from '#/server/replies/flag'
import { confirmRepliesSubscription } from '#/server/replies/subscription'
import { availableCombos, availableFeatures, BASE_SCOPES, comboAvailable, defaultCombo, hasFeature, neededScopes } from './features'
import { metaAuthorizeUrl, metaConfigured, metaExchangeCode, metaInstagramAccounts, metaPages } from './meta'
import { tiktokAuthorizeUrl, tiktokConfigured, tiktokDirectPostAudited, tiktokExchangeCode, tiktokProfile } from './tiktok'
import { PlatformError, type Grant, type PlatformProfile, type SocialAccountId } from './types'
import { YOUTUBE_ANALYTICS_SCOPE, youtubeAuthorizeUrl, youtubeConfigured, youtubeExchangeCode, youtubeProfile } from './youtube'

/** What connecting needs from a platform that sends an authorization code back to a callback URL. */
type CodeFlowClient = {
  configured: () => boolean
  authorizeUrl: (state: string, redirectUri: string, features: readonly ConnectFeature[]) => URL
  /** The tokens, and the scopes they carry within `requested`. */
  exchangeCode: (code: string, redirectUri: string, requested: readonly string[]) => Promise<Grant>
  /** The accounts this grant covers, read within its scopes. TikTok and YouTube are always one; a Meta login can share several. */
  accounts: (accessToken: string, scopes: readonly string[]) => Promise<PlatformProfile[]>
}

export const CODE_FLOW = {
  tiktok: {
    configured: tiktokConfigured,
    authorizeUrl: (state, redirectUri, features) => tiktokAuthorizeUrl(state, redirectUri, neededScopes('tiktok', features)),
    // TikTok reports the token's own scopes.
    exchangeCode: async (code, redirectUri, requested) => {
      const grant = await tiktokExchangeCode(code, redirectUri)
      return { ...grant, scopes: grant.scopes.filter((s) => requested.includes(s)) }
    },
    accounts: async (token, scopes) => [await tiktokProfile(token, scopes)],
  },
  instagram: {
    configured: metaConfigured,
    authorizeUrl: (state, redirectUri, features) => metaAuthorizeUrl('instagram', state, redirectUri, features),
    exchangeCode: metaExchangeCode,
    accounts: metaInstagramAccounts,
  },
  facebook: {
    configured: metaConfigured,
    authorizeUrl: (state, redirectUri, features) => metaAuthorizeUrl('facebook', state, redirectUri, features),
    exchangeCode: metaExchangeCode,
    accounts: metaPages,
  },
  youtube: {
    configured: youtubeConfigured,
    authorizeUrl: (state, redirectUri, features) => youtubeAuthorizeUrl(state, redirectUri, [...neededScopes('youtube', features), YOUTUBE_ANALYTICS_SCOPE]),
    exchangeCode: async (code, redirectUri, requested) => {
      const grant = await youtubeExchangeCode(code, redirectUri)
      return { ...grant, scopes: grant.scopes.filter((s) => s === YOUTUBE_ANALYTICS_SCOPE || requested.includes(s)) }
    },
    // The one channel the person picked. A Google account may have none.
    accounts: async (token) => {
      const channel = await youtubeProfile(token)
      return channel ? [channel] : []
    },
  },
} satisfies Record<string, CodeFlowClient>

export const CODE_FLOW_PLATFORMS = Object.keys(CODE_FLOW) as [CodeFlowPlatform, ...CodeFlowPlatform[]]
export type CodeFlowPlatform = keyof typeof CODE_FLOW

/** Whether the user may connect a YouTube channel: the Google client may be there only for sign-in, so its keys don't say. */
export const youtubeEnabledForUser = (userId: string) => flagEnabledForUser('youtubeConnect', userId)

/** The platforms whose app credentials are set. A platform without them has no connect card. */
const connectablePlatforms = (youtubeEnabled: boolean) =>
  CODE_FLOW_PLATFORMS.filter((p) => CODE_FLOW[p].configured() && (p !== 'youtube' || youtubeEnabled))

/**
 * Each connectable platform with the selections a connect to it can ask for now, for the picker. The picker ships with
 * comment auto-replies: while COMMENT_AUTO_REPLY_ENABLED is off, each platform offers only its default selection, so a
 * card is the one "+ Add …" button it was and an account row has no Change access.
 */
export const connectOptions = (repliesEnabled = commentAutoReplyEnabled(), youtubeEnabled = flagOverride('youtubeConnect')) =>
  connectablePlatforms(youtubeEnabled).map((platform) => {
    const initial = defaultCombo(platform)
    return { platform, combos: repliesEnabled ? availableCombos(platform, true) : initial ? [initial] : [], initial }
  })

/** Onboarding's connect step: the actor's active brand, what it can connect and ask for, and what is connected so far.
 *  `replies` is in Instagram's options only while the actor has comment auto-replies. */
export async function connectStep(actor: Actor) {
  const brand = await ownedBrand(actor)
  if (!brand) return { ok: false as const, error: 'no_brand' as const }
  const [repliesEnabled, youtubeEnabled, connections] = await Promise.all([
    commentAutoReplyEnabledForUser(actor.userId),
    youtubeEnabledForUser(actor.userId),
    listLiveConnections(brand.id),
  ])
  return {
    ok: true as const,
    brand: { id: brand.id, name: brand.name },
    options: connectOptions(repliesEnabled, youtubeEnabled),
    connections,
    /** TikTok hasn't audited this deployment's app, so it can post only to private accounts. */
    tiktokPrivateOnly: !tiktokDirectPostAudited(),
  }
}

/** The callback URL registered with each platform. Every client sends the user back to the same one. */
export const redirectUri = (platform: CodeFlowPlatform) =>
  new URL(`/api/auth/${platform}/callback`, env.BETTER_AUTH_URL).toString()

/** `via` is what the user acted through. Without it, the web app. */
export type Actor = { userId: string; via?: ActorVia }

export const startConnectInput = z.object({
  platform: z.enum(CODE_FLOW_PLATFORMS),
  brandId: z.string().min(1),
  returnTo: z.enum(OAUTH_RETURN_TOS).default('onboarding'),
  /** What glendy may do with the account: any non-empty selection the platform offers now (availableCombos). Without
   *  it, viewing and posting (defaultCombo). */
  features: z.array(z.enum(CONNECT_FEATURES)).min(1).max(CONNECT_FEATURES.length).optional(),
})

/** Opens a connect attempt that asks for exactly the features picked, never more. The client sends the user to
 *  `authorizeUrl`; the platform returns them to the callback with the attempt's `state`, which `completeConnect` takes.
 *  A selection the platform can't ask for now (an Instagram one without its configuration, posting with
 *  TIKTOK_PUBLISH_ENABLED off, replies with COMMENT_AUTO_REPLY_ENABLED off), or YouTube with its flag off, is `not_found`, as if it didn't exist. */
export async function startConnect(
  actor: Actor,
  input: z.input<typeof startConnectInput>,
): Promise<{ ok: true; authorizeUrl: string } | { ok: false; error: 'not_found' | 'rate_limited' }> {
  const { features: picked, ...attempt } = startConnectInput.parse(input)
  const client: CodeFlowClient = CODE_FLOW[attempt.platform]
  if (!client.configured()) return { ok: false, error: 'not_found' }
  if (attempt.platform === 'youtube' && !(await youtubeEnabledForUser(actor.userId))) return { ok: false, error: 'not_found' }
  const repliesEnabled = await commentAutoReplyEnabledForUser(actor.userId)
  // The callback would land on /replies, which doesn't exist while the flag is off.
  if (attempt.returnTo === 'replies' && !repliesEnabled) return { ok: false, error: 'not_found' }
  const features = picked ? [...new Set(picked)] : defaultCombo(attempt.platform)
  if (!features || !comboAvailable(attempt.platform, features, repliesEnabled)) return { ok: false, error: 'not_found' }
  if (!(await requireBrand(actor.userId, attempt.brandId))) return { ok: false, error: 'not_found' }
  const { success } = await env.AUTH_LIMITER.limit({ key: `${actor.userId}:connect:${attempt.platform}` })
  if (!success) return { ok: false, error: 'rate_limited' }
  const state = await createOAuthState({ userId: actor.userId, ...attempt, features })
  return { ok: true, authorizeUrl: client.authorizeUrl(state, redirectUri(attempt.platform), features).toString() }
}

export const completeConnectInput = z.object({
  platform: z.enum(CODE_FLOW_PLATFORMS),
  state: z.string(),
  code: z.string().optional(),
  /** The platform's own error code, when the user cancelled or the platform refused. */
  error: z.string().optional(),
})

export type ConnectedAccount = { accountId: SocialAccountId; name: string; outcome: 'connected' | 'already_connected' }
export type CompleteConnectResult =
  | { ok: true; returnTo: ReturnTo; accounts: ConnectedAccount[]; missing: ConnectFeature[]; on: ConnectFeature[] }
  | { ok: false; returnTo: ReturnTo; error: ConnectError }

function errorFor(error: unknown): ConnectError {
  if (!(error instanceof PlatformError)) return 'unknown'
  if (error.kind === 'transient' || error.kind === 'rate_limited') return 'platform_unavailable'
  if (error.kind === 'scope_missing') return 'missing_scope'
  return 'unknown'
}

/** Imports the profile and every post in the background. The connection is already saved, so a failure here
 *  is logged and the account still counts as connected. It always starts fresh (the grant may have new scopes), so a sync
 *  already running for the account is marked `superseded` first, keeping the one-running-sync-per-account index. */
export async function startSync(accountId: SocialAccountId) {
  const id = `sync-${crypto.randomUUID()}`
  const now = new Date()
  try {
    await db.batch([
      db
        .update(accountSync)
        .set({ status: 'failed', error: 'superseded', finishedAt: now })
        .where(and(eq(accountSync.socialAccountId, accountId), eq(accountSync.status, 'running'))),
      db.insert(accountSync).values({ id, socialAccountId: accountId, trigger: 'connect', status: 'running', startedAt: now }),
    ])
  } catch (error) {
    console.error('Could not record the account sync', String(error))
    captureServerException(error, 'worker')
    return
  }
  try {
    await env.ACCOUNT_SYNC.create({ id, params: { accountId } })
  } catch (error) {
    console.error('Could not start the account sync', String(error))
    captureServerException(error, 'worker')
    await db
      .update(accountSync)
      .set({ status: 'failed', error: 'start_failed', finishedAt: new Date() })
      .where(eq(accountSync.id, id))
      .catch(() => {})
  }
}

/** Finishes a connect attempt: exchanges the code and saves every account the grant covers to the brand the
 *  attempt was started for. The state is single use, so a retried callback returns `expired`. */
export async function completeConnect(
  actor: Actor,
  input: z.infer<typeof completeConnectInput>,
): Promise<CompleteConnectResult> {
  const { platform } = input
  const client: CodeFlowClient = CODE_FLOW[platform]
  const row = await consumeOAuthState(input.state)
  // A missing, expired or replayed state, or one started by another user.
  if (!row || row.userId !== actor.userId || row.platform !== platform) {
    return { ok: false, returnTo: 'onboarding', error: 'expired' }
  }
  const fail = (error: ConnectError) => ({ ok: false as const, returnTo: row.returnTo, error })
  if (input.error) return fail(input.error === 'access_denied' ? 'denied' : 'unknown')
  if (!input.code) return fail('unknown')
  // They may have left the brand, or been removed, since the start.
  if (!(await requireBrand(actor.userId, row.brandId))) return fail('expired')

  const repliesEnabled = await commentAutoReplyEnabledForUser(actor.userId)
  // Checked again: a feature turned off since the start (COMMENT_AUTO_REPLY_ENABLED) is dropped, and its scopes with it,
  // so the grant only ever narrows. A state with no features was started before they were recorded, when every connect
  // asked for viewing and posting.
  const offered = availableFeatures(platform, repliesEnabled)
  const features = (row.features.length ? row.features : (['view', 'publish'] as const)).filter((f) => offered.includes(f))
  if (features.length === 0) return fail('unknown')
  try {
    const grant = await client.exchangeCode(input.code, redirectUri(platform), neededScopes(platform, features))
    // People can untick permissions on the consent screen. What identifies the account is required; a picked feature
    // that wasn't granted shows on the account instead.
    if (!BASE_SCOPES[platform].every((scope) => grant.scopes.includes(scope))) return fail('missing_scope')
    const profiles = await client.accounts(grant.tokens.accessToken, grant.scopes)
    if (profiles.length === 0) return fail('no_accounts')
    const accounts: ConnectedAccount[] = []
    const turnedOn = new Set<ConnectFeature>()
    for (const profile of profiles) {
      const saved = await finishConnect({ userId: actor.userId, brandId: row.brandId, platform, profile, grant, features, repliesEnabled })
      if (saved.outcome === 'connected') captureUserEvent(actor.userId, { event: 'social_account_connected', properties: { platform, during_onboarding: row.returnTo === 'onboarding' } })
      for (const f of saved.turnedOn) turnedOn.add(f)
      await storeAvatar(saved.accountId, profile.avatarUrl)
      await startSync(saved.accountId)
      // A failure leaves the marker set and the account connected; /replies offers Try again.
      if (platform === 'instagram' && hasFeature('instagram', 'replies', grant.scopes)) await confirmRepliesSubscription(saved.connectionId).catch(() => false)
      accounts.push({ accountId: saved.accountId, outcome: saved.outcome, name: profile.handle ?? profile.displayName ?? '' })
    }
    // A picked feature the person unticked on the consent screen, so the page they return to can say so. Only with the
    // picker on: with it off, the return is as before.
    const missing = repliesEnabled ? offered.filter((f) => features.includes(f) && !hasFeature(platform, f, grant.scopes)) : []
    // And what it turned on, for a reconnect of an account the brand has (a first connect turns on all it got).
    const on = repliesEnabled ? offered.filter((f) => turnedOn.has(f)) : []
    return { ok: true, returnTo: row.returnTo, accounts, missing, on }
  } catch (caught) {
    // Structured fields only: detail.message is Meta's own words, never logged.
    const detail =
      caught instanceof PlatformError
        ? { kind: caught.kind, code: caught.detail.code, subcode: caught.detail.subcode, logId: caught.detail.logId }
        : String(caught)
    console.error(`${platform} connect failed`, detail)
    captureServerException(caught, 'worker')
    return fail(errorFor(caught))
  }
}
