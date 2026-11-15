import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { startFakeMeta } from '../../../scripts/fake-meta'
import {
  META_SCOPES,
  metaAuthorizeUrl,
  metaContainerStatus,
  metaInstagramContainer,
  metaInstagramPermalink,
  metaInstagramPublish,
  metaPageToken,
  metaPageVideo,
  metaPageVideoStatus,
  metaExchangeCode,
  metaInstagramAccount,
  metaInstagramAccounts,
  metaInstagramPosts,
  metaPage,
  metaPagePosts,
  metaPages,
  metaRevoke,
} from './meta'
import type { PlatformPost } from './types'

const server = await startFakeMeta(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
const redirectUri = 'http://localhost/callback'

beforeAll(() => {
  Object.assign(env, {
    META_AUTH_ORIGIN: origin,
    META_GRAPH_ORIGIN: origin,
    META_APP_ID: 'app',
    META_APP_SECRET: 'secret',
    META_INSTAGRAM_CONFIG_ID: 'fake-instagram-config',
    META_PAGES_CONFIG_ID: 'fake-pages-config',
  })
})
afterAll(() => {
  server.close()
})

async function tokenFor(shared: Record<string, string[]>) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: redirectUri, state: 's' }).toString()
  for (const [kind, keys] of Object.entries(shared)) for (const key of keys) decide.searchParams.append(kind, key)
  const location = (await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? ''
  const code = new URL(location).searchParams.get('code') ?? ''
  return (await metaExchangeCode('instagram')(code, redirectUri)).tokens.accessToken
}

describe('metaAuthorizeUrl', () => {
  it("asks for each card's own configuration", () => {
    expect(metaAuthorizeUrl('instagram', 's', redirectUri).searchParams.get('config_id')).toBe('fake-instagram-config')
    expect(metaAuthorizeUrl('facebook', 's', redirectUri).searchParams.get('config_id')).toBe('fake-pages-config')
  })
})

describe('metaExchangeCode', () => {
  it('returns a system user token with no expiry and no refresh token, and the configuration scopes', async () => {
    const decide = new URL('/__fake/decide', origin)
    decide.search = new URLSearchParams({ redirect_uri: redirectUri, state: 's', instagram: 'studio' }).toString()
    const code = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? '').searchParams.get('code') ?? ''
    const grant = await metaExchangeCode('instagram')(code, redirectUri)
    expect(grant).toMatchObject({ tokens: { accessExpiresAt: null, refreshToken: null }, scopes: [...META_SCOPES.instagram] })
    await expect(metaExchangeCode('instagram')(code, redirectUri)).rejects.toMatchObject({ kind: 'bad_response' })
  })
})

describe('metaInstagramAccounts', () => {
  it('lists every shared account and keeps 17-digit ids exact', async () => {
    const accounts = await metaInstagramAccounts(await tokenFor({ instagram: ['studio', 'makes'] }))
    expect(accounts.map((a) => a.platformAccountId)).toEqual(['17841400123456789', '17841400123456790'])
    expect(accounts[0]).toEqual({
      platformAccountId: '17841400123456789',
      appUserId: null,
      handle: 'dana.studio',
      displayName: 'Dana Studio',
      avatarUrl: null,
      bio: 'Studio vlogs',
      profileUrl: 'https://www.instagram.com/dana.studio/',
      isVerified: null,
      followerCount: 12_300,
      followingCount: 210,
      likesCount: null,
      postCount: 30,
    })
  })

  it('maps an invalid token to auth_invalid', async () => {
    await expect(metaInstagramAccounts('EAAbogus')).rejects.toMatchObject({ kind: 'auth_invalid', detail: { code: 190 } })
  })
})

describe('metaPages', () => {
  it('lists the shared Pages', async () => {
    expect(await metaPages(await tokenFor({ page: ['bakery'] }))).toEqual([
      {
        platformAccountId: '61550000000001',
        appUserId: null,
        handle: null,
        displayName: "Dana's Bakery",
        avatarUrl: null,
        bio: 'Fresh bread daily',
        profileUrl: 'https://www.facebook.com/danasbakery',
        isVerified: null,
        followerCount: 5_400,
        followingCount: null,
        likesCount: 5_100,
        postCount: null,
      },
    ])
  })

  it('returns nothing when no Page was shared', async () => {
    expect(await metaPages(await tokenFor({ instagram: ['studio'] }))).toEqual([])
  })
})

describe('metaInstagramPosts', () => {
  it('pages through every post, newest first, with insights, surfaces and covers', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    const now = new Date('2026-11-14T12:00:00Z')
    const posts: PlatformPost[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const page = await metaInstagramPosts(token, '17841400123456789', cursor, now)
      posts.push(...page.posts)
      cursor = page.next
      pages++
    } while (cursor)
    expect(pages).toBe(2)
    expect(posts).toHaveLength(30)
    expect(new Set(posts.map((p) => p.platformPostId)).size).toBe(30)
    expect(posts[0].platformPostId).toBe('17841400123456789000')
    expect(posts[0]).toMatchObject({
      mediaType: 'video',
      surface: 'reel',
      caption: 'Post 0',
      postedAt: new Date('2026-11-01T00:00:00Z'),
      cover: { url: expect.stringContaining('/__fake/cover/'), expiresAt: new Date(0x7fffffff * 1000) },
      metrics: { viewCount: 100, likeCount: 10, commentCount: 1, shareCount: 2, saveCount: 1, reach: 80 },
    })
    expect(posts.slice(1, 3).map((p) => [p.mediaType, p.surface])).toEqual([
      ['image', 'feed'],
      ['carousel', 'feed'],
    ])
  })
})

