import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { SocialAccountId } from './types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
const { forgetChannel, pruneYoutubeData } = await import('./youtube-data')

const NOW = new Date('2026-12-28T00:00:00Z')
const FRESH = NOW.getTime() - 86_400_000
const STALE = NOW.getTime() - 31 * 86_400_000
let files: Set<string>
const rows = (table: string) => harness.current.sqlite.prepare(`SELECT id FROM ${table} ORDER BY id`).all().map((r) => (r as { id: string }).id)

/** An account with a connection and two posts, each with a cover: `<id>-new`, and `<id>-old`, which no sync has seen for a month. */
function account(id: string, platform: string, status: string, updatedAt = FRESH) {
  harness.current.sqlite.exec(`
    INSERT INTO social_account (id, platform, platform_account_id, updated_at) VALUES ('${id}', '${platform}', 'x-${id}', ${updatedAt});
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c-${id}', 'b1', '${id}', '${platform}', '${status}', '', 'u1', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, cover_key, updated_at) VALUES
      ('${id}-new', '${platform}', '${id}', '${id}-1', 'https://x.test/1', 'video', 'accounts/${id}/posts/${id}-new/cover', ${updatedAt}),
      ('${id}-old', '${platform}', '${id}', '${id}-2', 'https://x.test/2', 'video', 'accounts/${id}/posts/${id}-old/cover', ${STALE});
  `)
  for (const file of ['avatar', `posts/${id}-new/cover`, `posts/${id}-old/cover`]) files.add(`accounts/${id}/${file}`)
}

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u1', 'Side');
  `)
  files = new Set()
  Object.assign(env, {
    MEDIA: {
      list: async ({ prefix }: { prefix: string }) => ({ objects: [...files].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
      delete: async (keys: string[]) => keys.forEach((key) => files.delete(key)),
    },
  })
})

it("deletes a disconnected channel with its videos and files, and keeps one another brand still uses", async () => {
  account('gone', 'youtube', 'disconnected')
  account('shared', 'youtube', 'disconnected')
  harness.current.sqlite.exec(`
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c-other', 'b2', 'shared', 'youtube', 'needs_reauth', '', 'u1', 0)`)
  await forgetChannel('b1', 'gone' as SocialAccountId)
  await forgetChannel('b1', 'shared' as SocialAccountId)
  expect(rows('social_account')).toEqual(['shared'])
  expect(rows('post')).toEqual(['shared-new', 'shared-old'])
  expect([...files].some((key) => key.startsWith('accounts/gone/'))).toBe(false)
  expect(files.size).toBe(3)
})

it('deletes the posts that went only to the channel, and keeps one that went to another account too', async () => {
  account('gone', 'youtube', 'disconnected')
  account('tt', 'tiktok', 'active')
  harness.current.sqlite.exec(`
    INSERT INTO publish_post (id, brand_id, source, caption, created_by_user_id) VALUES ('only', 'b1', 'upload', '', 'u1'), ('both', 'b1', 'upload', '', 'u1'), ('none', 'b1', 'upload', '', 'u1');
    INSERT INTO publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status) VALUES
      ('j1', 'only', 'b1', 'gone', 'youtube', 'u1', '', '{}', 'scheduled'),
      ('j2', 'both', 'b1', 'gone', 'youtube', 'u1', '', '{}', 'published'),
      ('j3', 'both', 'b1', 'tt', 'tiktok', 'u1', '', '{}', 'published');
  `)
  await forgetChannel('b1', 'gone' as SocialAccountId)
  expect([rows('publish_post'), rows('publish_job')]).toEqual([['both', 'none'], ['j3']])
})

it("deletes only the leaving brand's posts to a channel another brand still uses", async () => {
  account('shared', 'youtube', 'disconnected')
  account('tt', 'tiktok', 'active')
  harness.current.sqlite.exec(`
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c-other', 'b2', 'shared', 'youtube', 'active', '', 'u1', 0);
    INSERT INTO publish_post (id, brand_id, source, caption, created_by_user_id) VALUES ('only', 'b1', 'upload', '', 'u1'), ('both', 'b1', 'upload', '', 'u1'), ('theirs', 'b2', 'upload', '', 'u1');
    INSERT INTO publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status) VALUES
      ('j1', 'only', 'b1', 'shared', 'youtube', 'u1', '', '{}', 'scheduled'),
      ('j2', 'both', 'b1', 'shared', 'youtube', 'u1', '', '{}', 'scheduled'),
      ('j3', 'both', 'b1', 'tt', 'tiktok', 'u1', '', '{}', 'scheduled'),
      ('j4', 'theirs', 'b2', 'shared', 'youtube', 'u1', '', '{}', 'scheduled');
  `)
  await forgetChannel('b1', 'shared' as SocialAccountId)
  expect([rows('publish_post'), rows('publish_job')]).toEqual([['both', 'theirs'], ['j3', 'j4']])
  // A brand that is connected keeps its posts, as after a reconnect during the disconnect.
  await forgetChannel('b2', 'shared' as SocialAccountId)
  expect(rows('publish_post')).toEqual(['both', 'theirs'])
})

it("never deletes another platform's account", async () => {
  account('tt', 'tiktok', 'disconnected', STALE)
  await forgetChannel('b1', 'tt' as SocialAccountId)
  await pruneYoutubeData(NOW)
  expect(rows('social_account')).toEqual(['tt'])
  expect(rows('post')).toEqual(['tt-new', 'tt-old'])
  expect(files.size).toBe(3)
})

it('prunes daily: leftover disconnected channels, and channels and videos not refreshed for 30 days', async () => {
  account('live', 'youtube', 'active')
  account('left', 'youtube', 'disconnected')
  account('dead', 'youtube', 'needs_reauth', STALE)
  await pruneYoutubeData(NOW)
  expect(rows('social_account')).toEqual(['live'])
  expect(rows('post')).toEqual(['live-new'])
  expect([...files].sort()).toEqual(['accounts/live/avatar', 'accounts/live/posts/live-new/cover'])
})
