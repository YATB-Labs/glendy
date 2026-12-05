import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FAKE_TIKTOK_ACCOUNTS, FAKE_TIKTOK_POSTS, fakeTiktokPostId, startFakeTiktok } from '../../../scripts/fake-tiktok'
import {
  chunkPlan,
  TIKTOK_PUBLISH_SCOPE,
  TIKTOK_SCOPES,
  tiktokCreatorInfo,
  tiktokExchangeCode,
  tiktokInitVideo,
  tiktokListPosts,
  tiktokProfile,
  tiktokPublishStatus,
  tiktokRevoke,
  tiktokUpload,
} from './tiktok'
import type { PlatformPost } from './types'

const server = await startFakeTiktok(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
const redirectUri = 'http://localhost/callback'

beforeAll(() => {
  Object.assign(env, { TIKTOK_API_ORIGIN: origin, TIKTOK_CLIENT_KEY: 'key', TIKTOK_CLIENT_SECRET: 'secret' })
})
afterAll(() => {
  server.close()
})

async function accessTokenFor(account: keyof typeof FAKE_TIKTOK_ACCOUNTS, scopes: readonly string[] = TIKTOK_SCOPES) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: redirectUri, state: 's', account }).toString()
  for (const scope of scopes) decide.searchParams.append('scope', scope)
  const location = (await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? ''
  const code = new URL(location).searchParams.get('code') ?? ''
  return (await tiktokExchangeCode(code, redirectUri)).tokens.accessToken
}

describe('tiktokProfile', () => {
  it('reads every profile and stats field', async () => {
    expect(await tiktokProfile(await accessTokenFor('dana'), TIKTOK_SCOPES)).toEqual({
      platformAccountId: 'union-dana',
      appUserId: 'open-dana',
      handle: 'dana.kim',
      displayName: 'Dana Kim',
      avatarUrl: null,
      bio: 'Dana Kim makes videos',
      profileUrl: 'https://vm.tiktok.com/fake-dana.kim/',
      isVerified: false,
      followerCount: 48_200,
      followingCount: 120,
      likesCount: 482_000,
      postCount: 45,
    })
  })
})

describe('tiktokProfile within a posting-only grant', () => {
  it('reads only who the account is, which TikTok allows without the profile and stats scopes', async () => {
    const scopes = ['user.info.basic', 'video.publish']
    expect(await tiktokProfile(await accessTokenFor('dana', scopes), scopes)).toMatchObject({
      platformAccountId: 'union-dana',
      displayName: 'Dana Kim',
      handle: null,
      followerCount: null,
    })
  })
})

describe('tiktokListPosts', () => {
  it('pages through every video, newest first, in Glendy units', async () => {
    const token = await accessTokenFor('dana')
    const now = new Date('2026-11-14T12:00:00Z')
    const posts: PlatformPost[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const page = await tiktokListPosts(token, cursor, now)
      posts.push(...page.posts)
      cursor = page.next
      pages++
    } while (cursor)

    expect(pages).toBe(3)
    expect(posts.map((p) => p.platformPostId)).toEqual(Array.from({ length: 45 }, (_, i) => `dana.kim-video-${i}`))
    expect(posts[1]).toEqual({
      platformPostId: 'dana.kim-video-1',
      permalink: 'https://www.tiktok.com/@dana.kim/video/dana.kim-video-1',
      mediaType: 'video',
      surface: null,
      title: null,
      caption: 'Video 1 #fake',
      durationMs: 16_000,
      width: 1080,
      height: 1920,
      embedUrl: 'https://www.tiktok.com/player/v1/dana.kim-video-1',
      isAiGenerated: false,
      postedAt: new Date('2026-10-31T00:00:00Z'),
      cover: { url: expect.stringContaining('/__fake/cover/1.png'), expiresAt: new Date('2026-11-14T18:00:00Z') },
      metrics: { viewCount: 2000, likeCount: 200, commentCount: 20, shareCount: 2, saveCount: null, reach: null },
    })
  })

  it('maps an invalid token to auth_invalid', async () => {
    await expect(tiktokListPosts('act.bogus', null)).rejects.toMatchObject({ kind: 'auth_invalid' })
  })
})

describe('tiktokRevoke', () => {
  it("revokes the token, after which TikTok rejects it, and maps TikTok's error to bad_response", async () => {
    const token = await accessTokenFor('cooks')
    await tiktokRevoke(token)
    await expect(tiktokProfile(token, TIKTOK_SCOPES)).rejects.toMatchObject({ kind: 'auth_invalid' })
    await expect(tiktokRevoke(token)).rejects.toMatchObject({ kind: 'bad_response', detail: { code: 'invalid_request' } })
  })
})

describe('chunkPlan', () => {
  it.each([
    [4_000_000, { chunkSize: 4_000_000, count: 1 }],
    [19_999_999, { chunkSize: 19_999_999, count: 1 }],
    [50_000_123, { chunkSize: 10_000_000, count: 5 }],
    [1024 ** 3, { chunkSize: 10_000_000, count: 107 }],
  ])('splits %i bytes as TikTok requires', (size, plan) => {
    expect(chunkPlan(size)).toEqual(plan)
    // The last chunk absorbs the remainder and stays within TikTok's 128 MB.
    expect(size - plan.chunkSize * (plan.count - 1)).toBeLessThanOrEqual(128_000_000)
  })
})

describe('Direct Post', () => {
  it('reads creator_info, uploads in order, and keeps the 19-digit post id intact', async () => {
    const token = await accessTokenFor('dana', [...TIKTOK_SCOPES, TIKTOK_PUBLISH_SCOPE])
    expect(await tiktokCreatorInfo(token)).toMatchObject({ nickname: 'Dana Kim', stitchDisabled: true, maxDurationSec: 600 })
    const file = Buffer.alloc(25_000_001, 7)
    const { publishId, uploadUrl } = await tiktokInitVideo(
      token,
      { title: 't', privacy_level: 'PUBLIC_TO_EVERYONE', disable_comment: true, disable_duet: true, disable_stitch: true, brand_content_toggle: false, brand_organic_toggle: false },
      file.length,
    )
    await tiktokUpload(uploadUrl, file.length, 'video/mp4', async ({ offset, length }) => new Uint8Array(file.subarray(offset, offset + length)).buffer)
    expect(FAKE_TIKTOK_POSTS.at(-1)!.received.map((b) => b.length)).toEqual([10_000_000, 15_000_001])
    expect(await tiktokPublishStatus(token, publishId)).toMatchObject({ status: 'PROCESSING_UPLOAD' })
    expect(await tiktokPublishStatus(token, publishId)).toEqual({ status: 'PUBLISH_COMPLETE', failReason: null, postId: fakeTiktokPostId(publishId) })
  })

  it('reports a token without video.publish as a missing scope', async () => {
    await expect(tiktokCreatorInfo(await accessTokenFor('dana'))).rejects.toMatchObject({ kind: 'scope_missing' })
  })
})
