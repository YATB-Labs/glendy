import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import { PlatformError, type ConnectionId, type SocialAccountId, type TokenSet } from './types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: captured }))

const { connectionAccessToken, connectionGrant, getAccessToken, markTokenDead, storeTokens } = await import('./tokens')

Object.assign(env, { TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') })

const HOUR = 3_600_000
const DAY = 24 * HOUR
const account = 'a1' as SocialAccountId
const c1 = 'c1' as ConnectionId
const c2 = 'c2' as ConnectionId

const tokens = (accessToken: string, expiresIn: number | null): TokenSet => ({
  accessToken,
  accessExpiresAt: expiresIn === null ? null : new Date(Date.now() + expiresIn),
  refreshToken: `${accessToken}-refresh`,
  refreshExpiresAt: new Date(Date.now() + 365 * DAY),
})

function sql(statement: string, ...params: Array<string | number | null>) {
  return harness.current.sqlite.prepare(statement).all(...params)
}

function connect(id: string, brandId: string, platform = 'tiktok') {
  sql(
    `INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
     VALUES (?, ?, 'a1', ?, 'active', '', 'u1', 0)`,
    id, brandId, platform,
  )
}

function setUp(platform: string) {
  harness.current = migratedDrizzle()
  sql(`INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'dana@example.com')`)
  sql(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'One'), ('b2', 'u1', 'Two')`)
  sql(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', ?, 'acct')`, platform)
  connect('c1', 'b1', platform)
}

beforeEach(() => {
  captured.mockClear()
  setUp('tiktok')
})
const revoked = (platform: string) => ['u1', { event: 'social_account_disconnected', properties: { platform, reason: 'token_revoked' } }]

describe('connectionAccessToken', () => {
  it("returns that Meta connection's own token, never a newer one of another connection, and null once inactive", async () => {
    setUp('instagram')
    connect('c2', 'b2', 'instagram')
    const never = (token: string) => ({ ...tokens(token, null), refreshToken: null, refreshExpiresAt: null })
    await storeTokens(c1, never('suat.c1'), new Date(Date.now() - DAY))
    await storeTokens(c2, never('suat.c2'))
    expect(await connectionAccessToken(c1)).toBe('suat.c1')
    sql(`UPDATE social_connection SET status = 'needs_reauth' WHERE id = 'c1'`)
    expect(await connectionAccessToken(c1)).toBeNull()
  })

  it('never hands out a TikTok token, which needs refreshing', async () => {
    await storeTokens(c1, tokens('act.tiktok', HOUR))
    expect(await connectionAccessToken(c1)).toBeNull()
  })
})

describe('markTokenDead', () => {
  const never = (token: string) => ({ ...tokens(token, null), refreshToken: null, refreshExpiresAt: null })

  it('marks the connection only while it holds the token that was refused', async () => {
    setUp('instagram')
    await storeTokens(c1, never('suat.old'), new Date(1_000))
    const refused = await connectionGrant(c1)
    await storeTokens(c1, never('suat.new'), new Date(2_000))
    await markTokenDead(c1, refused!.issuedAt)
    expect(sql(`SELECT status, (SELECT count(*) FROM connection_token) AS tokens FROM social_connection`)).toEqual([{ status: 'active', tokens: 1 }])
    await markTokenDead(c1, 2_000)
    expect(sql(`SELECT status, (SELECT count(*) FROM connection_token) AS tokens FROM social_connection`)).toEqual([{ status: 'needs_reauth', tokens: 0 }])
    // Already inactive, token gone: nothing more changes.
    await markTokenDead(c1, 2_000)
    expect(sql(`SELECT status FROM social_connection`)).toEqual([{ status: 'needs_reauth' }])
  })
})

describe('storeTokens', () => {
  it('stores only sealed values', async () => {
    await storeTokens(c1, tokens('act.plain', HOUR))
    const [row] = sql(`SELECT access_token, refresh_token FROM connection_token`) as Array<Record<string, string>>
    expect(row.access_token).toMatch(/^v1\./)
    expect(JSON.stringify(row)).not.toContain('act.plain')
  })
})

describe('getAccessToken', () => {
  it('returns a fresh token without refreshing', async () => {
    await storeTokens(c1, tokens('act.fresh', HOUR))
    const refresh = vi.fn()
    expect(await getAccessToken(account, refresh)).toBe('act.fresh')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refreshes a TikTok token close to expiry, stores the new one, and releases the lease', async () => {
    await storeTokens(c1, tokens('act.old', 60_000))
    const refresh = vi.fn(async (_platform: string, old: TokenSet) => {
      expect(old.refreshToken).toBe('act.old-refresh')
      return tokens('act.new', DAY)
    })
    expect(await getAccessToken(account, refresh)).toBe('act.new')
    expect(await getAccessToken(account, refresh)).toBe('act.new')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(sql(`SELECT refresh_lease_until FROM connection_token`)).toEqual([{ refresh_lease_until: null }])
  })

  it('refreshes once when two callers find the same stale token', async () => {
    await storeTokens(c1, tokens('act.old', 60_000))
    const refresh = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
      return tokens('act.new', DAY)
    })
    const results = await Promise.all([getAccessToken(account, refresh), getAccessToken(account, refresh)])
    expect(results).toEqual(['act.new', 'act.new'])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('marks a rejected connection needs_reauth, drops its tokens, and uses the next one', async () => {
    connect('c2', 'b2')
    await storeTokens(c1, tokens('act.dead', 60_000))
    await storeTokens(c2, tokens('act.other', 30_000))
    const refresh = vi.fn(async (_platform: string, old: TokenSet) => {
      if (old.accessToken === 'act.dead') throw new PlatformError('auth_invalid')
      return tokens('act.other-new', DAY)
    })
    expect(await getAccessToken(account, refresh)).toBe('act.other-new')
    expect(sql(`SELECT id, status FROM social_connection ORDER BY id`)).toEqual([
      { id: 'c1', status: 'needs_reauth' },
      { id: 'c2', status: 'active' },
    ])
    expect(sql(`SELECT connection_id FROM connection_token`)).toEqual([{ connection_id: 'c2' }])
    expect(captured.mock.calls).toEqual([revoked('tiktok')])
  })

  it('releases the lease and rethrows when a refresh fails for another reason', async () => {
    await storeTokens(c1, tokens('act.old', 60_000))
    const refresh = vi.fn(async () => {
      throw new PlatformError('transient')
    })
    await expect(getAccessToken(account, refresh)).rejects.toMatchObject({ kind: 'transient' })
    expect(sql(`SELECT refresh_lease_until FROM connection_token`)).toEqual([{ refresh_lease_until: null }])
    expect(sql(`SELECT status FROM social_connection`)).toEqual([{ status: 'active' }])
  })

  it('throws auth_invalid when the account has no active connection', async () => {
    await expect(getAccessToken(account, vi.fn())).rejects.toMatchObject({
      kind: 'auth_invalid',
      detail: { code: 'no_active_connection' },
    })
  })

  it('prefers the connection whose token expires last', async () => {
    connect('c2', 'b2')
    await storeTokens(c1, tokens('act.sooner', HOUR))
    await storeTokens(c2, tokens('act.later', 2 * HOUR))
    expect(await getAccessToken(account, vi.fn())).toBe('act.later')
  })

  it('prefers the newest grant when tokens never expire', async () => {
    setUp('instagram')
    connect('c2', 'b2', 'instagram')
    const never = (token: string) => ({ ...tokens(token, null), refreshToken: null, refreshExpiresAt: null })
    await storeTokens(c2, never('suat.new'), new Date(Date.now() - DAY))
    await storeTokens(c1, never('suat.old'), new Date(Date.now() - 30 * DAY))
    expect(await getAccessToken(account, vi.fn())).toBe('suat.new')
  })

  it('uses only a connection whose grant holds the scopes the call needs, even if older', async () => {
    setUp('instagram')
    connect('c2', 'b2', 'instagram')
    sql(`UPDATE social_connection SET scopes = 'instagram_basic instagram_content_publish' WHERE id = 'c1'`)
    sql(`UPDATE social_connection SET scopes = 'instagram_basic' WHERE id = 'c2'`)
    const never = (token: string) => ({ ...tokens(token, null), refreshToken: null, refreshExpiresAt: null })
    await storeTokens(c1, never('suat.publish'), new Date(Date.now() - 30 * DAY))
    await storeTokens(c2, never('suat.view'), new Date(Date.now() - DAY))
    expect(await getAccessToken(account, vi.fn())).toBe('suat.view')
    expect(await getAccessToken(account, vi.fn(), Date.now, ['instagram_content_publish'])).toBe('suat.publish')
    // An underscore is a literal, not a wildcard.
    await expect(getAccessToken(account, vi.fn(), Date.now, ['instagram_content_publis_'])).rejects.toMatchObject({ kind: 'auth_invalid' })
    await expect(getAccessToken(account, vi.fn(), Date.now, ['instagram_basic', 'instagram_manage_comments'])).rejects.toMatchObject({
      kind: 'auth_invalid',
    })
  })

  it.each(['facebook', 'instagram'] as const)('never refreshes a %s system user token, which has no expiry', async (platform) => {
    setUp(platform)
    await storeTokens(c1, { ...tokens('suat', null), refreshToken: null, refreshExpiresAt: null }, new Date(Date.now() - 400 * DAY))
    const refresh = vi.fn()
    expect(await getAccessToken(account, refresh)).toBe('suat')
    expect(refresh).not.toHaveBeenCalled()
  })
})
