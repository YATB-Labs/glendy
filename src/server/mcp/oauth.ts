// Remote MCP OAuth 2.1 authorization server operations (RFC 9728, RFC 8414, RFC 7591, RFC 7636 PKCE S256,
// RFC 8707 resource indicators, RFC 7009 revocation, RFC 9207 issuer identification).
// Built on D1 + Better Auth verified browser sessions with zero extra dependencies.
import { env } from 'cloudflare:workers'
import { and, desc, eq, gt, isNotNull, isNull, lt, notInArray, or } from 'drizzle-orm'
import { z } from 'zod'
import { knownClient, type McpClientInfo } from '#/lib/agent-actor'
import { isAllowedRedirectUri, redirectHostLabel, redirectMatches } from '#/lib/oauth-redirect'
import { siteConfig } from '#/lib/site'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { mcpOauthClient, mcpOauthCode, mcpOauthGrant, profile, user } from '#/server/db/schema'
import { captureUserEvent } from '#/server/posthog'

type Actor = { userId: string }

export type McpActor = {
  userId: string
  via: 'mcp'
  runId: string
  grantId: string
  /** The brand this agent works in when a call names none. */
  activeBrandId?: string | null
  /** The brand a metered call was admitted for. */
  onlyBrandId?: string
  client?: McpClientInfo
}

export const MCP_ACCESS_PREFIX = 'glendy_at_'
export const MCP_REFRESH_PREFIX = 'glendy_rt_'
export const MCP_SCOPE = 'mcp'
const SUPPORTED_SCOPES = new Set(['mcp', 'offline_access'])

const CODE_TTL_MS = 5 * 60_000
const ACCESS_TOKEN_TTL_S = 3600
const REFRESH_TOKEN_TTL_MS = 30 * 86_400_000
const LAST_USED_THROTTLE_MS = 60_000

const CODE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/
const CODE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/

export function mcpOrigin(): string {
  const raw = env.BETTER_AUTH_URL
  if (!raw) throw new Error('BETTER_AUTH_URL is not set')
  return new URL(raw).origin
}

export function mcpResource(): string {
  return `${mcpOrigin()}/api/mcp`
}

export function normalizeResource(raw: string): string | null {
  try {
    const url = new URL(raw)
    if (url.hash || url.search) return null
    const pathname = url.pathname.replace(/\/+$/, '') || '/'
    return `${url.origin}${pathname}`
  } catch {
    return null
  }
}

export function protectedResourceMetadata() {
  const origin = mcpOrigin()
  return {
    resource: `${origin}/api/mcp`,
    authorization_servers: [origin],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: siteConfig.name,
  }
}

export function authorizationServerMetadata() {
  const origin = mcpOrigin()
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [MCP_SCOPE, 'offline_access'],
    authorization_response_iss_parameter_supported: true,
  }
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return new Uint8Array(digest)
}

