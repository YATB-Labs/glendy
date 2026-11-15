import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { ConnectionId, Grant, Platform, PlatformProfile } from './types'

const harness = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof migratedDrizzle>,
  revoked: [] as string[],
  failRevoke: false,
}))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
const revoke = async (token: string) => {
  if (harness.failRevoke) throw new Error('platform down')
  harness.revoked.push(token)
}
vi.mock('./tiktok', async (original) => ({ ...(await original<object>()), tiktokRevoke: revoke }))
vi.mock('./meta', async (original) => ({ ...(await original<object>()), metaRevoke: revoke }))

const { disconnectAccount, listAccounts, startReconnect } = await import('./accounts')
const { finishConnect, markNeedsReauth } = await import('./connections')

Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
  TIKTOK_CLIENT_KEY: 'key',
  TIKTOK_CLIENT_SECRET: 'secret',
  TIKTOK_AUTH_ORIGIN: 'https://tiktok.test',
  BETTER_AUTH_URL: 'https://glendy.test',
  AUTH_LIMITER: { limit: async () => ({ success: true }) },
})

const dana = { userId: 'u1' }
const TIKTOK_SCOPES = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list']

const profile = (id: string): PlatformProfile => ({
  platformAccountId: id,
  appUserId: null,
  handle: id,
  displayName: id,
  avatarUrl: null,
  bio: null,
  profileUrl: null,
  isVerified: null,
  followerCount: 10,
  followingCount: null,
  likesCount: null,
  postCount: null,
})
const grant = (token: string, scopes: string[]): Grant => ({
  tokens: { accessToken: token, accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null },
  scopes,
})
const sql = (statement: string) => harness.current.sqlite.prepare(statement).all()

/** Connects `account` to the brand and returns the connection id. */
async function connect(
  account: string,
  { platform = 'tiktok', brandId = 'b1', token, scopes = TIKTOK_SCOPES }: { platform?: Platform; brandId?: string; token?: string; scopes?: string[] } = {},
) {
  token ??= `tok-${account}-${brandId}`
  await finishConnect({ userId: 'u1', brandId, platform, profile: profile(account), grant: grant(token, scopes) })
  const [row] = sql(
    `SELECT c.id FROM social_connection c JOIN social_account a ON a.id = c.social_account_id
     WHERE a.platform_account_id = '${account}' AND c.brand_id = '${brandId}' AND c.status <> 'disconnected'`,
  ) as Array<{ id: string }>
  return row.id as ConnectionId
}

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.revoked = []
  harness.failRevoke = false
  sql(`INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'dana@example.com'), ('u2', 'Eve', 'eve@example.com')`)
  sql(`INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'u1', 'Dana', 1), ('b2', 'u1', 'Side', 2), ('b3', 'u2', 'Eve', 3)`)
})

