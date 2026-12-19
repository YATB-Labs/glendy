import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations, migratedDb, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/social/tokens', () => ({ getAccessToken: async () => 'token' }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { createPost, getPost, listPosts, retryPostAccount } = await import('./posts')

const started: string[] = []
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PUBLISH: {
    create: async ({ id }: { id: string }) => {
      if (started.includes(id)) throw new Error('instance.already_exists')
      started.push(id)
    },
  },
})

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const exec = (sql: string) => harness.current.sqlite.exec(sql)
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const postId = uuid(100)
const [igJob, fbJob, retryJob] = [uuid(1), uuid(2), uuid(3)]

const request = (over: Record<string, unknown> = {}) => ({
  postId,
  brandId: 'b1',
  mediaIds: ['s2', 's1'],
  caption: 'Shared',
  targets: [
    { accountId: 'ig1', jobId: igJob, settings: {} },
    { accountId: 'fb1', jobId: fbJob, caption: 'For the Page', settings: {} },
  ],
  ...over,
})

beforeEach(() => {
  started.length = 0
  harness.current = migratedDrizzle()
  exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle, avatar_url, avatar_key, avatar_updated_at) VALUES
      ('ig1', 'instagram', '17841400000000001', 'dana.studio', 'https://x.co/ig.jpg', 'accounts/ig1/avatar', 1000), ('fb1', 'facebook', '61550000000001', NULL, 'https://x.co/expired.jpg', NULL, NULL);
    UPDATE social_account SET display_name = 'Dana Bakes' WHERE id = 'fb1';
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c-ig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u1', 0),
      ('c-fb', 'b1', 'fb1', 'facebook', 'active', 'pages_show_list pages_manage_posts', 'u1', 0);
    INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, width, height, duration_ms) VALUES
      ('s1', 'b1', 'u1', 'image', 'ready', 's1.jpg', 'image/jpeg', 10, 1080, 1350, NULL),
      ('s2', 'b1', 'u1', 'image', 'ready', 's2.jpg', 'image/jpeg', 10, 1080, 1350, NULL),
      ('v1', 'b1', 'u1', 'video', 'ready', 'v1.mp4', 'video/mp4', 10, 1080, 1920, 30000);
  `)
})

describe('createPost', () => {
  it('saves the post and a queued job per account, each with its own caption, and starts them', async () => {
    const result = await createPost(dana, request())
    expect(result).toMatchObject({
      ok: true,
      postId,
      first: true,
      results: [
        { accountId: 'ig1', ok: true, job: { id: igJob, postId, status: 'queued', caption: 'Shared', mediaCount: 2 } },
        { accountId: 'fb1', ok: true, job: { id: fbJob, postId, status: 'queued', caption: 'For the Page', mediaCount: 2 } },
      ],
    })
    expect(rows(`SELECT id, source, caption, carousel_export_id FROM publish_post`)).toEqual([{ id: postId, source: 'upload', caption: 'Shared', carousel_export_id: null }])
    expect(rows(`SELECT job_id, media_id FROM publish_job_media ORDER BY job_id, ordinal`)).toEqual([
      { job_id: igJob, media_id: 's2' },
      { job_id: igJob, media_id: 's1' },
      { job_id: fbJob, media_id: 's2' },
      { job_id: fbJob, media_id: 's1' },
    ])
    expect(started).toEqual([igJob, fbJob])
  })

  it('returns the same post for a repeated submit, saving and starting nothing twice', async () => {
    const first = await createPost(dana, request())
    expect(await createPost(dana, request())).toEqual(first)
    expect(rows(`SELECT (SELECT count(*) FROM publish_post) AS posts, (SELECT count(*) FROM publish_job) AS jobs, (SELECT count(*) FROM publish_job_media) AS files`)).toEqual([
      { posts: 1, jobs: 2, files: 4 },
    ])
    expect(started).toEqual([igJob, fbJob])
    expect(await createPost(dana, request({ postId: uuid(101), targets: [{ accountId: 'ig1', jobId: uuid(102), settings: {} }] }))).toMatchObject({ ok: true, first: false })
  })

  it("reports each account's refusal, and saves the accounts that passed", async () => {
    const result = await createPost(
      dana,
      request({
        mediaIds: ['s1', 'v1'],
        targets: [
          { accountId: 'ig1', jobId: igJob, caption: 'x'.repeat(2201), settings: {} },
          { accountId: 'fb1', jobId: fbJob, settings: {} },
          { accountId: 'nope', jobId: retryJob, settings: {} },
        ],
      }),
    )
    expect(result).toEqual({
      ok: true,
      postId,
      first: false,
      results: [
        { accountId: 'ig1', ok: false, error: 'caption_too_long' },
        { accountId: 'fb1', ok: false, error: 'unsupported_media' },
        { accountId: 'nope', ok: false, error: 'not_found' },
      ],
    })
    expect(rows(`SELECT (SELECT count(*) FROM publish_post) AS posts, (SELECT count(*) FROM publish_job) AS jobs`)).toEqual([{ posts: 0, jobs: 0 }])
    const one = await createPost(dana, request({ mediaIds: ['s1', 'v1'], targets: [{ accountId: 'ig1', jobId: igJob, settings: {} }, { accountId: 'fb1', jobId: fbJob, settings: {} }] }))
    expect(one.ok && one.results.map((r) => r.ok)).toEqual([true, false])
    expect(rows(`SELECT id, post_id FROM publish_job`)).toEqual([{ id: igJob, post_id: postId }])
  })

  it('refuses a jobId that is already a job of another post or account', async () => {
    await createPost(dana, request())
    expect(await createPost(dana, request({ postId: uuid(101) }))).toMatchObject({ ok: true, results: [{ ok: false, error: 'job_conflict' }, { ok: false, error: 'job_conflict' }] })
    expect(await createPost(dana, request({ targets: [{ accountId: 'fb1', jobId: igJob, settings: {} }] }))).toMatchObject({ results: [{ ok: false, error: 'job_conflict' }] })
    expect(await retryPostAccount(dana, { postId, accountId: 'fb1', jobId: igJob })).toEqual({ ok: false, error: 'job_conflict' })
  })

  it("refuses another user's brand, files or post id", async () => {
    await createPost(dana, request())
    expect(await createPost(eve, request())).toEqual({ ok: false, error: 'not_found' })
    expect(await createPost(eve, request({ brandId: 'b2' }))).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('reading posts', () => {
  /** Three posts a minute apart: an upload to both accounts, a carousel to Instagram, an upload to Facebook. */
  beforeEach(() => {
    exec(`
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'facebook', 'fb1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title) VALUES ('k1', 'vc1', 'b1', 'u1', 'draft', 'Tips');
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('e1', 'k1', 1, '4:5', 'rendering');
      INSERT INTO publish_post (id, brand_id, source, carousel_export_id, caption, created_by_user_id, created_at) VALUES
        ('P1', 'b1', 'upload', NULL, 'One', 'u1', 60000), ('P2', 'b1', 'carousel', 'e1', 'Two', 'u1', 120000), ('P3', 'b1', 'upload', NULL, 'Three', 'u1', 180000);
      INSERT INTO publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, permalink, created_at, carousel_export_id, slide_ordinals) VALUES
        ('j1', 'P1', 'b1', 'ig1', 'instagram', 'u1', 'One', '{}', 'published', 'https://instagram.com/p/1', 60000, NULL, NULL),
        ('j2', 'P1', 'b1', 'fb1', 'facebook', 'u1', 'One, for the Page', '{}', 'failed', NULL, 60000, NULL, NULL),
        ('j3', 'P2', 'b1', 'ig1', 'instagram', 'u1', 'Two', '{}', 'preparing', NULL, 120000, 'e1', '[2,0,1]'),
        ('j4', 'P3', 'b1', 'fb1', 'facebook', 'u1', 'Three', '{}', 'unconfirmed', NULL, 180000, NULL, NULL);
      INSERT INTO publish_job_media (job_id, ordinal, media_id) VALUES ('j1', 0, 'v1'), ('j2', 0, 'v1'), ('j4', 0, 's1'), ('j4', 1, 's2');
    `)
  })
  const list = async (filters: Record<string, unknown> = {}) => {
    const result = await listPosts(dana, { brandId: 'b1', ...filters })
    if (!result.ok) throw new Error(result.error)
    return result
  }
  const ids = async (filters: Record<string, unknown> = {}) => (await list(filters)).posts.map((p) => p.id)

  it('lists posts newest first, each with its accounts, format, cover and rolled-up status', async () => {
    const { posts, nextCursor } = await list()
    expect(nextCursor).toBeNull()
    expect(posts.map((p) => [p.id, p.source, p.status, p.mediaCount, p.cover, p.carouselId, p.conversionId])).toEqual([
      ['P3', 'upload', 'unconfirmed', 2, { mediaId: 's1', kind: 'image', exportId: null }, null, null],
      ['P2', 'carousel', 'posting', 3, { mediaId: null, kind: 'image', exportId: 'e1' }, 'k1', 'vc1'],
      ['P1', 'upload', 'partial', 1, { mediaId: 'v1', kind: 'video', exportId: null }, null, null],
    ])
    expect(posts[2].accounts).toEqual([
      { jobId: 'j1', accountId: 'ig1', platform: 'instagram', accountName: 'dana.studio', avatarUrl: '/api/accounts/ig1/avatar?v=1000', status: 'published', format: 'reel', permalink: 'https://instagram.com/p/1', errorCode: null },
      { jobId: 'j2', accountId: 'fb1', platform: 'facebook', accountName: 'Dana Bakes', avatarUrl: null, status: 'failed', format: 'reel', permalink: null, errorCode: null },
    ])
    expect([posts[0].accounts[0].format, posts[1].accounts[0].format]).toEqual(['multi_photo', 'carousel'])
  })

  it('rolls up the newest job of each account: a Try again that posted makes the post published', async () => {
    exec(`UPDATE publish_job SET status = 'failed' WHERE id = 'j1'`)
    expect((await list()).posts[2].status).toBe('failed')
    exec(`
      INSERT INTO publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, created_at)
        VALUES ('j5', 'P1', 'b1', 'fb1', 'facebook', 'u1', 'One', '{}', 'published', 60000),
               ('j6', 'P1', 'b1', 'ig1', 'instagram', 'u1', 'One', '{}', 'published', 60000);
    `)
    const p1 = (await list()).posts[2]
    expect([p1.status, p1.accounts.map((a) => a.jobId)]).toEqual(['published', ['j6', 'j5']])
  })

  it('filters by time, source, account and status, any of each', async () => {
    expect(await ids({ from: new Date(120000), to: new Date(180000) })).toEqual(['P2'])
    expect(await ids({ from: '1970-01-01T00:02:00Z' })).toEqual(['P3', 'P2'])
    expect(await ids({ sources: ['carousel'] })).toEqual(['P2'])
    expect(await ids({ accounts: ['ig1'] })).toEqual(['P2', 'P1'])
    expect(await ids({ accounts: ['fb1', 'ig1'], statuses: ['partial', 'unconfirmed'] })).toEqual(['P3', 'P1'])
    expect(await ids({ statuses: ['published'] })).toEqual([])
    expect(await listPosts(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('pages with a cursor', async () => {
    const first = await list({ limit: 2 })
    expect([first.posts.map((p) => p.id), first.nextCursor]).toEqual([['P3', 'P2'], '120000.P2'])
    const second = await list({ limit: 2, cursor: first.nextCursor })
    expect([second.posts.map((p) => p.id), second.nextCursor]).toEqual([['P1'], null])
  })

  it('reads one post with its files in order and what each account posted', async () => {
    expect(await getPost(dana, { postId: 'P3' })).toMatchObject({
      ok: true,
      post: {
        id: 'P3',
        status: 'unconfirmed',
        media: [{ id: 's1' }, { id: 's2' }],
        accounts: [{ jobId: 'j4', caption: 'Three', settings: {}, format: 'multi_photo' }],
      },
    })
    expect(await getPost(dana, { postId: 'P1' })).toMatchObject({ ok: true, post: { accounts: [{ caption: 'One' }, { caption: 'One, for the Page' }] } })
    expect(await getPost(dana, { postId: 'P2' })).toMatchObject({ ok: true, post: { media: [], mediaCount: 3 } })
    expect(await getPost(eve, { postId: 'P1' })).toEqual({ ok: false, error: 'not_found' })
  })

  it("shows the files of the first job that has any, past one that failed before it got them", async () => {
    exec(`
      INSERT INTO publish_post (id, brand_id, source, caption, created_by_user_id, created_at) VALUES ('P4', 'b1', 'upload', 'Four', 'u1', 240000);
      INSERT INTO publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, error_code, created_at) VALUES
        ('j7', 'P4', 'b1', 'ig1', 'instagram', 'u1', 'Four', '{}', 'failed', 'needs_reauth', 240000),
        ('j8', 'P4', 'b1', 'fb1', 'facebook', 'u1', 'Four', '{}', 'published', NULL, 240000);
      INSERT INTO publish_job_media (job_id, ordinal, media_id) VALUES ('j8', 0, 's2'), ('j8', 1, 's1');
    `)
    expect((await list()).posts[0]).toMatchObject({ id: 'P4', mediaCount: 2, cover: { mediaId: 's2', kind: 'image', exportId: null } })
    expect(await getPost(dana, { postId: 'P4' })).toMatchObject({ ok: true, post: { media: [{ id: 's2' }, { id: 's1' }] } })
  })

  it('lists a page of more posts than D1 binds parameters', async () => {
    exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
      INSERT INTO publish_post (id, brand_id, source, caption, created_by_user_id, created_at) SELECT 'Q' || i, 'b1', 'upload', '', 'u1', 1000 + i FROM n`)
    expect((await list({ limit: 200 })).posts).toHaveLength(153)
  })
})

