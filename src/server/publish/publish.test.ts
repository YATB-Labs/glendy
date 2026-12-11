import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { migratedDrizzle } from '#/server/db/test-db'
import { PlatformError } from '#/server/social/types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/social/tokens', () => ({ getAccessToken: async () => 'token' }))

/** What Meta's Graph API was asked, in order, what the fake containers answer, which Page photo upload
 *  (counting from 1) Facebook refuses, and what a Reel's finish, status and permalink calls answer or throw. */
const graph = vi.hoisted(() => ({
  calls: [] as string[],
  statuses: new Map<string, string>(),
  next: 0,
  refusePhoto: 0,
  reel: { finishError: null as Error | null, failure: null as string | null, permalinkError: null as Error | null },
}))
vi.mock('#/server/social/meta', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/server/social/meta')>()),
  metaInstagramContainer: async (_token: string, _igId: string, media: { kind: string; url: string }) => {
    const id = `c${++graph.next}`
    graph.calls.push(`${'carouselItem' in media ? 'item' : 'single'} ${id} ${media.kind} ${media.url}`)
    return id
  },
  metaInstagramCarousel: async (_token: string, _igId: string, children: string[], caption: string) => {
    const id = `c${++graph.next}`
    graph.calls.push(`carousel ${id} [${children}] ${caption}`)
    return id
  },
  metaContainerStatus: async (_token: string, id: string) => ({ statusCode: graph.statuses.get(id) ?? 'FINISHED', status: null }),
  metaInstagramPublish: async (_token: string, _igId: string, id: string) => (graph.calls.push(`publish ${id}`), 'ig-post-1'),
  metaInstagramPermalink: async () => 'https://www.instagram.com/p/fake/',
  metaPageToken: async () => 'page-token',
  metaPagePhoto: async (_token: string, _pageId: string, url: string, caption: string) => (graph.calls.push(`page photo ${url} ${caption}`), { postId: 'page_post-1' }),
  metaPageUnpublishedPhoto: async (_token: string, _pageId: string, url: string) => {
    const id = `p${++graph.next}`
    if (graph.next === graph.refusePhoto) throw new PlatformError('bad_response', { code: 324 })
    graph.calls.push(`unpublished ${id} ${url}`)
    return id
  },
  metaPageMultiPhoto: async (_token: string, _pageId: string, ids: string[], message: string) => (graph.calls.push(`feed [${ids}] ${message}`), 'page_post-2'),
  metaPageReelStart: async () => (graph.calls.push('reel start'), { videoId: '179000000000000001', uploadUrl: 'https://rupload.facebook.com/video-upload/v27.0/179000000000000001' }),
  metaPageReelUpload: async (_token: string, uploadUrl: string, fileUrl: string) => void graph.calls.push(`reel upload ${uploadUrl} ${fileUrl}`),
  metaPageReelFinish: async (_token: string, _pageId: string, videoId: string, description: string) => {
    if (graph.reel.finishError) throw graph.reel.finishError
    graph.calls.push(`reel finish ${videoId} ${description}`)
  },
  metaPageReelStatus: async () =>
    graph.reel.failure ? { state: 'failed', reason: graph.reel.failure } : { state: 'ready', reason: null },
  metaPageVideoPermalink: async (_token: string, videoId: string) => {
    if (graph.reel.permalinkError) throw graph.reel.permalinkError
    return `https://www.facebook.com/reel/${videoId}/`
  },
}))

/** What TikTok was asked, the creator it reports, and what status/fetch and content/init answer. */
const tt = vi.hoisted(() => ({
  calls: [] as string[],
  privacyLevels: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
  statuses: [] as { status: string; failReason: string | null; postId: string | null }[],
  initError: null as Error | null,
}))
vi.mock('#/server/social/tiktok', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/server/social/tiktok')>()),
  tiktokCreatorInfo: async () => ({
    nickname: 'Dana',
    username: 'dana',
    avatarUrl: null,
    privacyLevels: tt.privacyLevels,
    commentDisabled: false,
    duetDisabled: false,
    stitchDisabled: false,
    maxDurationSec: 600,
  }),
  tiktokInitPhotos: async (_token: string, info: Record<string, unknown>, urls: string[]) => {
    if (tt.initError) throw tt.initError
    tt.calls.push(`init ${JSON.stringify(info)}`, ...urls.map((url) => `photo ${url}`))
    return 'p_pub_url~v2.1'
  },
  tiktokPublishStatus: async () => tt.statuses.shift() ?? { status: 'PUBLISH_COMPLETE', failReason: null, postId: '7300000000000000001' },
}))