describe('listAccounts', () => {
  it("lists the first brand's live accounts with their health and whether they can be disconnected", async () => {
    await connect('dana.kim')
    const broken = await connect('dana.studio', { platform: 'instagram', scopes: ['instagram_basic'] })
    await connect('dana.makes', { platform: 'instagram', scopes: ['instagram_basic'] })
    await markNeedsReauth(broken)
    sql(`UPDATE social_account SET last_synced_at = 1000 WHERE platform_account_id = 'dana.kim'`)

    const result = await listAccounts(dana, {})
    if (!result.ok) throw new Error(result.error)
    expect(result.brand).toEqual({ id: 'b1', name: 'Dana' })
    expect(
      result.accounts
        .map((a) => [a.handle, a.health, a.missingScopes.length, a.disconnect, a.lastSyncedAt?.getTime() ?? null])
        .sort(),
    ).toEqual([
      ['dana.kim', 'ok', 0, 'last_tiktok', 1000],
      ['dana.makes', 'missing_scopes', 2, 'allowed', null],
      ['dana.studio', 'needs_reconnect', 2, 'allowed', null],
    ])
    expect(result.accounts.map((a) => a.accountId).sort()).toEqual(
      sql(`SELECT id FROM social_account ORDER BY id`).map((r) => (r as { id: string }).id),
    )
  })

  it("lets either TikTok go while the brand has two, and refuses another user's brand", async () => {
    await connect('dana.kim')
    await connect('dana.cooks')
    const result = await listAccounts(dana, { brandId: 'b1' })
    expect(result.ok && result.accounts.map((a) => a.disconnect)).toEqual(['allowed', 'allowed'])
    expect(await listAccounts(dana, { brandId: 'b3' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('disconnectAccount', () => {
  it('refuses the brand\'s last TikTok account and keeps it connected', async () => {
    const only = await connect('dana.kim')
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: only })).toEqual({ ok: false, error: 'last_tiktok' })
    expect(sql(`SELECT status FROM social_connection`)).toEqual([{ status: 'active' }])
    expect(harness.revoked).toEqual([])
  })

  it('counts a TikTok that needs reconnecting as one the brand keeps', async () => {
    const healthy = await connect('dana.kim')
    const broken = await connect('dana.cooks')
    await markNeedsReauth(broken)
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: healthy })).toEqual({ ok: true, revoked: true })
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: broken })).toEqual({ ok: false, error: 'last_tiktok' })
  })

  it('lets one of two TikTok accounts go, deletes its tokens, revokes it, and is idempotent', async () => {
    await connect('dana.kim')
    const second = await connect('dana.cooks')
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: second })).toEqual({ ok: true, revoked: true })
    expect(harness.revoked).toEqual(['tok-dana.cooks-b1'])
    expect(sql(`SELECT status FROM social_connection WHERE id = '${second}'`)).toEqual([{ status: 'disconnected' }])
    expect(sql(`SELECT count(*) AS n FROM connection_token WHERE connection_id = '${second}'`)).toEqual([{ n: 0 }])
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: second })).toEqual({ ok: true, revoked: false })
    expect(harness.revoked).toHaveLength(1)
    const list = await listAccounts(dana, {})
    expect(list.ok && list.accounts.map((a) => a.handle)).toEqual(['dana.kim'])
  })

  it("lets only one of two concurrent disconnects of the brand's two TikToks through", async () => {
    const a = await connect('dana.kim')
    const b = await connect('dana.cooks')
    const results = await Promise.all([a, b].map((connectionId) => disconnectAccount(dana, { brandId: 'b1', connectionId })))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(sql(`SELECT count(*) AS n FROM social_connection WHERE status = 'active'`)).toEqual([{ n: 1 }])
  })

  it('keeps the TikTok grant when another brand still uses the account', async () => {
    await connect('dana.kim')
    const shared = await connect('dana.cooks')
    await connect('dana.cooks', { brandId: 'b2' })
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: shared })).toEqual({ ok: true, revoked: false })
    expect(harness.revoked).toEqual([])
  })

  it('keeps a Meta login token that another of its accounts still uses, and revokes it with the last one', async () => {
    await connect('dana.kim')
    const studio = await connect('dana.studio', { platform: 'instagram', token: 'meta-login' })
    const makes = await connect('dana.makes', { platform: 'instagram', token: 'meta-login' })
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: studio })).toEqual({ ok: true, revoked: false })
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: makes })).toEqual({ ok: true, revoked: true })
    expect(harness.revoked).toEqual(['meta-login'])
  })

  it('still disconnects when the platform revoke fails', async () => {
    await connect('dana.kim')
    const page = await connect('bakery', { platform: 'facebook' })
    harness.failRevoke = true
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: page })).toEqual({ ok: true, revoked: false })
    expect(sql(`SELECT count(*) AS n FROM connection_token WHERE connection_id = '${page}'`)).toEqual([{ n: 0 }])
  })

  it("refuses a connection of another brand or another user's brand", async () => {
    await connect('dana.kim')
    const other = await connect('dana.cooks', { brandId: 'b2' })
    expect(await disconnectAccount(dana, { brandId: 'b1', connectionId: other })).toEqual({ ok: false, error: 'not_found' })
    expect(await disconnectAccount({ userId: 'u2' }, { brandId: 'b2', connectionId: other })).toEqual({
      ok: false,
      error: 'not_found',
    })
  })
})

describe('startReconnect', () => {
  it("returns the connection's platform authorize URL, and refuses a disconnected or foreign connection", async () => {
    await connect('dana.kim')
    const second = await connect('dana.cooks')
    const result = await startReconnect(dana, { brandId: 'b1', connectionId: second })
    expect(result.ok && new URL(result.authorizeUrl).origin).toBe('https://tiktok.test')
    expect(sql(`SELECT platform, return_to FROM oauth_state`)).toEqual([{ platform: 'tiktok', return_to: 'app' }])
    await disconnectAccount(dana, { brandId: 'b1', connectionId: second })
    expect(await startReconnect(dana, { brandId: 'b1', connectionId: second })).toEqual({ ok: false, error: 'not_found' })
    expect(await startReconnect({ userId: 'u2' }, { brandId: 'b1', connectionId: second })).toEqual({
      ok: false,
      error: 'not_found',
    })
  })
})