describe('retryPostAccount', () => {
  beforeEach(async () => {
    await createPost(dana, request())
    exec(`UPDATE publish_job SET status = 'failed', error_code = 'platform_unavailable' WHERE id = '${fbJob}'`)
    started.length = 0
  })

  it("makes a new job on the same post with the failed job's files, caption and settings", async () => {
    expect(await retryPostAccount(dana, { postId, accountId: 'fb1', jobId: retryJob })).toMatchObject({
      ok: true,
      job: { id: retryJob, postId, status: 'queued', caption: 'For the Page', mediaCount: 2 },
    })
    expect(rows(`SELECT media_id FROM publish_job_media WHERE job_id = '${retryJob}' ORDER BY ordinal`)).toEqual([{ media_id: 's2' }, { media_id: 's1' }])
    expect(started).toEqual([retryJob])
    const post = await getPost(dana, { postId })
    expect(post.ok && post.post.accounts.map((a) => [a.accountId, a.jobId])).toEqual([
      ['ig1', igJob],
      ['fb1', retryJob],
    ])
  })

  it('makes one job for a doubled Try again, and none for an account whose newest job has not failed', async () => {
    await retryPostAccount(dana, { postId, accountId: 'fb1', jobId: retryJob })
    expect(await retryPostAccount(dana, { postId, accountId: 'fb1', jobId: retryJob })).toMatchObject({ ok: true, job: { id: retryJob } })
    expect(await retryPostAccount(dana, { postId, accountId: 'fb1', jobId: uuid(4) })).toEqual({ ok: false, error: 'not_failed' })
    expect(await retryPostAccount(dana, { postId, accountId: 'ig1', jobId: uuid(4) })).toEqual({ ok: false, error: 'not_failed' })
    expect(await retryPostAccount(eve, { postId, accountId: 'fb1', jobId: uuid(5) })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 3 }])
  })
})

