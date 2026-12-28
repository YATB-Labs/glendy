import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { startFakeYoutube, type FAKE_YOUTUBE_CHANNELS } from '../../../scripts/fake-youtube'
import {
  durationMs,
  YOUTUBE_ANALYTICS_SCOPE,
  YOUTUBE_READ_SCOPE,
  youtubeAuthorizeUrl,
  youtubeExchangeCode,
  youtubeListPosts,
  youtubeProfile,
  youtubeRefresh,
  youtubeRevoke,
} from './youtube'

const server = await startFakeYoutube(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
const redirectUri = 'http://localhost/callback'
const SCOPES = [YOUTUBE_READ_SCOPE, YOUTUBE_ANALYTICS_SCOPE]

beforeAll(() => {
  Object.assign(env, { YOUTUBE_API_BASE_URL: origin, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' })
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => void server.close())

async function grantFor(account: keyof typeof FAKE_YOUTUBE_CHANNELS, scopes = SCOPES) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams([['redirect_uri', redirectUri], ['state', 's'], ['account', account], ...scopes.map((s) => ['scope', s])]).toString()
  const location = (await fetch(decide, { redirect: 'manual' })).headers.get('location') ?? ''
  return youtubeExchangeCode(new URL(location).searchParams.get('code') ?? '', redirectUri)
}
const tokenFor = async (...args: Parameters<typeof grantFor>) => (await grantFor(...args)).tokens.accessToken

/** Answers every request with one of Google's errors. */
const refuseWith = (status: number, reason: string) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ error: { code: status, errors: [{ reason }] } }, { status }))

describe('youtubeAuthorizeUrl', () => {
  it('asks Google for exactly the scopes, a refresh token and the account chooser', () => {
    Object.assign(env, { YOUTUBE_API_BASE_URL: '' })
    const url = youtubeAuthorizeUrl('state-1', redirectUri, SCOPES)
    Object.assign(env, { YOUTUBE_API_BASE_URL: origin })
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'id',
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      state: 'state-1',
      access_type: 'offline',
      prompt: 'consent select_account',
    })
  })
})

describe('tokens', () => {
  it('keeps the refresh token on a refresh, since Google sends it once, and extends its life', async () => {
    const { tokens, scopes } = await grantFor('dana')
    expect(scopes).toEqual(SCOPES)
    const next = await youtubeRefresh({ ...tokens, refreshExpiresAt: new Date(1) })
    expect(next.accessToken).not.toBe(tokens.accessToken)
    expect(next.refreshToken).toBe(tokens.refreshToken)
    expect(next.refreshExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 179 * 86_400_000)
  })

  it('ends the grant from its refresh token, after which a refresh is auth_invalid', async () => {
    const { tokens } = await grantFor('cooks')
    await youtubeRevoke(tokens.refreshToken!)
    await expect(youtubeRefresh(tokens)).rejects.toMatchObject({ kind: 'auth_invalid' })
    await expect(youtubeRevoke(tokens.refreshToken!)).rejects.toMatchObject({ kind: 'bad_response' })
  })
})

describe('youtubeProfile', () => {
  it('reads the channel', async () => {
    expect(await youtubeProfile(await tokenFor('dana'))).toMatchObject({
      platformAccountId: 'UCdana',
      handle: 'danakim',
      displayName: 'Dana Kim',
      avatarUrl: `${origin}/__fake/avatar/dana.png`,
      profileUrl: 'https://www.youtube.com/@danakim',
      followerCount: 12_300,
      postCount: 53,
    })
  })

  it("leaves out a subscriber count the channel hides, and is null for a Google account without a channel", async () => {
    expect((await youtubeProfile(await tokenFor('cooks')))?.followerCount).toBeNull()
    expect(await youtubeProfile(await tokenFor('nobody'))).toBeNull()
  })
})

describe('youtubeListPosts', () => {
  it('reads every public video, newest first, and neither a private one nor a coming premiere', async () => {
    const token = await tokenFor('dana')
    const first = await youtubeListPosts(token, null)
    const second = await youtubeListPosts(token, first.next)
    expect(second.next).toBeNull()
    const all = [...first.posts, ...second.posts]
    expect(all.map((p) => p.platformPostId)).toEqual(Array.from({ length: 53 }, (_, i) => `dana-video-${i}`))
    expect(all[1]).toMatchObject({
      permalink: 'https://www.youtube.com/watch?v=dana-video-1',
      mediaType: 'video',
      title: 'YouTube video 1',
      caption: 'The description of video 1',
      durationMs: 3_723_000,
      postedAt: new Date('2026-10-31T00:00:00Z'),
      cover: { url: `${origin}/__fake/cover/dana-video-1-maxres.png` },
      metrics: { viewCount: 2000, likeCount: 200, commentCount: 20, shareCount: 1 },
    })
    // Too new for YouTube Analytics; and one that hides its likes and has comments off.
    expect(all[0].metrics).toMatchObject({ viewCount: 1000, shareCount: null })
    expect(all[2].metrics).toMatchObject({ viewCount: 3000, likeCount: null, commentCount: null, shareCount: 2 })
  })

  it('still lists the videos when YouTube Analytics refuses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { posts } = await youtubeListPosts(await tokenFor('dana', [YOUTUBE_READ_SCOPE]), null)
    expect(posts[1].metrics).toMatchObject({ viewCount: 2000, shareCount: null })
  })

  it('is empty for a channel without uploads', async () => {
    expect(await youtubeListPosts(await tokenFor('cooks'), null)).toEqual({ posts: [], next: null })
  })

  it('stops after the newest 500 uploads', async () => {
    const page = (position: number) =>
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
        Response.json(String(input).includes('playlistItems') ? { nextPageToken: 'more', items: [{ snippet: { position, resourceId: { videoId: 'v' } } }] } : { items: [] }),
      )
    page(498)
    expect((await youtubeListPosts('t', 'UU1 p')).next).toBe('UU1 more')
    page(499)
    expect((await youtubeListPosts('t', 'UU1 p')).next).toBeNull()
  })

  it.each([
    [401, 'authError', 'auth_invalid'],
    [403, 'insufficientPermissions', 'scope_missing'],
    [403, 'quotaExceeded', 'rate_limited'],
    [500, 'backendError', 'transient'],
    [400, 'invalidValue', 'bad_response'],
  ])('maps %i %s to %s', async (status, reason, kind) => {
    refuseWith(status, reason)
    await expect(youtubeListPosts('t', null)).rejects.toMatchObject({ kind })
  })
})

it.each([
  ['PT45S', 45_000],
  ['PT1H2M3S', 3_723_000],
  ['P1DT2H', 93_600_000],
  ['P0D', 0],
  ['nonsense', null],
])('reads the duration %s', (iso, ms) => expect(durationMs(iso)).toBe(ms))