const { createPublishJob, createPublishJobInput, getPublishJob, listPublishJobs, listPublishTargets } = await import('./jobs')
const { PublishFailure } = await import('./platforms')
const { PUBLISHERS } = await import('./publishers')
const { tiktokPublisher } = await import('./tiktok')
const { PublishWorkflow } = await import('./workflow')

const created: string[] = []
let createFails = false
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  PUBLISH: {
    create: async ({ id }: { id: string }) => {
      if (createFails) throw new Error('Workflows is unavailable')
      if (created.includes(id)) throw new Error('instance.already_exists')
      created.push(id)
    },
  },
})

const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const dana = { userId: 'u1' }
const jobId = '00000000-0000-4000-8000-000000000001'
const request = (over: Record<string, unknown> = {}) => ({
  jobId,
  brandId: 'b1',
  accountId: 'a1',
  mediaIds: ['m1'],
  caption: 'Hello',
  settings: { mode: 'fast' },
  ...over,
})

/** Runs the Workflow inline: each step runs once, sleeps return at once, retries are not simulated. */
async function runWorkflow(id = jobId) {
  const step = {
    do: async (_name: string, ...args: unknown[]) => (args.at(-1) as () => Promise<unknown>)(),
    sleep: async () => {},
  }
  return new PublishWorkflow({} as never, {} as never).run({ payload: { jobId: id } } as never, step as never)
}

beforeEach(() => {
  created.length = 0
  createFails = false
  graph.calls.length = 0
  graph.statuses.clear()
  graph.next = 0
  graph.refusePhoto = 0
  graph.reel = { finishError: null, failure: null, permalinkError: null }
  tt.calls.length = 0
  tt.privacyLevels = ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']
  tt.statuses.length = 0
  tt.initError = null
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic video.list video.publish', 'u1', 0);
    INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes)
      VALUES ('m1', 'b1', 'u1', 'video', 'ready', 'a.mp4', 'video/mp4', 10),
             ('m2', 'b1', 'u1', 'image', 'ready', 'a.jpg', 'image/jpeg', 10),
             ('m3', 'b1', 'u1', 'video', 'uploading', 'b.mp4', 'video/mp4', 10),
             ('m7', 'b2', 'u2', 'image', 'ready', 'e.jpg', 'image/jpeg', 10);
    INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, width, height)
      VALUES ('s1', 'b1', 'u1', 'image', 'ready', 's1.jpg', 'image/jpeg', 10, 1080, 1350),
             ('s2', 'b1', 'u1', 'image', 'ready', 's2.jpg', 'image/jpeg', 10, 1080, 1350),
             ('s3', 'b1', 'u1', 'image', 'ready', 's3.jpg', 'image/jpeg', 10, 1080, 1350),
             ('wide', 'b1', 'u1', 'image', 'ready', 'w.jpg', 'image/jpeg', 10, 3000, 1000);
    INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, duration_ms)
      VALUES ('v3', 'b1', 'u1', 'video', 'ready', 'v3.mp4', 'video/mp4', 10, 3000),
             ('v2', 'b1', 'u1', 'video', 'ready', 'v2.mp4', 'video/mp4', 10, 2999),
             ('v91', 'b1', 'u1', 'video', 'ready', 'v91.mp4', 'video/mp4', 10, 90_001);
  `)
  PUBLISHERS.tiktok = {
    scope: 'video.publish',
    kinds: ['video'],
    maxItems: 1,
    settings: z.object({ mode: z.literal('fast') }),
    run: async (ctx) => {
      const remoteId = await ctx.do('init', async () => 'pub-1', { once: true })
      await ctx.progress('processing', remoteId)
      let checks = 0
      return ctx.poll('status', async () => (++checks < 3 ? null : { platformPostId: 'p1', permalink: 'https://t.co/p1' }))
    },
  }
})

describe('createPublishJob', () => {
  it('saves a queued job and starts its Workflow under the job id', async () => {
    const result = await createPublishJob(dana, request())
    expect(result).toMatchObject({ ok: true, job: { id: jobId, status: 'queued', accountName: 'dana', mediaKind: 'video' } })
    expect(created).toEqual([jobId])
  })

  it('returns the same job for a doubled submit and starts one Workflow', async () => {
    await createPublishJob(dana, request())
    expect(await createPublishJob(dana, request())).toMatchObject({ ok: true, job: { id: jobId } })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 1 }])
    expect(created).toEqual([jobId])
  })

  it('starts the Workflow on a retry when the first attempt saved the job but never started it', async () => {
    createFails = true
    await expect(createPublishJob(dana, request())).rejects.toThrow()
    createFails = false
    expect(await createPublishJob(dana, request())).toMatchObject({ ok: true, job: { id: jobId, status: 'queued' } })
    expect(created).toEqual([jobId])
  })

  it.each([
    ['another user', { actor: { userId: 'u2' } }, 'not_found'],
    ['an account the brand has not connected', { accountId: 'a2' }, 'not_found'],
    ['a file still uploading', { mediaIds: ['m3'] }, 'media_not_ready'],
    ['a kind of file the platform takes no', { mediaIds: ['m2'] }, 'unsupported_media'],
    ['settings the platform rejects', { settings: { mode: 'slow' } }, 'invalid_settings'],
    ['a file of another brand', { mediaIds: ['m7'] }, 'not_found'],
    ['a file nobody uploaded', { mediaIds: ['nope'] }, 'not_found'],
    ['the same file twice', { mediaIds: ['m1', 'm1'] }, 'not_found'],
    ['a file still uploading among others', { mediaIds: ['m1', 'm3'] }, 'media_not_ready'],
  ])('refuses %s', async (_, over, error) => {
    const { actor = dana, ...rest } = over as { actor?: typeof dana }
    expect(await createPublishJob(actor, request(rest))).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it('refuses an account connected without the publish scope, and lists it as blocked', async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'video.list'`)
    expect(await createPublishJob(dana, request())).toEqual({ ok: false, error: 'missing_scope' })
    expect(await listPublishTargets(dana, { brandId: 'b1' })).toMatchObject({ ok: true, targets: [{ accountId: 'a1', blocked: 'missing_scope' }] })
    PUBLISHERS.tiktok!.scopeRequested = () => false
    expect(await listPublishTargets(dana, { brandId: 'b1' })).toMatchObject({ ok: true, targets: [{ accountId: 'a1', blocked: 'unsupported' }] })
  })
})

