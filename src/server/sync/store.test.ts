import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { PlatformPost, PlatformProfile, SocialAccountId } from '#/server/social/types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { markSyncFailed, markSynced, savePostPage, saveProfile, syncTarget } = await import('./store')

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
  metrics: { viewCount: views, likeCount: views / 10, commentCount: 1, shareCount: 0, saveCount: null, reach: null, instagramViewCount: null, instagramLikeCount: null, instagramCommentCount: null, facebookViewCount: null },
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

describe('syncTarget', () => {
  it("holds each active connection's grant on its own", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'One'), ('b2', 'u1', 'Two'), ('b3', 'u1', 'Three');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
        ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic video.publish', 'u1', 0),
        ('c2', 'b2', 'a1', 'tiktok', 'active', 'user.info.basic video.list', 'u1', 0),
        ('c3', 'b3', 'a1', 'tiktok', 'needs_reauth', 'user.info.stats', 'u1', 0);
    `)
    expect((await syncTarget(account)).grants).toEqual([
      ['user.info.basic', 'video.publish'],
      ['user.info.basic', 'video.list'],
    ])
  })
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

  it("keeps an Instagram post's own counts and Facebook views beside the totals", async () => {
    const reel = video('v1', 5312)
    const metrics = { ...reel.metrics, instagramViewCount: 165, instagramLikeCount: 2, instagramCommentCount: 1, facebookViewCount: 5147 }
    await savePostPage(account, 'tiktok', [{ ...reel, metrics }], first)
    expect(
      rows(`SELECT view_count AS total, instagram_view_count AS ig, instagram_like_count AS likes, instagram_comment_count AS comments, facebook_view_count AS fb FROM post_metric_snapshot`),
    ).toEqual([{ total: 5312, ig: 165, likes: 2, comments: 1, fb: 5147 }])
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

describe('the sync ledger row', () => {
  const ledger = () => rows(`SELECT status, error, posts, finished_at AS at FROM account_sync`)
  beforeEach(() => {
    harness.current.sqlite.exec(`
      INSERT INTO account_sync (id, social_account_id, trigger, status, started_at) VALUES ('s1', 'a1', 'refresh', 'running', 1);
    `)
  })

  it('markSynced completes the row with its post count and moves last_synced_at', async () => {
    await markSynced(account, 's1', 7, second)
    expect(ledger()).toEqual([{ status: 'complete', error: null, posts: 7, at: second.getTime() }])
    expect(rows(`SELECT last_synced_at AS at FROM social_account`)).toEqual([{ at: second.getTime() }])
  })

  it('markSyncFailed records the code, and a finished row keeps its outcome', async () => {
    await markSyncFailed('s1', 'auth_invalid', second)
    await markSynced(account, 's1', 7, first)
    expect(ledger()).toEqual([{ status: 'failed', error: 'auth_invalid', posts: null, at: second.getTime() }])
  })

  it('matches nothing for an instance older than the ledger', async () => {
    await markSynced(account, 'old-instance', 3, second)
    await markSyncFailed('old-instance', 'unknown')
    expect(ledger()).toEqual([{ status: 'running', error: null, posts: null, at: null }])
  })
})
