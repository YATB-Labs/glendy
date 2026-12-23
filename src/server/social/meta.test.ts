import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FAKE_META_POSTS, startFakeMeta } from '../../../scripts/fake-meta'
import {
  metaAuthorizeUrl,
  metaContainerStatus,
  metaInstagramCarousel,
  metaInstagramContainer,
  metaInstagramPermalink,
  metaInstagramPublish,
  metaPageMultiPhoto,
  metaPageToken,
  metaPageUnpublishedPhoto,
  metaPageReelFinish,
  metaPageReelStart,
  metaPageReelStatus,
  metaPageReelUpload,
  metaPageVideoPermalink,
  metaPageVideoThumbnail,
  metaExchangeCode,
  metaGrantedScopes,
  metaInstagramAccount,
  metaInstagramAccounts,
  metaInstagramPosts,
  metaPage,
  metaPagePosts,
  metaPages,
  metaPrivateReply,
  metaRevoke,
} from './meta'
import type { PlatformPost } from './types'

const server = await startFakeMeta(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
const redirectUri = 'http://localhost/callback'

async function until(check: () => Promise<boolean>) {
  for (let n = 0; n < 5 && !(await check()); n++);
}

beforeAll(() => {
  Object.assign(env, {
    META_AUTH_ORIGIN: origin,
    META_GRAPH_ORIGIN: origin,
    META_APP_ID: 'app',
    META_APP_SECRET: 'secret',
    META_INSTAGRAM_CONFIG_ID: 'fake-instagram-config',
    META_PAGES_CONFIG_ID: 'fake-pages-config',
    META_INSTAGRAM_VIEW_CONFIG_ID: '',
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
  return (await metaExchangeCode(code, redirectUri, [])).tokens.accessToken
}

const IG = ['instagram_basic', 'instagram_manage_insights', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_messages']

describe('metaAuthorizeUrl', () => {
  const config = (platform: 'instagram' | 'facebook', features: ('view' | 'publish' | 'replies')[]) =>
    metaAuthorizeUrl(platform, 's', redirectUri, features).searchParams.get('config_id')

  it("asks for each selection's own configuration, and never a broader one", () => {
    Object.assign(env, { META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: 'fake-instagram-view-publish-comments-config' })
    expect(config('instagram', ['view', 'publish'])).toBe('fake-instagram-config')
    expect(config('instagram', ['publish', 'replies', 'view'])).toBe('fake-instagram-view-publish-comments-config')
    // Unset: nothing to ask for, rather than the view-and-post configuration.
    expect(config('instagram', ['view'])).toBe('')
    expect(config('facebook', ['view', 'publish'])).toBe('fake-pages-config')
  })
})

async function codeFor(permissions?: string[]) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: redirectUri, state: 's', instagram: 'studio' }).toString()
  for (const p of permissions ?? []) decide.searchParams.append('permission', p)
  return new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? '').searchParams.get('code') ?? ''
}

describe('metaExchangeCode', () => {
  it('returns a system user token with no expiry and no refresh token, and only the requested scopes it was granted', async () => {
    const code = await codeFor()
    const grant = await metaExchangeCode(code, redirectUri, ['instagram_basic', 'instagram_manage_insights'])
    expect(grant).toMatchObject({ tokens: { accessExpiresAt: null, refreshToken: null }, scopes: ['instagram_basic', 'instagram_manage_insights'] })
    await expect(metaExchangeCode(code, redirectUri, [])).rejects.toMatchObject({ kind: 'bad_response' })
  })

  it('records a partial grant as it is, not the configuration list', async () => {
    const granted = ['instagram_basic', 'instagram_manage_insights', 'instagram_manage_comments']
    const grant = await metaExchangeCode(await codeFor(granted), redirectUri, IG)
    expect(grant.scopes).toEqual(granted)
  })

  it('falls back to /me/permissions when debug_token cannot answer', async () => {
    await fetch(new URL('/__fake/debug-token?down=1', origin), { method: 'POST' })
    try {
      const grant = await metaExchangeCode(await codeFor(['instagram_basic']), redirectUri, IG)
      expect(grant.scopes).toEqual(['instagram_basic'])
    } finally {
      await fetch(new URL('/__fake/debug-token?down=0', origin), { method: 'POST' })
    }
  })

  describe("when Meta's lookups don't say", () => {
    const fake = (params: string) => fetch(new URL(`/__fake/debug-token?${params}`, origin), { method: 'POST' })
    afterEach(() => fake('down=0&empty=0&permissions-empty=0'))
    const ASSUMED = ['instagram_basic', 'instagram_manage_insights', 'instagram_content_publish']

    it("assumes the configuration's permissions when both list none, except comment replies, which need Meta's word", async () => {
      await fake('empty=1&permissions-empty=1')
      expect((await metaExchangeCode(await codeFor(), redirectUri, IG)).scopes).toEqual(ASSUMED)
      const pages = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management']
      expect((await metaExchangeCode(await codeFor(), redirectUri, pages)).scopes).toEqual(pages)
    })

    it('asks /me/permissions when debug_token lists none', async () => {
      await fake('empty=1')
      expect((await metaExchangeCode(await codeFor(['instagram_basic', 'instagram_manage_comments']), redirectUri, IG)).scopes).toEqual([
        'instagram_basic',
        'instagram_manage_comments',
      ])
    })

    it('assumes the same when debug_token fails and /me/permissions lists none', async () => {
      await fake('down=1&permissions-empty=1')
      expect((await metaExchangeCode(await codeFor(), redirectUri, IG)).scopes).toEqual(ASSUMED)
    })
  })

  it('refuses a token debug_token calls invalid, which comes without an app_id', async () => {
    await expect(metaGrantedScopes('EAAbogus')).rejects.toMatchObject({ kind: 'auth_invalid', detail: { code: 'debug_token' } })
  })

  it('refuses a token that debug_token says belongs to another app', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    Object.assign(env, { META_APP_ID: 'other-app' })
    try {
      await expect(metaGrantedScopes(token)).rejects.toMatchObject({ kind: 'auth_invalid' })
    } finally {
      Object.assign(env, { META_APP_ID: 'app' })
    }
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
      avatarUrl: `${origin}/__fake/avatar/17841400123456789.png`,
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
        avatarUrl: `${origin}/__fake/avatar/61550000000001.png`,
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
      metrics: {
        viewCount: 130,
        likeCount: 11,
        commentCount: 2,
        shareCount: 2,
        saveCount: 1,
        reach: 80,
        instagramViewCount: 100,
        instagramLikeCount: 10,
        instagramCommentCount: 1,
        facebookViewCount: 30,
      },
    })
    // Not on Facebook, so Graph refuses facebook_views: the totals are still read.
    expect(posts[1].metrics).toMatchObject({ viewCount: 200, likeCount: 20, reach: 160, instagramViewCount: 200, facebookViewCount: null })
    expect(posts.slice(1, 3).map((p) => [p.mediaType, p.surface])).toEqual([
      ['image', 'feed'],
      ['carousel', 'feed'],
    ])
  })

  it.each([
    ['an unsupported metric', 100],
    ['a missing permission', 10],
  ])('keeps the Instagram-only counts when Graph refuses the totals for %s', async (_reason, code) => {
    const token = await tokenFor({ instagram: ['studio'] })
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (url: URL) =>
      url.searchParams.get('metric')?.includes('total_')
        ? Response.json({ error: { message: `(#${code}) Refused`, type: 'OAuthException', code } }, { status: 400 })
        : realFetch(url),
    )
    const { posts } = await metaInstagramPosts(token, '17841400123456789', null)
    vi.unstubAllGlobals()
    expect(posts[0].metrics).toEqual({
      viewCount: 100,
      likeCount: 10,
      commentCount: 1,
      shareCount: 2,
      saveCount: 1,
      reach: 80,
      instagramViewCount: 100,
      instagramLikeCount: 10,
      instagramCommentCount: 1,
      facebookViewCount: null,
    })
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

  it('makes a carousel of finished child containers, publishes it as one post and reads its permalink', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    const child = (kind: 'image' | 'video', path: string) => metaInstagramContainer(token, studio, { kind, url: fileUrl(path), carouselItem: true })
    const [photo, video] = [await child('image', '/one'), await child('video', '/two')]
    // Children that are still processing can't be put in a carousel yet.
    await expect(metaInstagramCarousel(token, studio, [photo, video], 'Two slides')).rejects.toMatchObject({ detail: { code: 9007, subcode: 2207027 } })
    expect(await metaContainerStatus(token, photo)).toMatchObject({ statusCode: 'FINISHED' })
    expect(await metaContainerStatus(token, video)).toMatchObject({ statusCode: 'IN_PROGRESS' })
    expect(await metaContainerStatus(token, video)).toMatchObject({ statusCode: 'FINISHED' })
    const carousel = await metaInstagramCarousel(token, studio, [video, photo], 'Two slides')
    expect(carousel).toMatch(/^\d{18}$/)
    // A child posts only inside its carousel; the carousel takes a check to finish.
    await expect(metaInstagramPublish(token, studio, photo)).rejects.toMatchObject({ detail: { code: 9007 } })
    await expect(metaInstagramPublish(token, studio, carousel)).rejects.toMatchObject({ detail: { code: 9007 } })
    expect(await metaContainerStatus(token, carousel)).toMatchObject({ statusCode: 'IN_PROGRESS' })
    expect(await metaContainerStatus(token, carousel)).toMatchObject({ statusCode: 'FINISHED' })
    const mediaId = await metaInstagramPublish(token, studio, carousel)
    expect(await metaInstagramPermalink(token, mediaId)).toMatch(/^https:\/\/www\.instagram\.com\/p\/fake\d{4}\/$/)
    const post = FAKE_META_POSTS.find((p) => p.id === mediaId)
    expect(post).toMatchObject({ kind: 'instagram_carousel', caption: 'Two slides' })
    expect(post?.items?.map((i) => [i.kind, i.url])).toEqual([['video', fileUrl('/two')], ['image', fileUrl('/one')]])
  })

  it('refuses a carousel of fewer than 2 children, or of containers that are not carousel items', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    const item = await metaInstagramContainer(token, studio, { kind: 'image', url: fileUrl('/one'), carouselItem: true })
    const single = await metaInstagramContainer(token, studio, { kind: 'image', url: fileUrl('/one'), caption: '' })
    await metaContainerStatus(token, item)
    await metaContainerStatus(token, single)
    await expect(metaInstagramCarousel(token, studio, [item], '')).rejects.toMatchObject({ detail: { code: 100 } })
    await expect(metaInstagramCarousel(token, studio, [item, single], '')).rejects.toMatchObject({ detail: { code: 100 } })
  })

  it('refuses what Instagram refuses in a carousel item: a Reel, a caption, or a repeated child', async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    const post = (params: Record<string, string>) =>
      fetch(new URL(`/v27.0/${studio}/media`, env.META_GRAPH_ORIGIN), {
        method: 'POST',
        body: new URLSearchParams({ access_token: token, is_carousel_item: 'true', ...params }),
      }).then((r) => r.status)
    expect(await post({ media_type: 'REELS', video_url: fileUrl('/two') })).toBe(400)
    expect(await post({ image_url: fileUrl('/one'), caption: 'Hi' })).toBe(400)
    const item = await metaInstagramContainer(token, studio, { kind: 'image', url: fileUrl('/one'), carouselItem: true })
    await metaContainerStatus(token, item)
    await expect(metaInstagramCarousel(token, studio, [item, item], '')).rejects.toMatchObject({ detail: { code: 100, subcode: 2207028 } })
  })

  it.each([
    ["Instagram's daily publishing limit", { code: 9, error_subcode: 2207042 }, 'rate_limited'],
    ["a Page's call limit", { code: 80001 }, 'rate_limited'],
    ['an error Meta marks transient, such as a media download timeout', { code: -2, error_subcode: 2207003, is_transient: true }, 'transient'],
  ])('maps %s', async (_, error, kind) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ error }), { status: 400 }))
    try {
      await expect(metaInstagramAccount('tok', studio)).rejects.toMatchObject({ kind })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("keeps Graph's code and subcode when Instagram refuses a file", async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    await expect(metaInstagramContainer(token, studio, { kind: 'image', url: fileUrl('/png'), caption: '' })).rejects.toMatchObject({
      kind: 'bad_response',
      detail: { code: 36001, subcode: 2207005 },
    })
  })

  it('posts a Reel: Meta fetches the file at the upload URL, then finish publishes it, processing, then ready', async () => {
    const page = '61550000000001'
    const pageToken = await metaPageToken(await tokenFor({ page: ['bakery'] }), page)
    const { videoId, uploadUrl } = await metaPageReelStart(pageToken, page)
    // An 18-digit id, past Number.MAX_SAFE_INTEGER, kept exact.
    expect(videoId).toMatch(/^\d{18}$/)
    await expect(metaPageReelFinish(pageToken, page, videoId, 'Hi')).rejects.toMatchObject({ detail: { code: 100 } })
    await expect(metaPageReelUpload('PAGEfake.other', uploadUrl, fileUrl('/mp4'))).rejects.toMatchObject({ kind: 'auth_invalid' })
    await metaPageReelUpload(pageToken, uploadUrl, fileUrl('/mp4'))
    await metaPageReelFinish(pageToken, page, videoId, 'Hi')
    expect(await metaPageReelStatus(pageToken, videoId)).toEqual({ state: 'processing', reason: null })
    expect(await metaPageReelStatus(pageToken, videoId)).toEqual({ state: 'ready', reason: null })
    expect(await metaPageVideoPermalink(pageToken, videoId)).toBe(`https://www.facebook.com/reel/${videoId}/`)
    expect(FAKE_META_POSTS.find((p) => p.id === videoId)).toMatchObject({ kind: 'page_reel', accountId: page, caption: 'Hi', url: fileUrl('/mp4') })
  })

  it("sends a Reel's cover and trial: thumb_offset, or cover_url in its place, and trial_params without share_to_feed", async () => {
    const token = await tokenFor({ instagram: ['studio'] })
    const reel = async (options: Parameters<typeof metaInstagramContainer>[2] & { caption: string }) => {
      const container = await metaInstagramContainer(token, studio, options)
      await until(async () => (await metaContainerStatus(token, container)).statusCode === 'FINISHED')
      const id = await metaInstagramPublish(token, studio, container)
      const { reel } = FAKE_META_POSTS.find((p) => p.id === id)!
      return { ...reel, cover: reel?.cover && reel.cover.contentType }
    }
    const video = { kind: 'video' as const, url: fileUrl('/mp4'), caption: 'Hi' }
    expect(await reel(video)).toEqual({ thumbOffset: null, cover: null, trialParams: null, shareToFeed: 'true' })
    expect(await reel({ ...video, reel: { thumbOffsetMs: 1200, graduation: 'MANUAL' } })).toEqual({
      thumbOffset: '1200',
      cover: null,
      trialParams: '{"graduation_strategy":"MANUAL"}',
      shareToFeed: null,
    })
    expect(await reel({ ...video, reel: { thumbOffsetMs: 1200, coverUrl: fileUrl('/cover.jpg'), graduation: 'SS_PERFORMANCE' } })).toEqual({
      thumbOffset: null,
      cover: 'image/jpeg',
      trialParams: '{"graduation_strategy":"SS_PERFORMANCE"}',
      shareToFeed: null,
    })
  })

  it("sets a published Page Reel's preferred thumbnail from a JPEG file, and reports a refusal", async () => {
    const page = '61550000000001'
    const pageToken = await metaPageToken(await tokenFor({ page: ['bakery'] }), page)
    const { videoId, uploadUrl } = await metaPageReelStart(pageToken, page)
    await metaPageReelUpload(pageToken, uploadUrl, fileUrl('/mp4'))
    await metaPageReelFinish(pageToken, page, videoId, 'Hi')
    await until(async () => (await metaPageReelStatus(pageToken, videoId)).state === 'ready')
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer
    await metaPageVideoThumbnail(pageToken, videoId, jpeg)
    const post = () => FAKE_META_POSTS.find((p) => p.id === videoId)!
    expect(post().thumbnail).toEqual({ bytes: Buffer.from(jpeg), type: 'image/jpeg', preferred: 'true' })
    await fetch(`${origin}/__fake/facebook/fail-thumbnail`, { method: 'POST' })
    await expect(metaPageVideoThumbnail(pageToken, videoId, jpeg)).rejects.toMatchObject({ kind: 'scope_missing', detail: { code: 200 } })
    expect(post().thumbnail).toBe('refused')
  })

  it('sends the Page token only to Meta upload host or the Graph origin', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      await expect(metaPageReelUpload('tok', 'https://evil.example/video-upload/1', fileUrl('/mp4'))).rejects.toMatchObject({ kind: 'bad_response' })
      await expect(metaPageReelUpload('tok', 'http://rupload.facebook.com/video-upload/1', fileUrl('/mp4'))).rejects.toMatchObject({ kind: 'bad_response' })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it.each([
    ['a processing error', { video_status: 'processing', processing_phase: { status: 'not_started', error: { message: 'Resolution too low.' } } }, 'Resolution too low.'],
    ['a failed upload', { video_status: 'upload_failed', uploading_phase: { status: 'error' } }, 'upload_failed'],
    ['an upload error list', { video_status: 'processing', uploading_phase: { status: 'in_progress', errors: [{ message: 'File not found.' }] } }, 'File not found.'],
    ['a publishing error', { video_status: 'ready', publishing_phase: { status: 'error', error: { message: 'Not allowed' } } }, 'Not allowed'],
  ])("reads %s as the Reel's failure, with Meta's reason", async (_, status, reason) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ status })))
    try {
      expect(await metaPageReelStatus('tok', '1')).toEqual({ state: 'failed', reason })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('posts unpublished Page photos as one feed post, in the order attached, and uses each photo once', async () => {
    const page = '61550000000001'
    const pageToken = await metaPageToken(await tokenFor({ page: ['bakery'] }), page)
    const [one, two] = [await metaPageUnpublishedPhoto(pageToken, page, fileUrl('/one')), await metaPageUnpublishedPhoto(pageToken, page, fileUrl('/two'))]
    // An unpublished photo is not on the Page until a post attaches it.
    expect(FAKE_META_POSTS.some((p) => p.id.endsWith(one) || p.id.endsWith(two))).toBe(false)
    const postId = await metaPageMultiPhoto(pageToken, page, [two, one], 'Two slides')
    expect(postId).toMatch(new RegExp(`^${page}_\\d{18}$`))
    const post = FAKE_META_POSTS.find((p) => p.id === postId)
    expect(post).toMatchObject({ kind: 'page_photos', accountId: page, caption: 'Two slides', permalink: `https://www.facebook.com/${postId}` })
    expect(post?.items?.map((i) => i.url)).toEqual([fileUrl('/two'), fileUrl('/one')])
    await expect(metaPageMultiPhoto(pageToken, page, [one], '')).rejects.toMatchObject({ detail: { code: 100 } })
    await expect(metaPageMultiPhoto(pageToken, page, ['17900000000000999'], '')).rejects.toMatchObject({ detail: { code: 100 } })
    await expect(metaPageMultiPhoto(pageToken, page, [], '')).rejects.toMatchObject({ detail: { code: 100 } })
  })

  it('passes an AbortSignal timeout on Graph calls and maps aborts to transient errors', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce((_input, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      return Promise.reject(new DOMException('The operation was aborted', 'TimeoutError'))
    })
    try {
      await expect(metaInstagramAccount('tok', studio)).rejects.toMatchObject({ kind: 'transient' })
    } finally {
      fetchSpy.mockRestore()
    }
  })
})

