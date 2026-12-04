import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { ConnectFeature } from '#/lib/connect'
import type { Grant, PlatformProfile } from './types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { finishConnect, markNeedsReauth } = await import('./connections')
const { grantedScopes, viewGranted } = await import('./features')
const { getAccessToken } = await import('./tokens')
const { socialConnection } = await import('#/server/db/schema')
const { repliesGranted } = await import('#/server/replies/eligible')
const { syncTarget } = await import('#/server/sync/store')

Object.assign(env, { TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64') })

const profile = (handle: string): PlatformProfile => ({
  platformAccountId: `union-${handle}`,
  appUserId: `open-${handle}`,
  handle,
  displayName: handle,
  avatarUrl: null,
  bio: null,
  profileUrl: null,
  isVerified: false,
  followerCount: 10,
  followingCount: 1,
  likesCount: 100,
  postCount: 3,
})
const grant = (scopes: string[]): Grant => ({
  tokens: { accessToken: 'act', accessExpiresAt: new Date(), refreshToken: 'rft', refreshExpiresAt: new Date() },
  scopes,
})
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const connect = async (handle: string, scopes = ['video.list'], features: ConnectFeature[] = ['view']) =>
  (await finishConnect({ userId: 'u1', brandId: 'b1', platform: 'tiktok', profile: profile(handle), grant: grant(scopes), features }))
    .outcome

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'dana@example.com')`)
  harness.current.sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana')`)
})

