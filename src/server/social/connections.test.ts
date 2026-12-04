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

  it('reports an account the brand already has, and takes the new grant and features as they are', async () => {
    await connect('dana', ['user.info.basic', 'video.publish'], ['view', 'publish'])
    expect(await connect('dana', ['video.list'])).toBe('already_connected')
    expect(rows(`SELECT count(*) AS n FROM social_connection`)).toEqual([{ n: 1 }])
    // The scopes describe the token stored with them, which is the new one.
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'video.list' }])
    expect(rows(`SELECT feature FROM social_connection_feature`)).toEqual([{ feature: 'view' }])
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
