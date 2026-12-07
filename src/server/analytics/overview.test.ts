import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
// Loading the board operations loads the Workflow classes, which reach the media container and publish tokens.
vi.mock('#/server/publish/platforms', () => ({ publishToken: async () => 'token', viewToken: async () => 'token' }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))

const { brandOverview, postCover } = await import('./overview')
const { createBoard } = await import('#/server/carousel/boards')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const started: string[] = []
Object.assign(env, {
  TURN: {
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
  return result.accounts[0].posts.map(({ id, blocked, boardId }) => ({ id, blocked, boardId }))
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
      { id: 'p1', blocked: null, boardId: null },
      { id: 'p2', blocked: 'already_carousel', boardId: null },
      { id: 'p3', blocked: 'too_long', boardId: null },
      { id: 'p4', blocked: 'photo', boardId: null },
    ])
  })

  it("links the brand's newest board on a post, and not another brand's", async () => {
    const first = await createBoard(dana, { postIds: ['p1'] })
    if (!first.ok) throw new Error(first.error)
    expect(await posts(dana)).toContainEqual({ id: 'p1', blocked: null, boardId: first.board.id })
    expect(await posts(eve)).toContainEqual({ id: 'p1', blocked: null, boardId: null })

    // Converting again makes a second board, which the card then opens.
    harness.current.sqlite.exec(`UPDATE board SET created_at = 1000, updated_at = 1000`)
    const second = await createBoard(dana, { postIds: ['p1'] })
    if (!second.ok) throw new Error(second.error)
    expect(await posts(dana)).toContainEqual({ id: 'p1', blocked: null, boardId: second.board.id })
    expect(started).toEqual([`${first.turnId}-1`, `${second.turnId}-1`])
  })
})
