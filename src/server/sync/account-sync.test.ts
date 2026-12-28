import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import { finishConnect } from '#/server/social/connections'
import type { Grant, PlatformProfile, SocialAccountId } from '#/server/social/types'
import { YOUTUBE_ANALYTICS_SCOPE, YOUTUBE_READ_SCOPE, youtubeExchangeCode } from '#/server/social/youtube'
import { startFakeYoutube } from '../../../scripts/fake-youtube'
import { avatarKey } from './avatars'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('cloudflare:workflows', () => ({ NonRetryableError: class NonRetryableError extends Error {} }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { AccountSyncWorkflow } = await import('./account-sync')

const V1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 1, 1, 1])
const V2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 2, 2, 2, 2])
let version: 'v1' | 'v2' = 'v1'

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const json = (body: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))

  if (url.pathname === '/avatar/v1.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(V1)
  if (url.pathname === '/avatar/v2.jpg') return void res.writeHead(200, { 'content-type': 'image/jpeg' }).end(V2)
  const avatarUrl = `http://localhost:${(server.address() as AddressInfo).port}/avatar/${version === 'v1' ? 'v1.png' : 'v2.jpg'}`

  if (url.pathname === '/v2/user/info/') {
    return void json({
      data: { user: { open_id: 'open-1', union_id: 'union-1', username: 'dana', display_name: 'Dana', avatar_url: avatarUrl } },
    })
  }
  if (url.pathname === '/v2/video/list/') {
    return void json({ data: { videos: [], cursor: 0, has_more: false } })
  }
  if (url.pathname === '/v27.0/178414001') {
    return void json({ id: '178414001', username: 'dana.ig', name: 'Dana IG', profile_picture_url: avatarUrl })
  }
  if (url.pathname === '/v27.0/178414001/media') {
    return void json({ data: [] })
  }
  if (url.pathname === '/v27.0/615500001') {
    const fields = url.searchParams.get('fields') ?? ''
    if (fields === 'access_token') return void json({ access_token: 'page-tok' })
    return void json({ id: '615500001', name: 'Dana Page', picture: { data: { url: avatarUrl } } })
  }
  if (url.pathname === '/v27.0/615500001/published_posts') {
    return void json({ data: [] })
  }
  res.writeHead(404).end('Not found')
})
await new Promise<void>((resolve) => server.listen(0, resolve))
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
afterAll(() => {
  server.close()
})

const bucket = new Map<string, { body: ArrayBuffer; contentType?: string }>()