describe('Reply to comments on a published post', () => {
  it('offers it only for a published Instagram post of a live connection, while auto replies are on', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a2', 'instagram', '17841400000000001', 'dana.studio');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c2', 'b1', 'a2', 'instagram', 'active', 'instagram_basic', 'u1', 0);
      INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, platform_post_id, created_at) VALUES
        ('j1', 'b1', 'a2', 'instagram', 'u1', '', '{}', 'published', '17900000000000001', 3),
        ('j2', 'b1', 'a2', 'instagram', 'u1', '', '{}', 'failed', NULL, 2),
        ('j3', 'b1', 'a1', 'tiktok', 'u1', '', '{}', 'published', 'p1', 1);
      INSERT INTO publish_job_media (job_id, ordinal, media_id) VALUES ('j1', 0, 'm2'), ('j2', 0, 'm2'), ('j3', 0, 'm1');
    `)
    const replyTo = async () => {
      const result = await listPublishJobs(dana, { brandId: 'b1' })
      return result.ok ? result.jobs.map((j) => [j.id, j.replyTo]) : result.error
    }
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true' })
    expect(await replyTo()).toEqual([
      ['j1', { connectionId: 'c2', mediaId: '17900000000000001' }],
      ['j2', null],
      ['j3', null],
    ])
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'disconnected' WHERE id = 'c2'`)
    expect((await replyTo())[0]).toEqual(['j1', null])
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'active' WHERE id = 'c2'`)
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect((await replyTo())[0]).toEqual(['j1', null])
  })
})

describe('PublishWorkflow', () => {
  const job = () => rows(`SELECT status, remote_id, platform_post_id, permalink, error_code, platform_error FROM publish_job`)[0]

  it('posts, keeps the remote id, and ends published with the permalink', async () => {
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(job()).toEqual({ status: 'published', remote_id: 'pub-1', platform_post_id: 'p1', permalink: 'https://t.co/p1', error_code: null, platform_error: null })
  })

  it('ends failed on a refusal the platform reports', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) =>
      ctx.do('init', async () => {
        throw new PublishFailure('platform_rejected', { platformError: 'spam_risk' })
      })
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'spam_risk' })
  })

  it('ends unconfirmed when a call that may have posted fails without an answer', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) =>
      ctx.do('post', async () => {
        throw new PlatformError('transient')
      }, { once: true })
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
    expect(job()).toMatchObject({ status: 'unconfirmed', error_code: 'platform_unavailable' })
  })

  it.each([
    ['the token stops working', new PlatformError('auth_invalid', { code: 'invalid_grant' }), 'unconfirmed', 'needs_reauth'],
    ['the status call is rate limited', new PlatformError('rate_limited', { code: 'rate_limit_exceeded' }), 'unconfirmed', 'rate_limited'],
    ['the platform reports the post failed', new PublishFailure('platform_rejected', { platformError: 'spam_risk', definite: true }), 'failed', 'platform_rejected'],
  ])('after the post call, ends %s as %s', async (_, error, status, code) => {
    PUBLISHERS.tiktok!.run = async (ctx) => {
      await ctx.do('upload', async () => null, { once: true })
      return ctx.poll('status', async () => {
        throw error
      })
    }
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status })
    expect(job()).toMatchObject({ status, error_code: code })
  })

  it.each([
    ['a refusal with the platform code is definite', new PlatformError('bad_response', { code: 100 }), 'failed'],
    ['an answer that does not parse is not', new PlatformError('bad_response'), 'unconfirmed'],
  ])('during the post call, %s', async (_, error, status) => {
    PUBLISHERS.tiktok!.run = async (ctx) =>
      ctx.do('post', async () => {
        throw error
      }, { once: true })
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status })
  })

  it('ends unconfirmed when the platform never finishes processing a post', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) => {
      await ctx.do('post', async () => 'pub-1', { once: true })
      return ctx.poll('status', async (): Promise<{ platformPostId: string; permalink: string } | null> => null)
    }
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
    expect(job()).toMatchObject({ status: 'unconfirmed', error_code: 'timed_out' })
  })

  it('ends failed when the wait times out before the call that posts', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) => ctx.poll('draft', async (): Promise<{ platformPostId: string; permalink: string } | null> => null)
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'timed_out' })
  })

  it('does nothing for a job that already finished', async () => {
    await createPublishJob(dana, request())
    await runWorkflow()
    expect(await runWorkflow()).toEqual({ status: 'skipped' })
  })
})

describe('carousels', () => {
  const ids = ['s2', 's1', 's3']
  const ig = (over: Record<string, unknown> = {}) => request({ accountId: 'ig1', mediaIds: ids, ...over })
  const signed = (id: string) => `https://glendy.test/api/media/${id}/file\\?expires=\\d+&sig=[\\w-]+`

  beforeEach(() => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
        ('ig1', 'instagram', '17841400000000001', 'dana.studio'), ('fb1', 'facebook', '61550000000001', NULL);
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
        ('c-ig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u1', 0),
        ('c-fb', 'b1', 'fb1', 'facebook', 'active', 'pages_show_list pages_manage_posts', 'u1', 0);
    `)
  })

  it('saves a carousel for Instagram with its files in the order asked for', async () => {
    expect(await createPublishJob(dana, ig({ settings: {} }))).toMatchObject({
      ok: true,
      job: { id: jobId, status: 'queued', platform: 'instagram', mediaKind: 'image', mediaCount: 3 },
    })
    expect(rows(`SELECT ordinal, media_id FROM publish_job_media ORDER BY ordinal`)).toEqual([
      { ordinal: 0, media_id: 's2' },
      { ordinal: 1, media_id: 's1' },
      { ordinal: 2, media_id: 's3' },
    ])
    expect(await listPublishJobs(dana, { brandId: 'b1' })).toMatchObject({ ok: true, jobs: [{ id: jobId, mediaCount: 3 }] })
  })

  it("never adds files to another user's job that has the same id", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('ig2', 'instagram', '17841400000000002', 'eve');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c-ig2', 'b2', 'ig2', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u2', 0);
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes)
        VALUES ('m8', 'b2', 'u2', 'image', 'ready', 'f.jpg', 'image/jpeg', 10);
    `)
    await createPublishJob(dana, ig({ settings: {}, mediaIds: ['s1'] }))
    const eve = await createPublishJob({ userId: 'u2' }, ig({ settings: {}, brandId: 'b2', accountId: 'ig2', mediaIds: ['m7', 'm8'] }))
    expect(eve).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT ordinal, media_id FROM publish_job_media`)).toEqual([{ ordinal: 0, media_id: 's1' }])
  })

  it('keeps one job and one list of files for a doubled submit', async () => {
    await createPublishJob(dana, ig({ settings: {} }))
    await createPublishJob(dana, ig({ settings: {} }))
    expect(rows(`SELECT count(*) AS n FROM publish_job_media`)).toEqual([{ n: 3 }])
  })

  it.each([
    ['more than one file for TikTok', 'a1', ids, { mode: 'fast' }],
    ['a video among the files of a Facebook post', 'fb1', ['s1', 'm1'], {}],
  ])('refuses %s', async (_, accountId, mediaIds, settings) => {
    expect(await createPublishJob(dana, ig({ accountId, mediaIds, settings }))).toEqual({ ok: false, error: 'unsupported_media' })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it("refuses a file Instagram would crop badly, wherever it sits in the carousel", async () => {
    expect(await createPublishJob(dana, ig({ settings: {}, mediaIds: ['s1', 'wide', 's3'] }))).toEqual({ ok: false, error: 'bad_aspect_ratio' })
  })

  it('takes 1 to 35 distinct files', () => {
    const parse = (mediaIds: string[]) => createPublishJobInput.safeParse(ig({ mediaIds })).success
    const many = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`)
    expect([parse([]), parse(['a']), parse(many(35)), parse(many(36)), parse(['a', 'a'])]).toEqual([false, true, true, false, false])
  })

  it('lists how many files each account takes', async () => {
    const result = await listPublishTargets(dana, { brandId: 'b1' })
    expect(result.ok && result.targets.map((t) => [t.platform, t.maxItems])).toEqual([['tiktok', 1], ['instagram', 20], ['facebook', 20]])
  })

  describe('made from a carousel', () => {
    const second = '00000000-0000-4000-8000-000000000002'
    const third = '00000000-0000-4000-8000-000000000003'
    const fromExport = (over: Record<string, unknown> = {}) => ig({ settings: {}, carouselExportId: 'e1', mediaIds: ['e1-1', 'e1-0'], ...over })
    const listed = async (carouselId?: string) => {
      const result = await listPublishJobs(dana, { brandId: 'b1', carouselId })
      return result.ok && result.jobs.map((j) => j.id).sort()
    }

    beforeEach(() => {
      // k1 and k2 are Dana's carousels, k3 is Eve's. Slides copied from an export are media `<export id>-<ordinal>`.
      // e3-0 is in Dana's brand only so that the brand check is what refuses it.
      harness.current.sqlite.exec(`
        INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
          ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1), ('p2', 'tiktok', 'a1', 'v2', 'https://x.co/v2', 'video', 2);
        INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
          ('vc1', 'b1', 'p1', 'u1', 'ready'), ('vc2', 'b1', 'p2', 'u1', 'ready'), ('vc3', 'b2', 'p1', 'u2', 'ready');
        INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title) VALUES
          ('k1', 'vc1', 'b1', 'u1', 'draft', 'One'), ('k2', 'vc2', 'b1', 'u1', 'draft', 'Two'), ('k3', 'vc3', 'b2', 'u2', 'draft', 'Eve');
        INSERT INTO carousel_export (id, carousel_id, revision, aspect, status, finished_at) VALUES
          ('e1', 'k1', 1, '4:5', 'ready', 1), ('e2', 'k2', 1, '4:5', 'ready', 1), ('e3', 'k3', 1, '4:5', 'ready', 1);
        INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES
          ('e1', 0, 'x/01.jpg', 1080, 1350), ('e1', 1, 'x/02.jpg', 1080, 1350), ('e2', 0, 'y/01.jpg', 1080, 1350), ('e3', 0, 'z/01.jpg', 1080, 1350);
        INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, width, height) VALUES
          ('e1-0', 'b1', 'u1', 'image', 'ready', 'One-01.jpg', 'image/jpeg', 10, 1080, 1350),
          ('e1-1', 'b1', 'u1', 'image', 'ready', 'One-02.jpg', 'image/jpeg', 10, 1080, 1350),
          ('e2-0', 'b1', 'u1', 'image', 'ready', 'Two-01.jpg', 'image/jpeg', 10, 1080, 1350),
          ('e3-0', 'b1', 'u1', 'image', 'ready', 'Eve-01.jpg', 'image/jpeg', 10, 1080, 1350);
      `)
    })

    it('saves the export on the job and reports its carousel, while uploaded files link to none', async () => {
      expect(await createPublishJob(dana, fromExport())).toMatchObject({ ok: true, job: { id: jobId, carouselExportId: 'e1', carouselId: 'k1' } })
      expect(await createPublishJob(dana, ig({ jobId: second, settings: {} }))).toMatchObject({ ok: true, job: { id: second, carouselExportId: null, carouselId: null } })
      expect(rows(`SELECT id, carousel_export_id FROM publish_job ORDER BY id`)).toEqual([
        { id: jobId, carousel_export_id: 'e1' },
        { id: second, carousel_export_id: null },
      ])
      expect(await getPublishJob(dana, { jobId })).toMatchObject({ ok: true, job: { carouselExportId: 'e1', carouselId: 'k1' } })
    })

    it.each([
      ['an export of another brand', { carouselExportId: 'e3', mediaIds: ['e3-0'] }],
      ['an export nobody made', { carouselExportId: 'nope', mediaIds: ['e1-0'] }],
      ['a file the export did not make', { mediaIds: ['e1-0', 's1'] }],
      ["another export's slide", { carouselExportId: 'e2', mediaIds: ['e2-0', 'e1-0'] }],
    ])('refuses %s, and saves nothing', async (_, over) => {
      expect(await createPublishJob(dana, fromExport(over))).toEqual({ ok: false, error: 'not_found' })
      expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
      expect(created).toEqual([])
    })

    it("lists one carousel's posts", async () => {
      await createPublishJob(dana, fromExport())
      await createPublishJob(dana, fromExport({ jobId: second, carouselExportId: 'e2', mediaIds: ['e2-0'] }))
      await createPublishJob(dana, ig({ jobId: third, settings: {} }))
      expect([await listed('k1'), await listed('k2'), await listed('k3'), await listed()]).toEqual([[jobId], [second], [], [jobId, second, third]])
    })

    it('keeps the job, unlinked, when its export goes', async () => {
      await createPublishJob(dana, fromExport())
      harness.current.sqlite.exec(`DELETE FROM carousel_export WHERE id = 'e1'`)
      expect(await getPublishJob(dana, { jobId })).toMatchObject({ ok: true, job: { id: jobId, mediaCount: 2, carouselExportId: null, carouselId: null } })
    })
  })

  describe('posted by the Workflow', () => {
    const job = () => rows(`SELECT status, remote_id, platform_post_id, permalink, error_code, platform_error FROM publish_job`)[0]

    it('makes a child container per file, one carousel container over them, and posts it once', async () => {
      await createPublishJob(dana, ig({ settings: {}, caption: 'Three slides' }))
      expect(await runWorkflow()).toEqual({ status: 'published' })
      expect(graph.calls).toEqual([
        expect.stringMatching(new RegExp(`^item c1 image ${signed('s2')}$`)),
        expect.stringMatching(new RegExp(`^item c2 image ${signed('s1')}$`)),
        expect.stringMatching(new RegExp(`^item c3 image ${signed('s3')}$`)),
        'carousel c4 [c1,c2,c3] Three slides',
        'publish c4',
      ])
      expect(job()).toEqual({ status: 'published', remote_id: 'c4', platform_post_id: 'ig-post-1', permalink: 'https://www.instagram.com/p/fake/', error_code: null, platform_error: null })
    })

    it('still posts a single file as a plain container', async () => {
      await createPublishJob(dana, ig({ settings: {}, mediaIds: ['s1'] }))
      expect(await runWorkflow()).toEqual({ status: 'published' })
      expect(graph.calls).toEqual([expect.stringMatching(new RegExp(`^single c1 image ${signed('s1')}$`)), 'publish c1'])
    })

    it('fails the job, posting nothing, when Instagram rejects a child', async () => {
      graph.statuses.set('c2', 'ERROR')
      await createPublishJob(dana, ig({ settings: {} }))
      expect(await runWorkflow()).toEqual({ status: 'failed' })
      expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'ERROR' })
      expect(graph.calls.filter((c) => c.startsWith('carousel') || c.startsWith('publish'))).toEqual([])
    })

    it('uploads each photo to a Facebook Page unpublished, then posts them once as one post, in order', async () => {
      await createPublishJob(dana, ig({ accountId: 'fb1', settings: {}, caption: 'Three slides' }))
      expect(await runWorkflow()).toEqual({ status: 'published' })
      expect(graph.calls).toEqual([
        expect.stringMatching(new RegExp(`^unpublished p1 ${signed('s2')}$`)),
        expect.stringMatching(new RegExp(`^unpublished p2 ${signed('s1')}$`)),
        expect.stringMatching(new RegExp(`^unpublished p3 ${signed('s3')}$`)),
        'feed [p1,p2,p3] Three slides',
      ])
      expect(job()).toEqual({ status: 'published', remote_id: null, platform_post_id: 'page_post-2', permalink: 'https://www.facebook.com/page_post-2', error_code: null, platform_error: null })
    })

    it('fails the Facebook job, posting nothing, when Facebook refuses a photo', async () => {
      graph.refusePhoto = 2
      await createPublishJob(dana, ig({ accountId: 'fb1', settings: {} }))
      expect(await runWorkflow()).toEqual({ status: 'failed' })
      expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: '324' })
      expect(graph.calls.some((c) => c.startsWith('feed'))).toBe(false)
    })

    it('still posts a single photo to a Facebook Page as one published photo', async () => {
      await createPublishJob(dana, ig({ accountId: 'fb1', settings: {}, mediaIds: ['s1'] }))
      expect(await runWorkflow()).toEqual({ status: 'published' })
      expect(graph.calls).toEqual([expect.stringMatching(new RegExp(`^page photo ${signed('s1')} Hello$`))])
      expect(job()).toMatchObject({ status: 'published', platform_post_id: 'page_post-1', permalink: 'https://www.facebook.com/page_post-1' })
    })

    describe('a single video to a Facebook Page, as a Reel', () => {
      const reel = () => ig({ accountId: 'fb1', settings: {}, mediaIds: ['v3'] })

      it('starts a session, has Meta fetch the file, publishes it once, and links the Reel', async () => {
        await createPublishJob(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(graph.calls).toEqual([
          'reel start',
          expect.stringMatching(new RegExp(`^reel upload https://rupload.facebook.com/video-upload/v27.0/179000000000000001 ${signed('v3')}$`)),
          'reel finish 179000000000000001 Hello',
        ])
        expect(job()).toEqual({
          status: 'published',
          remote_id: '179000000000000001',
          platform_post_id: '179000000000000001',
          permalink: 'https://www.facebook.com/reel/179000000000000001/',
          error_code: null,
          platform_error: null,
        })
      })

      it.each([
        ['under 3 seconds', 'v2', 'video_too_short'],
        ['over 90 seconds', 'v91', 'video_too_long'],
      ])('refuses a video %s, and saves nothing', async (_, id, error) => {
        expect(await createPublishJob(dana, ig({ accountId: 'fb1', settings: {}, mediaIds: [id] }))).toEqual({ ok: false, error })
        expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
      })

      it('ends unconfirmed when finish gets no answer, since the Reel may be live', async () => {
        graph.reel.finishError = new PlatformError('transient')
        await createPublishJob(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
        expect(job()).toMatchObject({ status: 'unconfirmed', error_code: 'platform_unavailable' })
      })

      it("fails the job with Meta's reason when processing or publishing errors", async () => {
        graph.reel.failure = 'Resolution too low.'
        await createPublishJob(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'failed' })
        expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'Resolution too low.' })
      })

      it('still ends published, with no link, when the permalink read fails', async () => {
        graph.reel.permalinkError = new PlatformError('bad_response')
        await createPublishJob(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(job()).toMatchObject({ status: 'published', platform_post_id: '179000000000000001', permalink: null })
      })
    })

    it('fails the job, posting nothing, when Instagram rejects the carousel', async () => {
      graph.statuses.set('c4', 'EXPIRED')
      await createPublishJob(dana, ig({ settings: {} }))
      expect(await runWorkflow()).toEqual({ status: 'failed' })
      expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected' })
      expect(graph.calls.some((c) => c.startsWith('publish'))).toBe(false)
    })
  })
})