describe('finishConnect', () => {
  it('creates the account, an active connection and sealed tokens', async () => {
    expect(await connect('dana')).toBe('connected')
    expect(rows(`SELECT platform_account_id, app_user_id, handle FROM social_account`)).toEqual([
      { platform_account_id: 'union-dana', app_user_id: 'open-dana', handle: 'dana' },
    ])
    expect(rows(`SELECT status, scopes FROM social_connection`)).toEqual([{ status: 'active', scopes: 'video.list' }])
    expect(rows(`SELECT substr(access_token, 1, 3) AS prefix FROM connection_token`)).toEqual([{ prefix: 'v1.' }])
  })

  it('with comment auto-replies on, keeps only the latest grant, so a permission unticked on a reconnect is off', async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true' })
    try {
      await connect('dana', ['user.info.basic', 'video.list', 'video.publish'], ['view', 'publish'])
      await connect('dana', ['user.info.basic', 'video.list'], ['view', 'publish'])
      expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'user.info.basic video.list' }])
      // Posting is still picked, but nothing reads it as granted.
      const [{ id, accountId, scopes }] = rows(`SELECT id, social_account_id AS accountId, scopes FROM social_connection`) as { id: string; accountId: string; scopes: string }[]
      expect(await grantedScopes({ connectionId: id, platform: 'tiktok', scopes })).toEqual(['user.info.basic', 'video.list'])
      const noRefresh = () => Promise.reject(new Error('no refresh'))
      await expect(getAccessToken(accountId as never, noRefresh, () => 0, ['video.publish'], 'publish')).rejects.toMatchObject({ kind: 'auth_invalid' })
    } finally {
      Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    }
  })

  it('reports an account the brand already has, keeps the union of its grants (flag off), and takes the new features as they are', async () => {
    await connect('dana', ['user.info.basic', 'video.publish'], ['view', 'publish'])
    expect(await connect('dana', ['user.info.basic', 'video.list'])).toBe('already_connected')
    expect(rows(`SELECT count(*) AS n FROM social_connection`)).toEqual([{ n: 1 }])
    // A reconnect never shrinks the stored scopes, so the token picker never loses one…
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'user.info.basic video.publish video.list' }])
    expect(rows(`SELECT feature FROM social_connection_feature`)).toEqual([{ feature: 'view' }])
    // …and the new selection decides what the features may use: posting is off.
    const [{ id, scopes }] = rows(`SELECT id, scopes FROM social_connection`) as { id: string; scopes: string }[]
    expect(await grantedScopes({ connectionId: id, platform: 'tiktok', scopes })).toEqual(['user.info.basic', 'video.list'])
  })

  it('gates viewing and the token picker on the picked features, not the stored scopes, and keeps legacy rows as they were', async () => {
    const VIEW = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list']
    await connect('dana', VIEW, ['view'])
    await connect('dana', ['user.info.basic', 'video.publish'], ['publish'])
    const views = () => harness.current.db.select({ id: socialConnection.id }).from(socialConnection).where(viewGranted()).all()
    expect(await views()).toEqual([])
    const [{ accountId }] = rows(`SELECT social_account_id AS accountId FROM social_connection`) as { accountId: string }[]
    const noRefresh = () => Promise.reject(new Error('no refresh'))
    await expect(getAccessToken(accountId as never, noRefresh, () => 0, VIEW, 'view')).rejects.toMatchObject({ kind: 'auth_invalid' })
    expect(await getAccessToken(accountId as never, noRefresh, () => 0, ['video.publish'], 'publish')).toBe('act')
    // A connection from before the picker has no picks: its scopes alone decide, as they did.
    harness.current.sqlite.exec(`DELETE FROM social_connection_feature`)
    expect(await views()).toHaveLength(1)
  })

  it('never carries comment replies over a reconnect: only the latest grant turns them on', async () => {
    const IG = ['instagram_basic', 'instagram_manage_insights']
    const REPLIES = ['instagram_manage_comments', 'instagram_manage_messages']
    const instagram = (scopes: string[], features: ConnectFeature[]) =>
      finishConnect({ userId: 'u1', brandId: 'b1', platform: 'instagram', profile: profile('ig'), grant: grant(scopes), features })
    await instagram([...IG, ...REPLIES], ['view', 'replies'])
    await instagram([...IG, 'instagram_manage_comments'], ['view', 'replies'])
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_manage_comments' }])
    const replying = () => harness.current.db.select({ id: socialConnection.id }).from(socialConnection).where(repliesGranted())
    expect(await replying()).toEqual([])
    // Granted again, but dropped from the picks: still off.
    await instagram([...IG, ...REPLIES], ['view'])
    expect(await replying()).toEqual([])
  })

  it("gives the sync each connection's grant as its picks allow", async () => {
    const VIEW = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list']
    await connect('dana', [...VIEW, 'video.publish'], ['publish'])
    const [{ accountId }] = rows(`SELECT social_account_id AS accountId FROM social_connection`) as { accountId: string }[]
    expect((await syncTarget(accountId as never)).grants).toEqual([['user.info.basic', 'video.publish']])
  })

  it("doesn't erase the shared profile when a connect could only read who the account is", async () => {
    await connect('dana', ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list'])
    await finishConnect({
      userId: 'u1',
      brandId: 'b1',
      platform: 'tiktok',
      profile: { ...profile('dana'), handle: null, bio: null, followerCount: null, displayName: 'Dana New' },
      grant: grant(['user.info.basic', 'video.publish']),
      features: ['publish'],
    })
    expect(rows(`SELECT handle, follower_count AS followers, display_name AS name FROM social_account`)).toEqual([
      { handle: 'dana', followers: 10, name: 'Dana New' },
    ])
  })

  it('brings a needs_reauth connection back to active on the same row, with new tokens', async () => {
    await connect('dana')
    const [{ id }] = rows(`SELECT id FROM social_connection`) as Array<{ id: string }>
    await markNeedsReauth(id as never)
    expect(rows(`SELECT count(*) AS n FROM connection_token`)).toEqual([{ n: 0 }])
    expect(await connect('dana')).toBe('connected')
    expect(rows(`SELECT id, status FROM social_connection`)).toEqual([{ id, status: 'active' }])
    expect(rows(`SELECT count(*) AS n FROM connection_token`)).toEqual([{ n: 1 }])
  })

  it('adds a second account of the same platform as its own connection', async () => {
    await connect('dana')
    expect(await connect('cooks')).toBe('connected')
    expect(rows(`SELECT count(*) AS n FROM social_connection WHERE status = 'active'`)).toEqual([{ n: 2 }])
  })
})