beforeEach(() => {
  version = 'v1'
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'dana@example.com');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
  `)
  Object.assign(env, {
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    TIKTOK_API_ORIGIN: origin,
    META_GRAPH_ORIGIN: origin,
    MEDIA: {
      put: async (key: string, body: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }) => {
        bucket.set(key, { body, contentType: options?.httpMetadata?.contentType })
      },
      delete: async (keys: string | string[]) => [keys].flat().forEach((key) => bucket.delete(key)),
      list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    },
  })
})

const step = {
  do: async <T>(_name: string, second: unknown, third?: () => Promise<T>): Promise<T> =>
    (typeof second === 'function' ? (second as () => Promise<T>) : third!)(),
}

async function runSync(accountId: SocialAccountId, timestamp: Date) {
  const workflow = new AccountSyncWorkflow({} as ExecutionContext, env)
  await workflow.run(
    { payload: { accountId }, timestamp, instanceId: `sync-${timestamp.getTime()}`, workflowName: 'glendy-account-sync' },
    step as never,
  )
}

const baseProfile = (platformAccountId: string): PlatformProfile => ({
  platformAccountId,
  appUserId: null,
  handle: null,
  displayName: null,
  avatarUrl: null,
  bio: null,
  profileUrl: null,
  isVerified: null,
  followerCount: null,
  followingCount: null,
  likesCount: null,
  postCount: null,
})

const grant = (scopes: string[]): Grant => ({
  tokens: { accessToken: 'tok', accessExpiresAt: new Date(Date.now() + 3_600_000), refreshToken: null, refreshExpiresAt: null },
  scopes,
})

describe('AccountSyncWorkflow avatar mirroring', () => {
  it.each([
    ['tiktok', 'union-1', ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.list']],
    ['instagram', '178414001', ['instagram_basic', 'instagram_manage_insights']],
    ['facebook', '615500001', ['pages_show_list', 'pages_read_engagement']],
  ] as const)('downloads %s avatar on initial sync and overwrites it on re-sync', async (platform, platformAccountId, scopes) => {
    const { accountId } = await finishConnect({
      userId: 'u1',
      brandId: 'b1',
      platform,
      profile: baseProfile(platformAccountId),
      grant: grant([...scopes]),
      features: ['view'],
    })

    // Initial sync stores v1.
    const t1 = new Date('2026-12-19T00:00:00Z')
    const t2 = new Date('2026-12-19T08:00:00Z')
    version = 'v1'
    await runSync(accountId, t1)
    const key = avatarKey(accountId)
    expect(bucket.get(key)?.contentType).toBe('image/png')
    expect(Buffer.from(bucket.get(key)?.body ?? new ArrayBuffer(0))).toEqual(V1)
    expect(harness.current.sqlite.prepare(`SELECT avatar_key, avatar_updated_at FROM social_account WHERE id = ?`).get(accountId)).toEqual({
      avatar_key: key,
      avatar_updated_at: t1.getTime(),
    })

    // Re-sync downloads the updated v2 picture and overwrites R2 in place.
    version = 'v2'
    await runSync(accountId, t2)
    expect(bucket.get(key)?.contentType).toBe('image/jpeg')
    expect(Buffer.from(bucket.get(key)?.body ?? new ArrayBuffer(0))).toEqual(V2)
    expect(harness.current.sqlite.prepare(`SELECT avatar_key, avatar_updated_at FROM social_account WHERE id = ?`).get(accountId)).toEqual({
      avatar_key: key,
      avatar_updated_at: t2.getTime(),
    })
  })
})

describe('AccountSyncWorkflow on YouTube', () => {
  async function connectDana(google: string, granted: string[], token: Partial<Grant['tokens']> = {}) {
    Object.assign(env, { YOUTUBE_API_BASE_URL: google, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' })
    const decide = `${google}/__fake/decide?${new URLSearchParams([['redirect_uri', 'http://localhost/cb'], ['account', 'dana'], ...granted.map((s) => ['scope', s])])}`
    const back = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? '')
    const { tokens, scopes } = await youtubeExchangeCode(back.searchParams.get('code') ?? '', 'http://localhost/cb')
    return finishConnect({ userId: 'u1', brandId: 'b1', platform: 'youtube', profile: baseProfile('UCdana'), grant: { tokens: { ...tokens, ...token }, scopes }, features: ['view'] })
  }
  const fakeGoogle = async () => {
    const youtube = await startFakeYoutube(0)
    return { youtube, google: `http://localhost:${(youtube.address() as AddressInfo).port}` }
  }

  it('imports the videos without shares when only the analytics permission was declined', async () => {
    const { youtube, google } = await fakeGoogle()
    const { accountId } = await connectDana(google, [YOUTUBE_READ_SCOPE])
    await runSync(accountId, new Date('2026-12-19T00:00:00Z'))
    youtube.close()
    expect(harness.current.sqlite.prepare(`SELECT count(*) AS posts, sum(view_count > 0) AS viewed, count(share_count) AS shared FROM post_metric_snapshot`).get()).toEqual({ posts: 53, viewed: 53, shared: 0 })
  })

  it('leaves no file behind when the channel is deleted while its covers are being stored', async () => {
    const { youtube, google } = await fakeGoogle()
    const { accountId } = await connectDana(google, [YOUTUBE_READ_SCOPE])
    const put = env.MEDIA.put.bind(env.MEDIA)
    let stored = 0
    env.MEDIA.put = (async (...args: Parameters<typeof put>) => {
      if (args[0].endsWith('/cover') && !stored++) harness.current.sqlite.exec(`DELETE FROM social_account`)
      return put(...args)
    }) as typeof env.MEDIA.put
    await runSync(accountId, new Date('2026-12-19T00:00:00Z')).catch(() => {})
    youtube.close()
    expect(stored).toBeGreaterThan(0)
    expect(bucket.size).toBe(0)
  })

  it("imports the channel, its public videos with their covers, and today's counts, and refreshes the token when it expired", async () => {
    const { youtube, google } = await fakeGoogle()
    const { accountId } = await connectDana(google, [YOUTUBE_READ_SCOPE, YOUTUBE_ANALYTICS_SCOPE], { accessToken: 'expired', accessExpiresAt: new Date(Date.now() - 1000) })
    await runSync(accountId, new Date('2026-12-19T00:00:00Z'))
    youtube.close()

    const { sqlite } = harness.current
    expect(sqlite.prepare(`SELECT handle, display_name, follower_count, post_count FROM social_account`).get()).toEqual({ handle: 'danakim', display_name: 'Dana Kim', follower_count: 12_300, post_count: 53 })
    expect(sqlite.prepare(`SELECT count(*) AS posts, count(cover_key) AS covers FROM post`).get()).toEqual({ posts: 53, covers: 53 })
    expect(
      sqlite.prepare(`SELECT p.title, s.view_count, s.like_count, s.comment_count, s.share_count FROM post p JOIN post_metric_snapshot s ON s.post_id = p.id WHERE p.platform_post_id = 'dana-video-3'`).get(),
    ).toEqual({ title: 'YouTube video 3', view_count: 4000, like_count: 400, comment_count: 40, share_count: 3 })
  })
})
