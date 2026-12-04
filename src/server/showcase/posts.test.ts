import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { listShowcasePosts, showcaseCover } = await import('./posts')

const stored = new Set(['cover-p1', 'cover-p2', 'cover-p3', 'cover-x1'])
// The generated Env types SHOWCASE_ACCOUNT as wrangler.jsonc's value; tests set others.
const showcase = (value: string | undefined) => Object.assign(env, { SHOWCASE_ACCOUNT: value })
Object.assign(env, { MEDIA: { get: async (key: string) => (stored.has(key) ? { key, body: key, httpMetadata: { contentType: 'image/jpeg' } } : null) } })

beforeEach(() => {
  showcase('tiktok:dana.cooks')
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks'), ('a2', 'tiktok', 'union-2', 'eve.eats');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0),
      ('c2', 'b2', 'a2', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u2', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, title, duration_ms, posted_at, cover_key) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://t/1', 'video', 'Oldest', NULL, 48000, 1000, 'cover-p1'),
      ('p2', 'tiktok', 'a1', 'v2', 'https://t/2', 'video', NULL, 'Titled only', 30000, 3000, 'cover-p2'),
      ('p3', 'tiktok', 'a1', 'v3', 'https://t/3', 'video', 'Newest', NULL, 60000, 4000, 'cover-p3'),
      ('p4', 'tiktok', 'a1', 'v4', 'https://t/4', 'video', 'No cover yet', NULL, 60000, 5000, NULL),
      ('p5', 'tiktok', 'a1', 'v5', 'https://t/5', 'carousel', 'Slides', NULL, NULL, 6000, 'cover-p5'),
      ('x1', 'tiktok', 'a2', 'w1', 'https://t/x', 'video', 'Someone else', NULL, 20000, 9000, 'cover-x1');
  `)
})

const ids = async (limit?: number) => {
  const result = await listShowcasePosts({ limit })
  if (!result.ok) throw new Error(result.error)
  return result.posts.map((p) => p.id)
}

it("lists the showcase account's videos with covers, newest first, and nothing of anyone else's", async () => {
  expect(await ids()).toEqual(['p3', 'p2', 'p1'])
  expect(await ids(2)).toEqual(['p3', 'p2'])
  const result = await listShowcasePosts()
  expect(result.ok && result.posts[1]).toEqual({ id: 'p2', platform: 'tiktok', handle: 'dana.cooks', caption: 'Titled only', durationMs: 30000, postedAt: new Date(3000) })
})

it('serves the cover of a showcase post and of no other post', async () => {
  expect(await showcaseCover('p1')).toMatchObject({ ok: true, object: { key: 'cover-p1' } })
  for (const id of ['x1', 'p4', 'p5', 'nope']) expect(await showcaseCover(id)).toEqual({ ok: false, error: 'not_found' })
})

it('shows nothing once the account is disconnected', async () => {
  harness.current.sqlite.exec(`UPDATE social_connection SET status = 'disconnected' WHERE id = 'c1'`)
  expect(await ids()).toEqual([])
  expect(await showcaseCover('p1')).toEqual({ ok: false, error: 'not_found' })
})

it('is not configured without a well-formed SHOWCASE_ACCOUNT', async () => {
  for (const value of ['', 'dana.cooks', 'myspace:dana', 'tiktok:dana:x', undefined]) {
    showcase(value)
    expect(await listShowcasePosts()).toEqual({ ok: false, error: 'not_configured' })
    expect(await showcaseCover('p1')).toEqual({ ok: false, error: 'not_found' })
  }
})