describe('migration 0056', () => {
  it('makes one post of the jobs that posted one export, and one post of every other job', () => {
    const { db, pending } = migratedDb({ before: '0056' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id) VALUES ('ig1', 'instagram', '1'), ('fb1', 'facebook', '2');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'facebook', 'fb1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('k1', 'vc1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('e1', 'k1', 1, '4:5', 'ready');
      INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, carousel_export_id, created_at, updated_at) VALUES
        ('j2', 'b1', 'fb1', 'facebook', 'u1', 'Tips', '{}', 'published', 'e1', 5000, 9000),
        ('j1', 'b1', 'ig1', 'instagram', 'u1', 'Tips!', '{}', 'failed', 'e1', 5000, 6000),
        ('j3', 'b1', 'ig1', 'instagram', 'u1', 'Tips again', '{}', 'published', 'e1', 7000, 7000),
        ('j4', 'b1', 'ig1', 'instagram', 'u1', 'A photo', '{}', 'published', NULL, 8000, 8000);
    `)
    applyMigrations(db, pending.slice(0, 1))
    expect(db.prepare(`SELECT id, source, carousel_export_id, caption, created_at, updated_at FROM publish_post ORDER BY id`).all()).toEqual([
      { id: 'j1', source: 'carousel', carousel_export_id: 'e1', caption: 'Tips!', created_at: 5000, updated_at: 9000 },
      { id: 'j4', source: 'upload', carousel_export_id: null, caption: 'A photo', created_at: 8000, updated_at: 8000 },
    ])
    expect(db.prepare(`SELECT id, post_id FROM publish_job ORDER BY id`).all()).toEqual([
      { id: 'j1', post_id: 'j1' },
      { id: 'j2', post_id: 'j1' },
      { id: 'j3', post_id: 'j1' },
      { id: 'j4', post_id: 'j4' },
    ])
  })
})