export async function sha256Hex(value: string): Promise<string> {
  return Array.from(await sha256Bytes(value), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function pkceS256Challenge(verifier: string): Promise<string> {
  return Buffer.from(await sha256Bytes(verifier)).toString('base64url')
}

export function randomSecret(prefix = ''): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return `${prefix}${Buffer.from(bytes).toString('base64url')}`
}

function parseScope(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return MCP_SCOPE
  const tokens = raw.trim().split(/\s+/).filter(Boolean)
  if (tokens.some((s) => !SUPPORTED_SCOPES.has(s))) return null
  return tokens.includes('offline_access') ? `${MCP_SCOPE} offline_access` : MCP_SCOPE
}

export const registerClientInput = z.object({
  client_name: z.string().trim().min(1).max(100).optional(),
  redirect_uris: z.array(z.string().min(1).max(2000)).min(1).max(10),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
})

/** RFC 7591 Dynamic Client Registration for public MCP clients. */
export async function registerOAuthClient(
  raw: unknown,
): Promise<
  | {
      ok: true
      client: {
        client_id: string
        client_id_issued_at: number
        client_name: string
        redirect_uris: string[]
        grant_types: string[]
        response_types: string[]
        token_endpoint_auth_method: 'none'
      }
    }
  | { ok: false; error: 'invalid_redirect_uri' | 'invalid_client_metadata'; description: string }
> {
  const parsed = registerClientInput.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, error: 'invalid_client_metadata', description: 'Invalid client registration metadata.' }
  }
  const { client_name, redirect_uris, grant_types, response_types } = parsed.data
  if (!redirect_uris.every(isAllowedRedirectUri)) {
    return { ok: false, error: 'invalid_redirect_uri', description: 'Every redirect_uri must use https, loopback http, or a safe custom scheme without fragments.' }
  }
  const allowedGrants = new Set(['authorization_code', 'refresh_token'])
  if (grant_types && grant_types.some((g) => !allowedGrants.has(g))) {
    return { ok: false, error: 'invalid_client_metadata', description: 'Unsupported grant_type requested.' }
  }
  const allowedResponses = new Set(['code'])
  if (response_types && response_types.some((r) => !allowedResponses.has(r))) {
    return { ok: false, error: 'invalid_client_metadata', description: 'Unsupported response_type requested.' }
  }

  const id = `mcpc_${crypto.randomUUID().replaceAll('-', '')}`
  const name = client_name || 'MCP client'
  const now = new Date()
  await db.insert(mcpOauthClient).values({ id, name, redirectUris: redirect_uris, createdAt: now })
  return {
    ok: true,
    client: {
      client_id: id,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      client_name: name,
      redirect_uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
  }
}

export const authorizeRequestInput = z.object({
  response_type: z.string().optional(),
  client_id: z.string().optional(),
  redirect_uri: z.string().optional(),
  code_challenge: z.string().optional(),
  code_challenge_method: z.string().optional(),
  scope: z.string().optional(),
  state: z.string().optional(),
  resource: z.string().optional(),
})

export type AuthorizeRequestInput = z.infer<typeof authorizeRequestInput>

export type CheckedAuthorizeRequest = {
  clientId: string
  clientName: string
  redirectUri: string
  redirectHost: string
  codeChallenge: string
  scope: string
  resource: string
  state: string | null
}

function buildCallbackUrl(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v)
  }
  return url.toString()
}

export type AuthorizeError = 'invalid_client' | 'invalid_redirect_uri' | 'invalid_request' | 'unsupported_response_type' | 'invalid_scope' | 'invalid_target' | 'unverified_email'

/**
 * Validates an `/oauth/authorize` query.
 * - Invalid `client_id` or `redirect_uri` NEVER returns a `redirectTo` (prevents open redirects).
 * - Other errors return a `redirectTo` back to the validated `redirect_uri` with RFC 6749 error params and `iss`.
 */
export async function checkAuthorizeRequest(
  input: AuthorizeRequestInput,
): Promise<
  | { ok: true; request: CheckedAuthorizeRequest }
  | { ok: false; error: 'invalid_client' | 'invalid_redirect_uri'; message: string }
  | { ok: false; error: 'invalid_request' | 'unsupported_response_type' | 'invalid_scope' | 'invalid_target'; message: string; redirectTo: string }
