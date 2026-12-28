import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
// Loading the conversion operation loads the Workflow classes, which reach the media container and publish tokens.
vi.mock('#/server/publish/platforms', () => ({ publishToken: async () => 'token', viewToken: async () => 'token' }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))

const { brandOverview, postCover } = await import('./overview')
const { convertPostToBoard, listConvertiblePosts } = await import('#/server/carousel/conversions')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const started: string[] = []
Object.assign(env, {
  CONVERT: {
    create: async ({ id }: { id: string }) => {
      if (started.includes(id)) throw new Error('instance.already_exists')
      started.push(id)
    },
  },
})

beforeEach(() => {
  started.length = 0
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0),
      ('c2', 'b2', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u2', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, duration_ms, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 'Week in the Bay', 48000, 4000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/photo/v2', 'carousel', '5 tools', NULL, 3000),
      ('p3', 'tiktok', 'a1', 'v3', 'https://www.tiktok.com/@dana.cooks/video/v3', 'video', 'Long one', 1900000, 2000),
      ('p4', 'tiktok', 'a1', 'v4', 'https://www.tiktok.com/@dana.cooks/photo/v4', 'image', 'Plated', NULL, 1000);
  `)
})

const posts = async (actor: { userId: string }) => {
  const result = await brandOverview(actor, {})
  if (!result.ok) throw new Error(result.error)
  return result.accounts[0].posts.map(({ id, blocked, conversionId }) => ({ id, blocked, conversionId }))
}

describe('brandOverview convert state', () => {
  it("shows the account but not its posts to a brand whose grant doesn't cover viewing them", async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'user.info.basic video.publish' WHERE id = 'c1'`)
    const result = await brandOverview(dana, {})
    expect(result.ok && result.accounts.map((a) => [a.id, a.views, a.posts.length])).toEqual([['a1', false, 0]])
    // Eve's brand holds "View posts" on the same account; Dana's still doesn't get the cover.
    expect(await postCover(dana, 'p1')).toEqual({ ok: false, error: 'not_found' })
  })

  it('says why each post that is not a short video cannot become a carousel', async () => {
    expect(await posts(dana)).toEqual([
      { id: 'p1', blocked: null, conversionId: null },
      { id: 'p2', blocked: 'already_carousel', conversionId: null },
      { id: 'p3', blocked: 'too_long', conversionId: null },
      { id: 'p4', blocked: 'photo', conversionId: null },
    ])
  })

  it("shows a YouTube video by its title, and refuses to convert it, because YouTube forbids downloading it", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('y1', 'youtube', 'UC1', 'dana');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
        ('c3', 'b1', 'y1', 'youtube', 'active', 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly', 'u1', 0);
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, title, caption, duration_ms, posted_at) VALUES
        ('p5', 'youtube', 'y1', 'yt1', 'https://www.youtube.com/watch?v=yt1', 'video', 'My title', 'My description', 48000, 5000);
    `)
    const result = await brandOverview(dana, {})
    expect(result.ok && result.accounts.find((a) => a.platform === 'youtube')).toMatchObject({ views: true, posts: [{ id: 'p5', title: 'My title', blocked: 'youtube' }] })
    const listed = await listConvertiblePosts(dana, {})
    expect(listed.ok && listed.posts[0]).toMatchObject({ id: 'p5', caption: 'My title', blocked: 'youtube' })
    expect(await convertPostToBoard(dana, { postId: 'p5' })).toEqual({ ok: false, error: 'youtube' })
  })

  it("shows the brand's own conversion of a post after convertPostToBoard, and not another brand's", async () => {
    const started1 = await convertPostToBoard(dana, { postId: 'p1' })
    if (!started1.ok) throw new Error(started1.error)
    expect(await posts(dana)).toContainEqual({ id: 'p1', blocked: null, conversionId: started1.conversion.id })
    expect(await posts(eve)).toContainEqual({ id: 'p1', blocked: null, conversionId: null })

    // Converting again from the card finds the same conversion instead of starting a second one.
    const again = await convertPostToBoard(dana, { postId: 'p1' })
    expect(again).toMatchObject({ ok: true, conversion: { id: started1.conversion.id } })
    expect(harness.current.sqlite.prepare(`SELECT count(*) AS n FROM video_conversion WHERE brand_id = 'b1'`).all()).toEqual([{ n: 1 }])
    expect(started).toEqual([`${started1.conversion.id}-1`])
  })
})