describe("Meta's usage headers", () => {
  type Entry = Record<string, unknown>
  let entries: Entry[]
  beforeEach(() => {
    entries = []
    for (const level of ['info', 'warn'] as const) vi.spyOn(console, level).mockImplementation((entry: unknown) => void entries.push({ level, ...(entry as Entry) }))
    return () => vi.restoreAllMocks()
  })
  const headers = {
    'x-app-usage': JSON.stringify({ call_count: 36, total_cputime: 98, total_time: 41 }),
    'x-business-use-case-usage': JSON.stringify({ '555000111': [{ type: 'messenger', call_count: 12, total_cputime: 1, total_time: 2, estimated_time_to_regain_access: 7 }] }),
  }
  const answers = (status: number, body: unknown, h: Record<string, string> = headers) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status, headers: h }))
  const refusal = { error: { code: 4, message: '(#4) Application request limit reached' } }
  const message = () => metaPrivateReply('secret-token', '17841400000000001', '17900000000000001', 'A private hello')

  it('logs a refused message with how much of each allowance is used, and nothing private', async () => {
    answers(403, refusal)
    await expect(message()).rejects.toThrow()
    expect(entries).toEqual([
      {
        level: 'warn', message: 'Meta API usage', operation: 'POST /:id/messages', http_status: 403, rate_limited: true, duration_ms: expect.any(Number),
        app_call_count: 36, app_total_cputime: 98, app_total_time: 41,
        messenger_call_count: 12, messenger_total_cputime: 1, messenger_total_time: 2, messenger_regain_access_minutes: 7,
      },
    ])
    expect(JSON.stringify(entries)).not.toMatch(/secret-token|private hello|17841400000000001|555000111/)
  })

  it('logs a message that went out, but a read only when it is refused', async () => {
    answers(200, { message_id: 'm', recipient_id: '1' })
    await message()
    expect(entries).toMatchObject([{ level: 'info', rate_limited: false, http_status: 200 }])
    answers(200, { id: '1' })
    await metaInstagramAccount('t', '1')
    expect(entries).toHaveLength(1)
    answers(400, refusal)
    await expect(metaInstagramAccount('t', '1')).rejects.toThrow()
    expect(entries[1]).toMatchObject({ level: 'warn', operation: 'GET /:id' })
  })

  it.each([{}, { 'x-app-usage': 'not json' }, { 'x-app-usage': '[]', 'x-business-use-case-usage': '{"1":[{"type":"a b"}]}' }])('sends as usual when the headers are missing or unreadable: %o', async (h) => {
    answers(200, { message_id: 'm', recipient_id: '1' }, h as Record<string, string>)
    await expect(message()).resolves.toMatchObject({ messageId: 'm' })
    expect(entries).toEqual([])
  })
})