> {
  const clientId = input.client_id?.trim() ?? ''
  if (!clientId) return { ok: false, error: 'invalid_client', message: 'Missing client_id.' }
  const client = await db.select().from(mcpOauthClient).where(eq(mcpOauthClient.id, clientId)).get()
  if (!client) return { ok: false, error: 'invalid_client', message: 'Unknown MCP client. Ask your agent to reconnect.' }

  const requestedRedirect = input.redirect_uri?.trim() || (client.redirectUris.length === 1 ? client.redirectUris[0] : '')
  if (!requestedRedirect || !isAllowedRedirectUri(requestedRedirect) || !client.redirectUris.some((reg) => redirectMatches(reg, requestedRedirect))) {
    return { ok: false, error: 'invalid_redirect_uri', message: 'Redirect URL is not registered for this client.' }
  }

  const state = input.state ?? null
  const iss = mcpOrigin()
  const redirectError = (error: 'invalid_request' | 'unsupported_response_type' | 'invalid_scope' | 'invalid_target', message: string) => ({
    ok: false as const,
    error,
    message,
    redirectTo: buildCallbackUrl(requestedRedirect, { error, error_description: message, state, iss }),
  })

  if (input.response_type !== 'code') {
    return redirectError('unsupported_response_type', 'Only response_type=code is supported.')
  }
  if (input.code_challenge_method !== 'S256') {
    return redirectError('invalid_request', 'PKCE code_challenge_method=S256 is required.')
  }
  if (!input.code_challenge || !CODE_CHALLENGE_RE.test(input.code_challenge)) {
    return redirectError('invalid_request', 'Valid PKCE S256 code_challenge is required.')
  }

  const canonicalResource = mcpResource()
  if (input.resource) {
    const normalized = normalizeResource(input.resource)
    if (!normalized || normalized !== canonicalResource) {
      return redirectError('invalid_target', 'Resource does not match this MCP server.')
    }
  }

  const scope = parseScope(input.scope)
  if (!scope) {
    return redirectError('invalid_scope', 'Requested scope is not supported.')
  }

  return {
    ok: true,
    request: {
      clientId: client.id,
      clientName: client.name,
      redirectUri: requestedRedirect,
      redirectHost: redirectHostLabel(requestedRedirect),
      codeChallenge: input.code_challenge,
      scope,
      resource: canonicalResource,
      state,
    },
  }
}

/** Issues a single-use 5-minute authorization code after the verified user clicks Allow. */
export async function approveAuthorization(
  actor: Actor,
  input: AuthorizeRequestInput,
  now = new Date(),
): Promise<{ ok: true; redirectTo: string } | { ok: false; error: AuthorizeError; message: string; redirectTo?: string }> {
  const checked = await checkAuthorizeRequest(input)
  if (!checked.ok) return checked
  const { request } = checked

  const owner = await db.select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, actor.userId)).get()
  if (!owner?.emailVerified) {
    return { ok: false, error: 'unverified_email', message: 'Verify your email before connecting an agent.' }
  }

  const code = randomSecret()
  const codeHash = await sha256Hex(code)
  await db.insert(mcpOauthCode).values({
    codeHash,
    clientId: request.clientId,
    userId: actor.userId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    scope: request.scope,
    resource: request.resource,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
    createdAt: now,
  })
  captureUserEvent(actor.userId, { event: 'mcp_client_authorized', properties: { client_name: knownClient(request.clientName)?.id ?? 'other' } })

  return {
    ok: true,
    redirectTo: buildCallbackUrl(request.redirectUri, { code, state: request.state, iss: mcpOrigin() }),
  }
}

/** Handles clicking Cancel on the consent screen. */
export async function denyAuthorization(
  input: AuthorizeRequestInput,
): Promise<{ ok: true; redirectTo: string } | { ok: false; error: AuthorizeError; message: string }> {
  const checked = await checkAuthorizeRequest(input)
  if (!checked.ok) {
    if ('redirectTo' in checked) return { ok: true, redirectTo: checked.redirectTo }
    return checked
  }
  return {
    ok: true,
    redirectTo: buildCallbackUrl(checked.request.redirectUri, {
      error: 'access_denied',
      error_description: 'The user denied the request.',
      state: checked.request.state,
      iss: mcpOrigin(),
    }),
  }
}

export const tokenExchangeInput = z.object({
  grant_type: z.string(),
  code: z.string().optional(),
  redirect_uri: z.string().optional(),
  client_id: z.string().optional(),
  code_verifier: z.string().optional(),
  refresh_token: z.string().optional(),
  resource: z.string().optional(),
})