describe('TikTok photo posts', () => {
  const photos = { kind: 'image', privacyLevel: 'PUBLIC_TO_EVERYONE', allowComment: true, disclose: true, yourBrand: true, brandedContent: false, autoAddMusic: true }
  const tiktok = (over: Record<string, unknown> = {}) => request({ mediaIds: ['s2', 's1', 's3'], caption: 'Three slides', settings: photos, ...over })
  const job = () => rows(`SELECT status, remote_id, platform_post_id, permalink, error_code, platform_error FROM publish_job`)[0]
  const signed = (id: string) => `photo https://glendy.test/api/media/${id}/file?expires=`

  beforeEach(() => {
    PUBLISHERS.tiktok = tiktokPublisher
  })

  it('saves a carousel for TikTok with its photos in order', async () => {
    expect(await createPublishJob(dana, tiktok())).toMatchObject({ ok: true, job: { platform: 'tiktok', mediaKind: 'image', mediaCount: 3 } })
    expect(rows(`SELECT media_id FROM publish_job_media ORDER BY ordinal`)).toEqual([{ media_id: 's2' }, { media_id: 's1' }, { media_id: 's3' }])
  })

  it('lists TikTok as taking up to 35 photos, and Instagram and Facebook still 20', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('ig1', 'instagram', '17841400000000001', 'dana.studio');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c-ig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u1', 0);
    `)
    const result = await listPublishTargets(dana, { brandId: 'b1' })
    expect(result.ok && result.targets.map((t) => [t.platform, t.kinds, t.maxItems])).toEqual([
      ['tiktok', ['video', 'image'], 35],
      ['instagram', ['image', 'video'], 20],
    ])
  })

  it.each([
    ['a video among the photos', { mediaIds: ['s1', 'm1'] }, 'unsupported_media'],
    ['photo settings for a video', { mediaIds: ['m1'] }, 'invalid_settings'],
    ['settings with Duet, which photo posts lack', { settings: { ...photos, kind: 'video', allowDuet: true, allowStitch: false } }, 'invalid_settings'],
    ['a privacy level the creator was not offered', { settings: { ...photos, privacyLevel: 'MUTUAL_FOLLOW_FRIENDS' } }, 'privacy_not_allowed'],
    ['a photo over 1080p', { mediaIds: ['s1', 'wide'] }, 'photo_too_large'],
  ])('refuses %s before the job exists', async (_, over, error) => {
    expect(await createPublishJob(dana, tiktok(over))).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it('posts the photos once, in order, from signed URLs, and links the public post', async () => {
    await createPublishJob(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(tt.calls).toEqual([
      `init ${JSON.stringify({ description: 'Three slides', privacy_level: 'PUBLIC_TO_EVERYONE', disable_comment: false, auto_add_music: true, brand_content_toggle: false, brand_organic_toggle: true })}`,
      expect.stringContaining(signed('s2')),
      expect.stringContaining(signed('s1')),
      expect.stringContaining(signed('s3')),
    ])
    expect(job()).toEqual({
      status: 'published',
      remote_id: 'p_pub_url~v2.1',
      platform_post_id: '7300000000000000001',
      permalink: 'https://www.tiktok.com/@dana/photo/7300000000000000001',
      error_code: null,
      platform_error: null,
    })
  })

  it('ends published without a link for a private post, after TikTok pulls the photos', async () => {
    tt.statuses.push({ status: 'PROCESSING_DOWNLOAD', failReason: null, postId: null }, { status: 'PUBLISH_COMPLETE', failReason: null, postId: null })
    await createPublishJob(dana, tiktok({ settings: { ...photos, privacyLevel: 'SELF_ONLY' } }))
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(job()).toMatchObject({ status: 'published', platform_post_id: null, permalink: null })
  })

  it('fails the job when TikTok reports the post failed', async () => {
    tt.statuses.push({ status: 'FAILED', failReason: 'file_format_check_failed', postId: null })
    await createPublishJob(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'file_format_check_failed' })
  })

  it("fails the job, posting nothing, when TikTok refuses the photos' domain", async () => {
    tt.initError = new PlatformError('bad_response', { code: 'url_ownership_unverified' })
    await createPublishJob(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'url_ownership_unverified' })
  })

  it('leaves the job unconfirmed when content/init gets no answer, since TikTok may have started the post', async () => {
    tt.initError = new PlatformError('transient')
    await createPublishJob(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
  })

  it('fails the job, posting nothing, when the creator stopped offering the privacy level', async () => {
    await createPublishJob(dana, tiktok())
    tt.privacyLevels = ['SELF_ONLY']
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'privacy_not_allowed' })
    expect(tt.calls).toEqual([])
  })
})