describe('metaPagePosts', () => {
  it("reads the Page's posts with its own token, mapping media types and engagement", async () => {
    const posts = (await metaPagePosts(await tokenFor({ page: ['bakery'] }), '61550000000001', null)).posts
    expect(posts.map((p) => p.mediaType)).toEqual(['image', 'link', 'text', 'carousel'])
    expect(posts[0]).toMatchObject({
      platformPostId: '61550000000001_100',
      permalink: 'https://www.facebook.com/61550000000001/posts/100',
      caption: 'Page post 0',
      metrics: { viewCount: null, likeCount: 5, commentCount: 0, shareCount: 3, saveCount: null, reach: null },
    })
    expect(posts[1].metrics.shareCount).toBe(0)
    expect(posts[1].cover).toBeNull()
  })

  it('still imports posts when Graph refuses the reaction and comment totals', async () => {
    const token = await tokenFor({ page: ['bakery'] })
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (url: URL) =>
      url.searchParams.get('fields')?.includes('reactions.summary')
        ? Response.json({ error: { message: "(#10) This endpoint requires the 'pages_read_user_content' permission", type: 'OAuthException', code: 10 } }, { status: 400 })
        : realFetch(url),
    )
    const posts = (await metaPagePosts(token, '61550000000001', null)).posts
    vi.unstubAllGlobals()
    expect(posts).toHaveLength(4)
    expect(posts[0].metrics).toMatchObject({ likeCount: null, commentCount: null, shareCount: 3 })
  })
})

describe('profile by id', () => {
  it('fetches one Instagram account or Page for the sync', async () => {
    expect((await metaInstagramAccount(await tokenFor({ instagram: ['makes'] }), '17841400123456790')).handle).toBe('dana.makes')
    expect((await metaPage(await tokenFor({ page: ['bakery'] }), '61550000000001')).displayName).toBe("Dana's Bakery")
  })
})

describe('metaRevoke', () => {
  it('invalidates the login token, after which Graph rejects it', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    await metaRevoke(token)
    await expect(metaInstagramAccounts(token)).rejects.toMatchObject({ kind: 'auth_invalid' })
    await expect(metaRevoke(token)).rejects.toMatchObject({ kind: 'auth_invalid' })
  })
})

describe('publishing', () => {
  // Stands in for Glendy's signed media URL: a PNG at /png, a JPEG anywhere else.
  const files = createServer((req, res) => {
    const png = req.url === '/png'
    res.writeHead(200, { 'content-type': png ? 'image/png' : 'image/jpeg' }).end(Buffer.from([0xff, 0xd8, 0xff]))
  })
  const fileUrl = (path: string) => `http://localhost:${(files.address() as AddressInfo).port}${path}`
  beforeAll(() => new Promise<void>((resolve) => files.listen(0, resolve)))
  afterAll(() => {
    files.close()
  })
  const studio = '17841400123456789'

  it('creates a container, waits for it to finish, publishes it and reads the permalink, with 18-digit ids intact', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    const container = await metaInstagramContainer(token, studio, { kind: 'image', url: fileUrl('/jpg'), caption: 'Hi' })
    expect(container).toMatch(/^\d{18}$/)
    expect(await metaContainerStatus(token, container)).toMatchObject({ statusCode: 'FINISHED' })
    const mediaId = await metaInstagramPublish(token, studio, container)
    expect(mediaId).toMatch(/^\d{18}$/)
    expect(await metaInstagramPermalink(token, mediaId)).toMatch(/^https:\/\/www\.instagram\.com\/p\/fake\d{4}\/$/)
  })

  it("keeps Graph's code and subcode when Instagram refuses a file", async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    await expect(metaInstagramContainer(token, studio, { kind: 'image', url: fileUrl('/png'), caption: '' })).rejects.toMatchObject({
      kind: 'bad_response',
      detail: { code: 36001, subcode: 2207005 },
    })
  })

  it('posts a Page video with the Page token and reports processing, then ready with an absolute permalink', async () => {
    const token = await tokenFor({ page: ['bakery'] })
    const pageToken = await metaPageToken(token, '61550000000001')
    const videoId = await metaPageVideo(pageToken, '61550000000001', fileUrl('/mp4'), 'Hi')
    expect(await metaPageVideoStatus(pageToken, videoId)).toMatchObject({ state: 'processing' })
    expect(await metaPageVideoStatus(pageToken, videoId)).toEqual({
      state: 'ready',
      videoStatus: 'ready',
      permalink: `https://www.facebook.com/61550000000001/videos/${videoId}/`,
    })
  })
})