export type TokenExchangeResult =
  | {
      ok: true
      tokens: {
        access_token: string
        token_type: 'Bearer'
        expires_in: number
        refresh_token: string
        scope: string
      }
    }
  | { ok: false; status: 400 | 401; error: 'invalid_request' | 'invalid_grant' | 'invalid_client' | 'unsupported_grant_type' | 'invalid_target'; description: string }

/** Handles `POST /api/oauth/token` for `authorization_code` (with PKCE S256) and `refresh_token` (with rotation & reuse detection). */
export async function exchangeOAuthToken(raw: Record<string, string | undefined>, now = new Date()): Promise<TokenExchangeResult> {
  const parsed = tokenExchangeInput.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, status: 400, error: 'invalid_request', description: 'Missing grant_type.' }
  }
  const input = parsed.data
  const canonicalResource = mcpResource()

  if (input.resource) {
    const normalized = normalizeResource(input.resource)
    if (!normalized || normalized !== canonicalResource) {
      return { ok: false, status: 400, error: 'invalid_target', description: 'Resource does not match this MCP server.' }
    }
  }

  if (input.grant_type === 'authorization_code') {
    if (!input.code || !input.client_id || !input.code_verifier || !input.redirect_uri) {
      return { ok: false, status: 400, error: 'invalid_request', description: 'code, client_id, redirect_uri, and code_verifier are required.' }
    }
    if (!CODE_VERIFIER_RE.test(input.code_verifier)) {
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Invalid code_verifier.' }
    }

    const codeHash = await sha256Hex(input.code)
    // The grant's id comes from its code, so a replayed code names the grant to revoke.
    // shortcut: a replay in the moment before the first exchange inserts its grant gets nothing but revokes nothing; keep used codes if that matters.
    const grantId = `mcpg_${codeHash.slice(0, 32)}`
    // Atomic single-use consumption: a replayed code sees no row.
    const consumed = await db.delete(mcpOauthCode).where(eq(mcpOauthCode.codeHash, codeHash)).returning()
    const row = consumed[0]
    if (!row) {
      await db.update(mcpOauthGrant).set({ revokedAt: now, updatedAt: now }).where(and(eq(mcpOauthGrant.id, grantId), isNull(mcpOauthGrant.revokedAt)))
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Authorization code is invalid or already used.' }
    }
    if (row.expiresAt.getTime() <= now.getTime()) {
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Authorization code expired.' }
    }
    if (row.clientId !== input.client_id || !redirectMatches(row.redirectUri, input.redirect_uri)) {
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Client or redirect_uri mismatch.' }
    }
    if (row.resource !== canonicalResource) {
      return { ok: false, status: 400, error: 'invalid_target', description: 'Resource mismatch.' }
    }
    const computedChallenge = await pkceS256Challenge(input.code_verifier)
    if (computedChallenge !== row.codeChallenge) {
      return { ok: false, status: 400, error: 'invalid_grant', description: 'PKCE verification failed.' }
    }

    const owner = await db.select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, row.userId)).get()
    if (!owner?.emailVerified) {
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Account email is not verified.' }
    }

    const accessToken = randomSecret(MCP_ACCESS_PREFIX)
    const refreshToken = randomSecret(MCP_REFRESH_PREFIX)
    const [accessTokenHash, refreshTokenHash] = await Promise.all([sha256Hex(accessToken), sha256Hex(refreshToken)])

    await db.insert(mcpOauthGrant).values({
      id: grantId,
      userId: row.userId,
      clientId: row.clientId,
      redirectHost: redirectHostLabel(row.redirectUri),
      scope: row.scope,
      resource: row.resource,
      accessTokenHash,
      accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_S * 1000),
      refreshTokenHash,
      refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      createdAt: now,
      updatedAt: now,
    })

    return {
      ok: true,
      tokens: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_S,
        refresh_token: refreshToken,
        scope: row.scope,
      },
    }
  }

  if (input.grant_type === 'refresh_token') {
    if (!input.refresh_token || !input.client_id) {
      return { ok: false, status: 400, error: 'invalid_request', description: 'refresh_token and client_id are required.' }
    }
    const presentedHash = await sha256Hex(input.refresh_token)
    const nextAccess = randomSecret(MCP_ACCESS_PREFIX)
    const nextRefresh = randomSecret(MCP_REFRESH_PREFIX)
    const [nextAccessHash, nextRefreshHash] = await Promise.all([sha256Hex(nextAccess), sha256Hex(nextRefresh)])

    // Atomic rotation: only succeeds if this is the live refresh token, unrevoked, unexpired, and matching client.
    const rotated = await db
      .update(mcpOauthGrant)
      .set({
        accessTokenHash: nextAccessHash,
        accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_S * 1000),
        refreshTokenHash: nextRefreshHash,
        previousRefreshHash: presentedHash,
        refreshExpiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        updatedAt: now,
      })
      .where(
        and(
          eq(mcpOauthGrant.refreshTokenHash, presentedHash),
          eq(mcpOauthGrant.clientId, input.client_id),
          isNull(mcpOauthGrant.revokedAt),
          gt(mcpOauthGrant.refreshExpiresAt, now),
        ),
      )
      .returning({
        id: mcpOauthGrant.id,
        userId: mcpOauthGrant.userId,
        scope: mcpOauthGrant.scope,
        resource: mcpOauthGrant.resource,
        refreshExpiresAt: mcpOauthGrant.refreshExpiresAt,
      })

    const grant = rotated[0]
    if (!grant) {
      // Reuse detection: if the presented token was already rotated, revoke the whole grant family immediately.
      const reused = await db
        .select({ id: mcpOauthGrant.id })
        .from(mcpOauthGrant)
        .where(eq(mcpOauthGrant.previousRefreshHash, presentedHash))
        .get()
      if (reused) {
        await db.update(mcpOauthGrant).set({ revokedAt: now, updatedAt: now }).where(eq(mcpOauthGrant.id, reused.id))
      }
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Refresh token is invalid, expired, or revoked.' }
    }

    // Check original expiry (and emailVerified) — revoke if somehow expired or unverified.
    const owner = await db.select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, grant.userId)).get()
    if (!owner?.emailVerified || grant.resource !== canonicalResource) {
      await db.update(mcpOauthGrant).set({ revokedAt: now, updatedAt: now }).where(eq(mcpOauthGrant.id, grant.id))
      return { ok: false, status: 400, error: 'invalid_grant', description: 'Grant is no longer valid.' }
    }

    return {
      ok: true,
      tokens: {
        access_token: nextAccess,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_S,
        refresh_token: nextRefresh,
        scope: grant.scope,
      },
    }
  }

  return { ok: false, status: 400, error: 'unsupported_grant_type', description: 'Supported grant types are authorization_code and refresh_token.' }
}

