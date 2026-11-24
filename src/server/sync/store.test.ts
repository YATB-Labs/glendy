import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { PlatformPost, PlatformProfile, SocialAccountId } from '#/server/social/types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { savePostPage, saveProfile } = await import('./store')

const account = 'a1' as SocialAccountId
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const first = new Date('2026-11-14T00:00:00Z')
const second = new Date('2026-11-14T12:00:00Z')

const video = (id: string, views: number, cover = `https://cdn.example/${id}-${views}.jpg`): PlatformPost => ({
  platformPostId: id,
  permalink: `https://www.tiktok.com/@dana/video/${id}`,
  mediaType: 'video',
  surface: null,
  title: null,
  caption: `caption ${id}`,
  durationMs: 15_000,
  width: 1080,
  height: 1920,
  embedUrl: null,
  isAiGenerated: false,
  postedAt: new Date('2026-11-01T00:00:00Z'),
  cover: { url: cover, expiresAt: new Date('2026-11-14T06:00:00Z') },
  metrics: { viewCount: views, likeCount: views / 10, commentCount: 1, shareCount: 0, saveCount: null, reach: null },
})

const profile = (followers: number): PlatformProfile => ({
  platformAccountId: 'union-dana',
  appUserId: 'open-dana',
  handle: 'dana',
  displayName: 'Dana',
  avatarUrl: null,
  bio: 'bio',
  profileUrl: 'https://vm.tiktok.com/x/',
  isVerified: true,
  followerCount: followers,
  followingCount: 5,
  likesCount: 900,
  postCount: 2,
})

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(
    `INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'tiktok', 'union-dana')`,
  )
})

describe('savePostPage', () => {
  it('re-running a page in the same sync keeps one post and one snapshot each, with the latest values', async () => {
    await savePostPage(account, 'tiktok', [video('v1', 100), video('v2', 50)], first)
    await savePostPage(account, 'tiktok', [video('v1', 120), video('v2', 50)], first)
    expect(rows(`SELECT platform_post_id AS id, cover_url AS cover FROM post ORDER BY id`)).toEqual([
      { id: 'v1', cover: 'https://cdn.example/v1-120.jpg' },
      { id: 'v2', cover: 'https://cdn.example/v2-50.jpg' },
    ])
    expect(rows(`SELECT p.platform_post_id AS id, s.view_count AS views FROM post_metric_snapshot s JOIN post p ON p.id = s.post_id ORDER BY id`)).toEqual([
      { id: 'v1', views: 120 },
      { id: 'v2', views: 50 },
    ])
  })

  it('a later sync adds a snapshot and keeps the post id', async () => {
    await savePostPage(account, 'tiktok', [video('v1', 100)], first)
    const [{ id }] = rows(`SELECT id FROM post`) as Array<{ id: string }>
    await savePostPage(account, 'tiktok', [video('v1', 300)], second)
    expect(rows(`SELECT id FROM post`)).toEqual([{ id }])
    expect(rows(`SELECT captured_at AS at, view_count AS views FROM post_metric_snapshot ORDER BY at`)).toEqual([
      { at: first.getTime(), views: 100 },
      { at: second.getTime(), views: 300 },
    ])
  })

  it('claims a post pasted by URL before its author connected, keeping its id', async () => {
    harness.current.sqlite.exec(
      `INSERT INTO post (id, platform, platform_post_id, permalink) VALUES ('pasted', 'tiktok', 'v1', 'https://www.tiktok.com/@dana/video/v1')`,
    )
    await savePostPage(account, 'tiktok', [video('v1', 100)], first)
    expect(rows(`SELECT id, social_account_id AS account, media_type AS type FROM post`)).toEqual([{ id: 'pasted', account: 'a1', type: 'video' }])
  })

  it('accepts an empty page', async () => {
    await savePostPage(account, 'tiktok', [], first)
    expect(rows(`SELECT count(*) AS n FROM post`)).toEqual([{ n: 0 }])
  })
})

describe('saveProfile', () => {
  it('updates the hub and keeps one account snapshot per sync', async () => {
    await saveProfile(account, profile(10), first)
    await saveProfile(account, profile(11), first)
    await saveProfile(account, profile(15), second)
    expect(rows(`SELECT bio, is_verified AS verified, follower_count AS followers, post_count AS posts FROM social_account`)).toEqual([
      { bio: 'bio', verified: 1, followers: 15, posts: 2 },
    ])
    expect(rows(`SELECT captured_at AS at, follower_count AS followers FROM account_metric_snapshot ORDER BY at`)).toEqual([
      { at: first.getTime(), followers: 11 },
      { at: second.getTime(), followers: 15 },
    ])
  })
})
