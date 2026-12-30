import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { isAllowedRedirectUri, redirectMatches, safeNextPath } from '#/lib/oauth-redirect'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: captured }))

const {
  approveAuthorization,
  authenticateOAuthToken,
  authorizationServerMetadata,
  checkAuthorizeRequest,
  denyAuthorization,
  disconnectAgent,
  exchangeOAuthToken,
  hasVerifiedAgent,
  listConnectedAgents,
  protectedResourceMetadata,
  pruneExpiredOAuthRows,
  registerOAuthClient,
  revokeOAuthToken,
  verifyConnection,
} = await import('./oauth')
const { finishOnboarding } = await import('#/server/profile')

async function pkcePair(verifier = 'a'.repeat(48)) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: Buffer.from(digest).toString('base64url') }
}

beforeEach(() => {
  captured.mockClear()
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  ;(env as unknown as Record<string, unknown>).BETTER_AUTH_URL = 'https://glendy.ai'
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Ada', 'ada@example.com', 1),
      ('u2', 'Ben', 'ben@example.com', 1),
      ('u3', 'Unverified', 'unverified@example.com', 0);
  `)
})

describe('redirect URI & safeNextPath validation', () => {
  it('allows https, loopback http, and custom app schemes while blocking unsafe URIs', () => {
    expect(isAllowedRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(isAllowedRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true)
    expect(isAllowedRedirectUri('http://127.0.0.1:45678/callback')).toBe(true)
    expect(isAllowedRedirectUri('http://localhost:3000/cb')).toBe(true)
    expect(isAllowedRedirectUri('cursor://anysphere.cursor-mcp/oauth/callback')).toBe(true)

    expect(isAllowedRedirectUri('http://evil.com/cb')).toBe(false)
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false)
    expect(isAllowedRedirectUri('data:text/html,hi')).toBe(false)
    expect(isAllowedRedirectUri('file:///etc/passwd')).toBe(false)
    expect(isAllowedRedirectUri('https://claude.ai/cb#frag')).toBe(false)
    expect(isAllowedRedirectUri('https://user:pass@claude.ai/cb')).toBe(false)

    // Loopback port-agnostic match per OAuth 2.1 §8.4.2; strict for https.
    expect(redirectMatches('http://127.0.0.1:1111/cb', 'http://127.0.0.1:2222/cb')).toBe(true)
    expect(redirectMatches('http://127.0.0.1:1111/cb', 'http://127.0.0.1:2222/other')).toBe(false)
    expect(redirectMatches('https://claude.ai/cb', 'https://claude.ai:8443/cb')).toBe(false)
  })

  it('strictly allowlists only /oauth/authorize?..., /billing/upgrade, /invite?..., /watch?... and /videos/<id> in safeNextPath', () => {
    expect(safeNextPath('/oauth/authorize?client_id=123')).toBe('/oauth/authorize?client_id=123')
    expect(safeNextPath('/billing/upgrade')).toBe('/billing/upgrade')
    expect(safeNextPath('/billing/upgrade?brand=b1')).toBe('/billing/upgrade?brand=b1')
    expect(safeNextPath('//evil.com/oauth/authorize?x=1')).toBeNull()
    expect(safeNextPath('//evil.com/billing/upgrade?brand=b1')).toBeNull()
    expect(safeNextPath('/billing/upgrade/extra')).toBeNull()
    expect(safeNextPath('/billing/upgrade#frag')).toBeNull()
    expect(safeNextPath('/videos/v-1?share=1')).toBe('/videos/v-1?share=1')
    for (const path of ['/videos/', '/videos/a/b', '/videos/../settings', '/videos//evil.com', '/videos/a#frag']) expect(safeNextPath(path)).toBeNull()
    expect(safeNextPath('/billing')).toBeNull()
    expect(safeNextPath('/\\evil.com')).toBeNull()
    expect(safeNextPath('https://evil.com/oauth/authorize?x=1')).toBeNull()
    expect(safeNextPath('/invite?token=t1')).toBe('/invite?token=t1')
    expect(safeNextPath('/invite/x?token=t1')).toBeNull()
    expect(safeNextPath('/watch?link=t1')).toBe('/watch?link=t1')
    expect(safeNextPath('/watch/x?link=t1')).toBeNull()
    expect(safeNextPath('/notifications?brand=b1')).toBe('/notifications?brand=b1')
    expect(safeNextPath('/notifications/x?brand=b1')).toBeNull()
    expect(safeNextPath('/posts')).toBeNull()
    expect(safeNextPath('javascript:alert(1)')).toBeNull()
  })
})

describe('Remote MCP OAuth 2.1 flow', () => {
  it('serves RFC 9728 and RFC 8414 discovery metadata', () => {
    expect(protectedResourceMetadata()).toMatchObject({
      resource: 'https://glendy.ai/api/mcp',
      authorization_servers: ['https://glendy.ai'],
      bearer_methods_supported: ['header'],
    })
    expect(authorizationServerMetadata()).toMatchObject({
      issuer: 'https://glendy.ai',
      authorization_endpoint: 'https://glendy.ai/oauth/authorize',
      token_endpoint: 'https://glendy.ai/api/oauth/token',
      registration_endpoint: 'https://glendy.ai/api/oauth/register',
      revocation_endpoint: 'https://glendy.ai/api/oauth/revoke',
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    })
  })

  it('rejects bad redirects at DCR and never redirects on unknown client or unregistered redirect_uri', async () => {
    const bad = await registerOAuthClient({ client_name: 'Bad', redirect_uris: ['javascript:alert(1)'] })
    expect(bad).toMatchObject({ ok: false, error: 'invalid_redirect_uri' })

    const reg = await registerOAuthClient({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] })
    expect(reg.ok).toBe(true)
    if (!reg.ok) return

    const badClient = await checkAuthorizeRequest({ client_id: 'unknown', redirect_uri: 'https://claude.ai/api/mcp/auth_callback' })
    expect(badClient.ok).toBe(false)
    expect('redirectTo' in badClient).toBe(false)

    const badRedirect = await checkAuthorizeRequest({ client_id: reg.client.client_id, redirect_uri: 'https://evil.com/cb' })
    expect(badRedirect.ok).toBe(false)
    expect('redirectTo' in badRedirect).toBe(false)

    // Missing/plain PKCE redirects back to validated redirect_uri with error + iss + state.
    const plainPkce = await checkAuthorizeRequest({
      response_type: 'code',
      client_id: reg.client.client_id,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: 'a'.repeat(43),
      code_challenge_method: 'plain',
      state: 'st1',
    })
    expect(plainPkce.ok).toBe(false)
    expect('redirectTo' in plainPkce && plainPkce.redirectTo).toContain('error=invalid_request')
    expect('redirectTo' in plainPkce && plainPkce.redirectTo).toContain('state=st1')
    expect('redirectTo' in plainPkce && plainPkce.redirectTo).toContain('iss=https%3A%2F%2Fglendy.ai')
  })

  it('completes DCR -> consent -> PKCE exchange -> auth -> refresh rotation -> reuse revocation -> disconnect', async () => {
    const reg = await registerOAuthClient({
      client_name: 'Claude Connector',
      redirect_uris: ['http://127.0.0.1:43210/callback'],
    })
    if (!reg.ok) throw new Error('register failed')
    const { verifier, challenge } = await pkcePair('verifier_secret_value_for_pkce_s256_test_123456')

    const authQuery = {
      response_type: 'code',
      client_id: reg.client.client_id,
      redirect_uri: 'http://127.0.0.1:43210/callback',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mcp offline_access',
      state: 'xyz99',
      resource: 'https://glendy.ai/api/mcp',
    }

    // Cancel returns access_denied.
    const denied = await denyAuthorization(authQuery)
    expect(denied.ok).toBe(true)
    if (denied.ok) {
      expect(denied.redirectTo).toContain('error=access_denied')
      expect(denied.redirectTo).toContain('state=xyz99')
    }

    // Unverified user cannot approve.
    const unverifiedApprove = await approveAuthorization({ userId: 'u3' }, authQuery)
    expect(unverifiedApprove).toMatchObject({ ok: false, error: 'unverified_email' })

    // Verified user approves -> code returned in redirect URL.
    const approved = await approveAuthorization({ userId: 'u1' }, authQuery)
    if (!approved.ok) throw new Error('approve failed')
    const cb = new URL(approved.redirectTo)
    expect(cb.searchParams.get('state')).toBe('xyz99')
    expect(cb.searchParams.get('iss')).toBe('https://glendy.ai')
    const code = cb.searchParams.get('code')!
    expect(code.length).toBeGreaterThan(20)

    // Exchange with valid PKCE verifier succeeds.
    const exchanged = await exchangeOAuthToken({
      grant_type: 'authorization_code',
      code,
      client_id: reg.client.client_id,
      redirect_uri: 'http://127.0.0.1:43210/callback',
      code_verifier: verifier,
      resource: 'https://glendy.ai/api/mcp',
    })
    if (!exchanged.ok) throw new Error(`exchange failed: ${exchanged.error}`)
    const at1 = exchanged.tokens.access_token
    const rt1 = exchanged.tokens.refresh_token

    // Tokens are hashed in D1, never stored plaintext.
    const grantRow = sqlite.prepare(`SELECT id, access_token_hash, refresh_token_hash FROM mcp_oauth_grant`).get() as {
      id: string
      access_token_hash: string
      refresh_token_hash: string
    }
    expect(grantRow.access_token_hash).not.toBe(at1)
    expect(grantRow.refresh_token_hash).not.toBe(rt1)

    // Access token authenticates and sets runId = grantId with fallback client name.
    const actor = await authenticateOAuthToken(at1)
    expect(actor).toEqual({ userId: 'u1', via: 'mcp', runId: grantRow.id, grantId: grantRow.id, activeBrandId: null, client: { name: 'Claude Connector' } })

    // Connected agents lists the grant for u1 only.
    expect((await listConnectedAgents({ userId: 'u1' })).agents).toMatchObject([
      { grantId: grantRow.id, clientName: 'Claude Connector', redirectHost: '127.0.0.1:43210' },
    ])
    expect((await listConnectedAgents({ userId: 'u2' })).agents).toHaveLength(0)

    // Refresh rotates both tokens; old access token immediately fails.
    const refreshed = await exchangeOAuthToken({
      grant_type: 'refresh_token',
      refresh_token: rt1,
      client_id: reg.client.client_id,
    })
    if (!refreshed.ok) throw new Error('refresh failed')
    const at2 = refreshed.tokens.access_token
    expect(at2).not.toBe(at1)
    expect(await authenticateOAuthToken(at1)).toBeNull()
    expect(await authenticateOAuthToken(at2)).toMatchObject({ userId: 'u1', grantId: grantRow.id })

    // Replaying old refresh token rt1 revokes the entire grant family (at2 dies immediately!).
    const reuse = await exchangeOAuthToken({
      grant_type: 'refresh_token',
      refresh_token: rt1,
      client_id: reg.client.client_id,
    })
    expect(reuse).toMatchObject({ ok: false, error: 'invalid_grant' })
    expect(await authenticateOAuthToken(at2)).toBeNull()

    // Fresh grant -> test Disconnect and RFC 7009 revoke.
    const approved2 = await approveAuthorization({ userId: 'u1' }, authQuery)
    if (!approved2.ok) throw new Error('approve2 failed')
    const code2 = new URL(approved2.redirectTo).searchParams.get('code')!
    const ex2 = await exchangeOAuthToken({
      grant_type: 'authorization_code',
      code: code2,
      client_id: reg.client.client_id,
      redirect_uri: 'http://127.0.0.1:43210/callback',
      code_verifier: verifier,
    })
    if (!ex2.ok) throw new Error('ex2 failed')
    const actor2 = await authenticateOAuthToken(ex2.tokens.access_token)
    expect(actor2).not.toBeNull()

    // Another user cannot disconnect u1's grant.
    await disconnectAgent({ userId: 'u2' }, { grantId: actor2!.grantId })
    expect(await authenticateOAuthToken(ex2.tokens.access_token)).not.toBeNull()

    // RFC 7009 revoke kills the grant.
    await revokeOAuthToken({ token: ex2.tokens.access_token })
    expect(await authenticateOAuthToken(ex2.tokens.access_token)).toBeNull()
  })

  it.each([
    ['Claude Connector', 'claude'],
    ["ada@example.com's agent", 'other'],
  ])('reports an approved %s as %s, and nothing for a refused approval or a denial', async (name, id) => {
    const reg = await registerOAuthClient({ client_name: name, redirect_uris: ['http://127.0.0.1:43210/callback'] })
    if (!reg.ok) throw new Error('register failed')
    const query = {
      response_type: 'code',
      client_id: reg.client.client_id,
      redirect_uri: 'http://127.0.0.1:43210/callback',
      code_challenge: (await pkcePair()).challenge,
      code_challenge_method: 'S256',
      scope: 'mcp offline_access',
      resource: 'https://glendy.ai/api/mcp',
    }
    await denyAuthorization(query)
    expect(await approveAuthorization({ userId: 'u3' }, query)).toMatchObject({ ok: false })
    expect(captured).not.toHaveBeenCalled()
    expect(await approveAuthorization({ userId: 'u1' }, query)).toMatchObject({ ok: true })
    expect(captured.mock.calls).toEqual([['u1', { event: 'mcp_client_authorized', properties: { client_name: id } }]])
  })

  it('rejects a wrong PKCE verifier, a replayed code and expired refresh tokens', async () => {
    const reg = await registerOAuthClient({ client_name: 'Test', redirect_uris: ['https://claude.ai/cb'] })
    if (!reg.ok) throw new Error('register failed')
    const { verifier, challenge } = await pkcePair('correct_verifier_for_s256_challenge_test_123456')
    const authQuery = {
      response_type: 'code',
      client_id: reg.client.client_id,
      redirect_uri: 'https://claude.ai/cb',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }
    const approved = await approveAuthorization({ userId: 'u1' }, authQuery)
    if (!approved.ok) throw new Error('approve failed')
    const code = new URL(approved.redirectTo).searchParams.get('code')!

    const badVerifier = await exchangeOAuthToken({
      grant_type: 'authorization_code',
      code,
      client_id: reg.client.client_id,
      redirect_uri: 'https://claude.ai/cb',
      code_verifier: 'wrong_verifier_that_still_matches_charset_123456',
    })
    expect(badVerifier).toMatchObject({ ok: false, error: 'invalid_grant' })

    // Approve again, exchange, then test refresh past 30-day expiry.
    const approved2 = await approveAuthorization({ userId: 'u1' }, authQuery)
    if (!approved2.ok) throw new Error('approve2 failed')
    const code2 = new URL(approved2.redirectTo).searchParams.get('code')!
    const ex = await exchangeOAuthToken({
      grant_type: 'authorization_code',
      code: code2,
      client_id: reg.client.client_id,
      redirect_uri: 'https://claude.ai/cb',
      code_verifier: verifier,
    })
    if (!ex.ok) throw new Error('exchange failed')

    // Someone else holds the code when it comes back a second time: it fails, and revokes the tokens it gave out.
    const approved3 = await approveAuthorization({ userId: 'u1' }, authQuery)
    if (!approved3.ok) throw new Error('approve3 failed')
    const once = { grant_type: 'authorization_code', code: new URL(approved3.redirectTo).searchParams.get('code')!, client_id: reg.client.client_id, redirect_uri: 'https://claude.ai/cb', code_verifier: verifier }
    const first = await exchangeOAuthToken(once)
    if (!first.ok) throw new Error('first exchange failed')
    expect(await authenticateOAuthToken(first.tokens.access_token)).not.toBeNull()
    expect(await exchangeOAuthToken(once)).toMatchObject({ ok: false, error: 'invalid_grant' })
    expect(await authenticateOAuthToken(first.tokens.access_token)).toBeNull()
    expect(await authenticateOAuthToken(ex.tokens.access_token), 'the other grant is untouched').not.toBeNull()

    const expiredAt = new Date(Date.now() + 31 * 86_400_000)
    const expRefresh = await exchangeOAuthToken(
      { grant_type: 'refresh_token', refresh_token: ex.tokens.refresh_token, client_id: reg.client.client_id },
      expiredAt,
    )
    expect(expRefresh).toMatchObject({ ok: false, error: 'invalid_grant' })
  })
})

describe('pruneExpiredOAuthRows', () => {
  it('drops day-old clients no grant uses, however many are in use', async () => {
    const day = 86_400_000
    const now = new Date()
    const client = sqlite.prepare(`INSERT INTO mcp_oauth_client (id, name, redirect_uris, created_at) VALUES (?, 'Agent', '[]', ?)`)
    const grant = sqlite.prepare(`INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, refresh_token_hash, access_expires_at, refresh_expires_at) VALUES (?, 'u1', ?, 'x.co', 'mcp', 'r', ?, ?, 1, 1)`)
    const old = now.getTime() - 2 * day
    for (let i = 0; i < 120; i++) {
      client.run(`used${i}`, old)
      grant.run(`g${i}`, `used${i}`, `a${i}`, `r${i}`)
    }
    client.run('stale', old)
    client.run('new', now.getTime())
    await pruneExpiredOAuthRows(now)
    expect(sqlite.prepare(`SELECT count(*) AS n FROM mcp_oauth_client WHERE id LIKE 'used%'`).get()).toEqual({ n: 120 })
    expect(sqlite.prepare(`SELECT id FROM mcp_oauth_client WHERE id NOT LIKE 'used%'`).all()).toEqual([{ id: 'new' }])
  })
})

describe('verifying a connection', () => {
  const later = Date.now() + 3600_000
  const agent = (grantId: string, userId = 'u1') => ({ userId, via: 'mcp' as const, runId: grantId, grantId })
  const status = async () => (await listConnectedAgents({ userId: 'u1' })).agents.map((a) => [a.grantId, a.verifiedAt?.getTime() ?? null])

  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('c1', 'ChatGPT', '["http://127.0.0.1/cb"]');
      INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, last_used_at)
        VALUES ('g1', 'u1', 'c1', '127.0.0.1', 'mcp', 'https://glendy.ai/api/mcp', 'at1', ${later}, 'rt1', ${later}, 5);
      INSERT INTO profile (user_id, display_name, use_case) VALUES ('u1', 'Ada', 'creator');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Studio');
    `)
  })

  it('takes a call, not a sign-in, and keeps the time of the first one', async () => {
    expect(await status()).toEqual([['g1', null]])
    expect(await hasVerifiedAgent({ userId: 'u1' })).toBe(false)
    expect(await verifyConnection(agent('g1'), new Date(1000))).toMatchObject({ ok: true, connected: true })
    await verifyConnection(agent('g1'), new Date(2000))
    expect(await status()).toEqual([['g1', 1000]])
    expect(await hasVerifiedAgent({ userId: 'u1' })).toBe(true)
    expect(await hasVerifiedAgent({ userId: 'u2' })).toBe(false)
  })

  it('reports the first call only, and whether it was in onboarding', async () => {
    const codex = { ...agent('g1'), client: { name: 'codex-mcp-client' } }
    await verifyConnection(codex)
    await verifyConnection(codex)
    sqlite.exec(`UPDATE mcp_oauth_grant SET verified_at = NULL; UPDATE profile SET onboarding_completed_at = 1`)
    await verifyConnection(agent('g1'))
    expect(captured.mock.calls).toEqual([
      ['u1', { event: 'mcp_client_verified', properties: { client_name: 'codex', during_onboarding: true } }],
      ['u1', { event: 'mcp_client_verified', properties: { client_name: 'other', during_onboarding: false } }],
    ])
  })

  it('keeps onboarding open until an agent is verified and still connected', async () => {
    const actor = { userId: 'u1' }
    expect(await finishOnboarding(actor)).toEqual({ ok: false, error: 'no_agent' })
    await verifyConnection(agent('g1'))
    await disconnectAgent(actor, { grantId: 'g1' })
    expect(await finishOnboarding(actor)).toEqual({ ok: false, error: 'no_agent' })
    sqlite.exec(`UPDATE mcp_oauth_grant SET revoked_at = NULL`)
    expect(await finishOnboarding(actor)).toEqual({ ok: true })
  })

  it('names the missing brand or profile instead of finishing', async () => {
    const actor = { userId: 'u1' }
    await verifyConnection(agent('g1'))
    sqlite.exec(`DELETE FROM brand WHERE owner_user_id = 'u1'`)
    expect(await finishOnboarding(actor)).toEqual({ ok: false, error: 'no_brand' })
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Studio'); DELETE FROM profile WHERE user_id = 'u1'`)
    expect(await finishOnboarding(actor)).toEqual({ ok: false, error: 'no_profile' })
  })
})