/** RFC 7009 token revocation. Revoking either an access or refresh token revokes the entire grant. Always succeeds. */
export async function revokeOAuthToken(raw: Record<string, string | undefined>, now = new Date()): Promise<{ ok: true }> {
  const token = raw.token?.trim()
  if (!token) return { ok: true }
  const hash = await sha256Hex(token)
  await db
    .update(mcpOauthGrant)
    .set({ revokedAt: now, updatedAt: now })
    .where(and(isNull(mcpOauthGrant.revokedAt), or(eq(mcpOauthGrant.accessTokenHash, hash), eq(mcpOauthGrant.refreshTokenHash, hash))))
  return { ok: true }
}

/**
 * Authenticates a Bearer access token for `/api/mcp` and Bearer-authenticated export downloads.
 * Enforces SHA-256 match, unrevoked, unexpired, matching audience (`resource`), and `user.emailVerified`.
 */
export async function authenticateOAuthToken(
  token: string,
  options: { now?: Date; waitUntil?: (promise: Promise<unknown>) => void } = {},
): Promise<McpActor | null> {
  if (!token.startsWith(MCP_ACCESS_PREFIX) || token.length < MCP_ACCESS_PREFIX.length + 16) return null
  const accessTokenHash = await sha256Hex(token)
  const row = await db
    .select({
      id: mcpOauthGrant.id,
      userId: mcpOauthGrant.userId,
      resource: mcpOauthGrant.resource,
      accessExpiresAt: mcpOauthGrant.accessExpiresAt,
      lastUsedAt: mcpOauthGrant.lastUsedAt,
      revokedAt: mcpOauthGrant.revokedAt,
      activeBrandId: mcpOauthGrant.activeBrandId,
      clientInfo: mcpOauthGrant.clientInfo,
      clientName: mcpOauthClient.name,
      emailVerified: user.emailVerified,
    })
    .from(mcpOauthGrant)
    .innerJoin(user, eq(user.id, mcpOauthGrant.userId))
    .innerJoin(mcpOauthClient, eq(mcpOauthClient.id, mcpOauthGrant.clientId))
    .where(eq(mcpOauthGrant.accessTokenHash, accessTokenHash))
    .get()

  const now = options.now ?? new Date()
  if (!row || !row.emailVerified || row.revokedAt) return null
  if (row.accessExpiresAt.getTime() <= now.getTime()) return null
  if (row.resource !== mcpResource()) return null

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_THROTTLE_MS) {
    const touch = db
      .update(mcpOauthGrant)
      .set({ lastUsedAt: now })
      .where(eq(mcpOauthGrant.id, row.id))
      .then(() => undefined)
      .catch(() => undefined)
    if (options.waitUntil) options.waitUntil(touch)
    else await touch
  }

  const client: McpClientInfo | undefined = row.clientInfo?.name ? row.clientInfo : row.clientName ? { name: row.clientName } : undefined
  return { userId: row.userId, via: 'mcp', runId: row.id, grantId: row.id, activeBrandId: row.activeBrandId, ...(client && { client }) }
}

/** Records the MCP clientInfo from `initialize` onto the grant so clients that omit `Mcp-Session-Id` keep their identity. */
export async function recordMcpClientInfo(grantId: string, clientInfo: McpClientInfo): Promise<void> {
  await db
    .update(mcpOauthGrant)
    .set({ clientInfo })
    .where(eq(mcpOauthGrant.id, grantId))
    .catch(() => undefined)
}

export const setActiveBrandInput = z.object({ brandId: z.string().min(1) })

/** Sets the brand this agent works in when a call names none. Other agents and the web app keep theirs. */
export async function setActiveBrand(actor: McpActor, { brandId }: z.infer<typeof setActiveBrandInput>) {
  const row = await requireBrand(actor.userId, brandId)
  if (!row) return { ok: false as const, error: 'not_found' as const, brandId }
  await db.update(mcpOauthGrant).set({ activeBrandId: brandId }).where(and(eq(mcpOauthGrant.id, actor.grantId), eq(mcpOauthGrant.userId, actor.userId)))
  return { ok: true as const, brandId, name: row.name, role: row.role }
}

/** Records that the agent behind this grant can call our tools. The first call sets the time; later ones change nothing. */
export async function verifyConnection(actor: McpActor, now = new Date()) {
  const first = await db
    .update(mcpOauthGrant)
    .set({ verifiedAt: now })
    .where(and(eq(mcpOauthGrant.id, actor.grantId), eq(mcpOauthGrant.userId, actor.userId), isNull(mcpOauthGrant.verifiedAt)))
    .returning({ id: mcpOauthGrant.id })
  if (first.length > 0) {
    const saved = await db.select({ completedAt: profile.onboardingCompletedAt }).from(profile).where(eq(profile.userId, actor.userId)).get()
    captureUserEvent(actor.userId, {
      event: 'mcp_client_verified',
      properties: { client_name: knownClient(actor.client?.name ?? '')?.id ?? 'other', during_onboarding: !saved?.completedAt },
    })
  }
  return { ok: true as const, connected: true, message: `Connected to ${siteConfig.name}. Tell the creator it works and to go back to ${siteConfig.name} in their browser.` }
}

/** Whether the user has an agent that is signed in and has called `verify_connection`. */
export async function hasVerifiedAgent(actor: Actor): Promise<boolean> {
  const row = await db
    .select({ id: mcpOauthGrant.id })
    .from(mcpOauthGrant)
    .where(and(eq(mcpOauthGrant.userId, actor.userId), isNull(mcpOauthGrant.revokedAt), isNotNull(mcpOauthGrant.verifiedAt)))
    .limit(1)
    .get()
  return Boolean(row)
}

export type ConnectedAgentView = {
  grantId: string
  clientName: string
  /** Null until the agent has called `verify_connection`. */
  verifiedAt: Date | null
  redirectHost: string
  createdAt: Date
  lastUsedAt: Date | null
}

/** Lists active (unrevoked) connected MCP agents for the user's `/mcp` settings page. */
export async function listConnectedAgents(actor: Actor): Promise<{ ok: true; agents: ConnectedAgentView[] }> {
  const rows = await db
    .select({
      grantId: mcpOauthGrant.id,
      clientName: mcpOauthClient.name,
      verifiedAt: mcpOauthGrant.verifiedAt,
      redirectHost: mcpOauthGrant.redirectHost,
      createdAt: mcpOauthGrant.createdAt,
      lastUsedAt: mcpOauthGrant.lastUsedAt,
    })
    .from(mcpOauthGrant)
    .innerJoin(mcpOauthClient, eq(mcpOauthClient.id, mcpOauthGrant.clientId))
    .where(and(eq(mcpOauthGrant.userId, actor.userId), isNull(mcpOauthGrant.revokedAt)))
    .orderBy(desc(mcpOauthGrant.createdAt))
  return { ok: true, agents: rows }
}

export const disconnectAgentInput = z.object({ grantId: z.string().min(1) })

/** Disconnects (revokes) one connected MCP agent owned by `actor`. Idempotent. */
export async function disconnectAgent(actor: Actor, input: z.infer<typeof disconnectAgentInput>, now = new Date()): Promise<{ ok: true }> {
  const { grantId } = disconnectAgentInput.parse(input)
  await db
    .update(mcpOauthGrant)
    .set({ revokedAt: now, updatedAt: now })
    .where(and(eq(mcpOauthGrant.id, grantId), eq(mcpOauthGrant.userId, actor.userId), isNull(mcpOauthGrant.revokedAt)))
  return { ok: true }
}

/** The statements that disconnect every agent of a user, an approval that no agent has used yet included. For a caller's own transaction. */
export const endAgentAccess = (userId: string, now = new Date()) =>
  [
    db.update(mcpOauthGrant).set({ revokedAt: now, updatedAt: now }).where(and(eq(mcpOauthGrant.userId, userId), isNull(mcpOauthGrant.revokedAt))),
    db.delete(mcpOauthCode).where(eq(mcpOauthCode.userId, userId)),
  ] as const

/** Periodic cleanup called by the Worker cron: removes expired codes and stale unused DCR clients (>24h). */
export async function pruneExpiredOAuthRows(now = new Date()) {
  await db.delete(mcpOauthCode).where(lt(mcpOauthCode.expiresAt, now))
  const dayAgo = new Date(now.getTime() - 86_400_000)
  // A subquery, not a list of ids: D1 takes at most 100 parameters.
  await db
    .delete(mcpOauthClient)
    .where(and(lt(mcpOauthClient.createdAt, dayAgo), notInArray(mcpOauthClient.id, db.select({ id: mcpOauthGrant.clientId }).from(mcpOauthGrant))))
}
