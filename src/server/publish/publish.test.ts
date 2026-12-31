import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { migratedDrizzle } from '#/server/db/test-db'
import type { Actor } from '#/server/social/connect'
import { PlatformError } from '#/server/social/types'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
const getAccessToken = vi.hoisted(() => vi.fn(async () => 'token'))
vi.mock('#/server/social/tokens', () => ({ getAccessToken }))
const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: captured }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

/** What Meta's Graph API was asked, in order, what the fake containers answer, which Page photo upload
 *  (counting from 1) Facebook refuses, and what a Reel's finish, status and permalink calls answer or throw. */
const graph = vi.hoisted(() => ({
  calls: [] as string[],
  statuses: new Map<string, string>(),
  next: 0,
  refusePhoto: 0,
  reel: { finishError: null as Error | null, failure: null as string | null, permalinkError: null as Error | null, thumbnailError: null as Error | null },
}))
vi.mock('#/server/social/meta', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/server/social/meta')>()),
  metaInstagramContainer: async (_token: string, _igId: string, media: { kind: string; url: string; reel?: object }) => {
    const id = `c${++graph.next}`
    const reel = media.reel && Object.keys(media.reel).length ? ` ${JSON.stringify(media.reel)}` : ''
    graph.calls.push(`${'carouselItem' in media ? 'item' : 'single'} ${id} ${media.kind} ${media.url}${reel}`)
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
  metaPageVideoThumbnail: async (_token: string, videoId: string, jpeg: ArrayBuffer) => {
    if (graph.reel.thumbnailError) throw graph.reel.thumbnailError
    graph.calls.push(`thumbnail ${videoId} ${jpeg.byteLength} bytes`)
  },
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
  tiktokInitVideo: async (_token: string, info: Record<string, unknown>, url: string) => {
    tt.calls.push(`init ${JSON.stringify(info)}`, url)
    if (tt.initError) throw tt.initError
    return 'v_pub_url~v2.1'
  },
  tiktokInitPhotos: async (_token: string, info: Record<string, unknown>, urls: string[]) => {
    if (tt.initError) throw tt.initError
    tt.calls.push(`init ${JSON.stringify(info)}`, ...urls.map((url) => `photo ${url}`))
    return 'p_pub_url~v2.1'
  },
  tiktokPublishStatus: async () => tt.statuses.shift() ?? { status: 'PUBLISH_COMPLETE', failReason: null, postId: '7300000000000000001' },
}))

/** What YouTube was asked, the errors its calls throw, by call, and the statuses it answers before `processed`. */
const yt = vi.hoisted(() => ({ calls: [] as string[], errors: {} as Partial<Record<'session' | 'part' | 'last' | 'thumbnail', Error>>, lost: 0, statuses: [] as ({ uploadStatus: string; rejectionReason?: string } | null)[] }))
vi.mock('#/server/social/youtube', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/server/social/youtube')>()),
  youtubeStartUpload: async (_token: string, video: object, file: { sizeBytes: number }) => {
    if (yt.errors.session) throw yt.errors.session
    yt.calls.push(`session ${JSON.stringify(video)} ${file.sizeBytes}`)
    return 'https://upload.test/1'
  },
  youtubeUploadUntil: async (_token: string, _session: string, file: { sizeBytes: number }, end: number) => {
    const last = end === file.sizeBytes
    if (last && yt.lost-- > 0) throw new PlatformError('transient')
    const error = yt.errors[last ? 'last' : 'part']
    if (error) throw error
    yt.calls.push(`until ${end}`)
    return last ? 'short-1' : null
  },
  youtubeVideoStatus: async () => (yt.statuses.length ? yt.statuses.shift() : { uploadStatus: 'processed' }),
  youtubeSetThumbnail: async (_token: string, videoId: string, jpeg: ArrayBuffer) => {
    if (yt.errors.thumbnail) throw yt.errors.thumbnail
    yt.calls.push(`thumbnail ${videoId} ${jpeg.byteLength} bytes`)
  },
}))

const { listPublishJobs, listPublishTargets } = await import('./jobs')
const { createPost, createPostInput, retryPostAccount } = await import('./posts')
const { postScheduledNow, reschedulePost } = await import('./schedule')
const { PublishFailure } = await import('./platforms')
const { PUBLISHERS } = await import('./publishers')
const { tiktokPublisher } = await import('./tiktok')
const { PublishWorkflow } = await import('./workflow')

const created: string[] = []
let createFails = false
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  MEDIA: { get: async () => ({ arrayBuffer: async () => new ArrayBuffer(3) }) },
  PUBLISH: {
    create: async ({ id }: { id: string }) => {
      if (createFails) throw new Error('Workflows is unavailable')
      if (created.includes(id)) throw new Error('instance.already_exists')
      created.push(id)
    },
  },
})

/** A post to one account, as the publish page makes it, and that account's outcome. */
async function postOne(actor: Actor, { jobId, brandId, accountId, mediaIds, caption, settings }: ReturnType<typeof request>) {
  const result = await createPost(actor, { postId: jobId, brandId, mediaIds, caption, targets: [{ accountId, jobId, settings }] })
  if (!result.ok) return result
  const { accountId: _, ...outcome } = result.results[0]
  return outcome
}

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

/** Runs the Workflow inline: sleeps return at once, and a step that throws runs again up to `attempts` times. A `failing` step throws as one out of retries. */
async function runWorkflow(id = jobId, failing?: string, attempts = 1) {
  const step = {
    do: async (name: string, ...args: unknown[]) => {
      if (name === failing) throw new Error('step out of retries')
      for (let attempt = 1; ; attempt++) {
        try {
          return await (args.at(-1) as (context: { attempt: number }) => Promise<unknown>)({ attempt })
        } catch (error) {
          if (attempt >= attempts) throw error
        }
      }
    },
    sleep: async () => {},
  }
  return new PublishWorkflow({} as never, {} as never).run({ payload: { jobId: id } } as never, step as never)
}

beforeEach(() => {
  captured.mockClear()
  created.length = 0
  createFails = false
  graph.calls.length = 0
  graph.statuses.clear()
  graph.next = 0
  graph.refusePhoto = 0
  graph.reel = { finishError: null, failure: null, permalinkError: null, thumbnailError: null }
  tt.calls.length = 0
  tt.privacyLevels = ['PUBLIC_TO_EVERYONE', 'SELF_ONLY']
  tt.statuses.length = 0
  tt.initError = null
  yt.calls.length = 0
  yt.errors = {}
  yt.lost = 0
  yt.statuses.length = 0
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
    settings: z.object({ mode: z.literal('fast') }),
    run: async (ctx) => {
      const remoteId = await ctx.do('init', async () => 'pub-1', { once: true })
      await ctx.progress('processing', remoteId)
      let checks = 0
      return ctx.poll('status', async () => (++checks < 3 ? null : { platformPostId: 'p1', permalink: 'https://t.co/p1' }))
    },
  }
})

describe('createPost to one account', () => {
  it('saves a queued job and starts its Workflow under the job id', async () => {
    const result = await postOne(dana, request())
    expect(result).toMatchObject({ ok: true, job: { id: jobId, status: 'queued', accountName: 'dana', mediaKind: 'video' } })
    expect(created).toEqual([jobId])
  })

  it('returns the same job for a doubled submit and starts one Workflow', async () => {
    await postOne(dana, request())
    expect(await postOne(dana, request())).toMatchObject({ ok: true, job: { id: jobId } })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 1 }])
    expect(created).toEqual([jobId])
  })

  it('starts the Workflow on a retry when the first attempt saved the job but never started it', async () => {
    createFails = true
    await expect(postOne(dana, request())).rejects.toThrow()
    createFails = false
    expect(await postOne(dana, request())).toMatchObject({ ok: true, job: { id: jobId, status: 'queued' } })
    expect(created).toEqual([jobId])
  })

  it.each([
    ['another user', { actor: { userId: 'u2' } }, 'not_found'],
    ['an account the brand has not connected', { accountId: 'a2' }, 'not_found'],
    ['a file still uploading', { mediaIds: ['m3'] }, 'media_not_ready'],
    ['settings the platform rejects', { settings: { mode: 'slow' } }, 'invalid_settings'],
    ['a file of another brand', { mediaIds: ['m7'] }, 'not_found'],
    ['a file nobody uploaded', { mediaIds: ['nope'] }, 'not_found'],
    ['the same file twice', { mediaIds: ['m1', 'm1'] }, 'not_found'],
    ['a file still uploading among others', { mediaIds: ['m1', 'm3'] }, 'media_not_ready'],
  ])('refuses %s', async (_, over, error) => {
    const { actor = dana, ...rest } = over as { actor?: typeof dana }
    expect(await postOne(actor, request(rest))).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it('refuses an account connected without the publish scope, and lists it as blocked', async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'video.list'`)
    expect(await postOne(dana, request())).toEqual({ ok: false, error: 'missing_scope' })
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
    await postOne(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(job()).toEqual({ status: 'published', remote_id: 'pub-1', platform_post_id: 'p1', permalink: 'https://t.co/p1', error_code: null, platform_error: null })
  })

  it('ends failed on a refusal the platform reports', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) =>
      ctx.do('init', async () => {
        throw new PublishFailure('platform_rejected', { platformError: 'spam_risk' })
      })
    await postOne(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'spam_risk' })
  })

  it('ends unconfirmed when a call that may have posted fails without an answer', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) =>
      ctx.do('post', async () => {
        throw new PlatformError('transient')
      }, { once: true })
    await postOne(dana, request())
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
    await postOne(dana, request())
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
    await postOne(dana, request())
    expect(await runWorkflow()).toEqual({ status })
  })

  it('ends unconfirmed when the platform never finishes processing a post', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) => {
      await ctx.do('post', async () => 'pub-1', { once: true })
      return ctx.poll('status', async (): Promise<{ platformPostId: string; permalink: string } | null> => null)
    }
    await postOne(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
    expect(job()).toMatchObject({ status: 'unconfirmed', error_code: 'timed_out' })
  })

  it('ends failed when the wait times out before the call that posts', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) => ctx.poll('draft', async (): Promise<{ platformPostId: string; permalink: string } | null> => null)
    await postOne(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'timed_out' })
  })

  it('posts nothing when its brand is deleted while it runs, also with another brand connected to the account', async () => {
    const posted = vi.fn(async () => 'pub-1')
    PUBLISHERS.tiktok!.run = async (ctx) => {
      await ctx.do('upload', async () => null)
      harness.current.sqlite.exec(`DELETE FROM brand WHERE id = 'b1'`)
      await ctx.do('post', posted, { once: true })
      return { platformPostId: 'p1', permalink: null }
    }
    await postOne(dana, request())
    // getAccessToken always answers here, as it would for another brand's connection.
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(posted).not.toHaveBeenCalled()
    expect(await runWorkflow()).toEqual({ status: 'skipped' })
  })

  it('posts nothing when its brand is deleted while its token is refreshed', async () => {
    const posted = vi.fn(async () => 'pub-1')
    PUBLISHERS.tiktok!.run = async (ctx) => ({ platformPostId: await ctx.do('post', posted, { once: true }), permalink: null })
    await postOne(dana, request())
    getAccessToken.mockImplementationOnce(async () => {
      harness.current.sqlite.exec(`DELETE FROM brand WHERE id = 'b1'`)
      return 'token'
    })
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(posted).not.toHaveBeenCalled()
  })

  it('does nothing for a job that already finished', async () => {
    await postOne(dana, request())
    await runWorkflow()
    expect(await runWorkflow()).toEqual({ status: 'skipped' })
  })

  describe('post_publish_finished', () => {
    const finished = (status: 'published' | 'failed', source: 'web' | 'mcp' = 'web') => ['u1', { event: 'post_publish_finished', properties: { platform: 'tiktok', status, scheduled: false, source } }]

    it('is sent once for a published post, also when the Workflow runs again', async () => {
      await postOne(dana, request())
      expect(captured).not.toHaveBeenCalled()
      await runWorkflow()
      await runWorkflow()
      expect(captured.mock.calls).toEqual([finished('published')])
    })

    it('says mcp when an agent posted', async () => {
      const agent = { userId: 'u1', via: 'mcp' } as const
      await postOne(agent, request())
      await runWorkflow()
      expect(captured.mock.calls).toEqual([finished('published', 'mcp')])
    })

    it.each([
      ['a refusal', new PublishFailure('platform_rejected', { platformError: 'spam_risk' }), 'failed'],
      ['a post never confirmed', new PlatformError('transient'), 'unconfirmed'],
    ])('is failed after %s, without what the platform said', async (_, error, status) => {
      PUBLISHERS.tiktok!.run = async (ctx) =>
        ctx.do('post', async () => {
          throw error
        }, { once: true })
      await postOne(dana, request())
      expect(await runWorkflow()).toEqual({ status })
      expect(captured.mock.calls).toEqual([finished('failed')])
    })

    it('leaves out the source of a job made before it was stored', async () => {
      await postOne(dana, request())
      harness.current.sqlite.exec(`UPDATE publish_job SET actor_via = NULL`)
      await runWorkflow()
      expect(captured.mock.calls).toEqual([['u1', { event: 'post_publish_finished', properties: { platform: 'tiktok', status: 'published', scheduled: false } }]])
    })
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
    expect(await postOne(dana, ig({ settings: {} }))).toMatchObject({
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
    await postOne(dana, ig({ settings: {}, mediaIds: ['s1'] }))
    const eve = await postOne({ userId: 'u2' }, ig({ settings: {}, brandId: 'b2', accountId: 'ig2', mediaIds: ['m7', 'm8'] }))
    expect(eve).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT ordinal, media_id FROM publish_job_media`)).toEqual([{ ordinal: 0, media_id: 's1' }])
  })

  it('keeps one job and one list of files for a doubled submit', async () => {
    await postOne(dana, ig({ settings: {} }))
    await postOne(dana, ig({ settings: {} }))
    expect(rows(`SELECT count(*) AS n FROM publish_job_media`)).toEqual([{ n: 3 }])
  })

  it.each([
    ['a video among the photos of a TikTok post', 'a1', ['s1', 'm1'], { mode: 'fast' }],
    ['a video among the files of a Facebook post', 'fb1', ['s1', 'm1'], {}],
  ])('refuses %s', async (_, accountId, mediaIds, settings) => {
    expect(await postOne(dana, ig({ accountId, mediaIds, settings }))).toEqual({ ok: false, error: 'unsupported_media' })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it("refuses a file Instagram would crop badly, wherever it sits in the carousel", async () => {
    expect(await postOne(dana, ig({ settings: {}, mediaIds: ['s1', 'wide', 's3'] }))).toEqual({ ok: false, error: 'bad_aspect_ratio' })
  })

  it('takes 1 to 35 distinct files', () => {
    const parse = (mediaIds: string[]) =>
      createPostInput.safeParse({ postId: jobId, brandId: 'b1', mediaIds, caption: '', targets: [{ accountId: 'ig1', jobId, settings: {} }] }).success
    const many = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`)
    expect([parse([]), parse(['a']), parse(many(35)), parse(many(36)), parse(['a', 'a'])]).toEqual([false, true, true, false, false])
  })

  describe('posted by the Workflow', () => {
    const job = () => rows(`SELECT status, remote_id, platform_post_id, permalink, error_code, platform_error FROM publish_job`)[0]

    it('makes a child container per file, one carousel container over them, and posts it once', async () => {
      await postOne(dana, ig({ settings: {}, caption: 'Three slides' }))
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
      await postOne(dana, ig({ settings: {}, mediaIds: ['s1'] }))
      expect(await runWorkflow()).toEqual({ status: 'published' })
      expect(graph.calls).toEqual([expect.stringMatching(new RegExp(`^single c1 image ${signed('s1')}$`)), 'publish c1'])
    })

    it('fails the job, posting nothing, when Instagram rejects a child', async () => {
      graph.statuses.set('c2', 'ERROR')
      await postOne(dana, ig({ settings: {} }))
      expect(await runWorkflow()).toEqual({ status: 'failed' })
      expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'ERROR' })
      expect(graph.calls.filter((c) => c.startsWith('carousel') || c.startsWith('publish'))).toEqual([])
    })

    it('uploads each photo to a Facebook Page unpublished, then posts them once as one post, in order', async () => {
      await postOne(dana, ig({ accountId: 'fb1', settings: {}, caption: 'Three slides' }))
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
      await postOne(dana, ig({ accountId: 'fb1', settings: {} }))
      expect(await runWorkflow()).toEqual({ status: 'failed' })
      expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: '324' })
      expect(graph.calls.some((c) => c.startsWith('feed'))).toBe(false)
    })

    it('still posts a single photo to a Facebook Page as one published photo', async () => {
      await postOne(dana, ig({ accountId: 'fb1', settings: {}, mediaIds: ['s1'] }))
      expect(await runWorkflow()).toEqual({ status: 'published' })
      expect(graph.calls).toEqual([expect.stringMatching(new RegExp(`^page photo ${signed('s1')} Hello$`))])
      expect(job()).toMatchObject({ status: 'published', platform_post_id: 'page_post-1', permalink: 'https://www.facebook.com/page_post-1' })
    })

    describe('a single video to a Facebook Page, as a Reel', () => {
      const reel = () => ig({ accountId: 'fb1', settings: {}, mediaIds: ['v3'] })

      it('starts a session, has Meta fetch the file, publishes it once, and links the Reel', async () => {
        await postOne(dana, reel())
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
        expect(await postOne(dana, ig({ accountId: 'fb1', settings: {}, mediaIds: [id] }))).toEqual({ ok: false, error })
        expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
      })

      it('ends unconfirmed when finish gets no answer, since the Reel may be live', async () => {
        graph.reel.finishError = new PlatformError('transient')
        await postOne(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
        expect(job()).toMatchObject({ status: 'unconfirmed', error_code: 'platform_unavailable' })
      })

      it("fails the job with Meta's reason when processing or publishing errors", async () => {
        graph.reel.failure = 'Resolution too low.'
        await postOne(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'failed' })
        expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'Resolution too low.' })
      })

      it('still ends published, with no link, when the permalink read fails', async () => {
        graph.reel.permalinkError = new PlatformError('bad_response')
        await postOne(dana, reel())
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(job()).toMatchObject({ status: 'published', platform_post_id: '179000000000000001', permalink: null })
      })
    })

    describe("a reel's cover and trial", () => {
      const reel = (accountId: string, settings: unknown) => ig({ accountId, settings, mediaIds: ['v3'] })

      it.each([
        ['a cover on a carousel', ig({ settings: { cover: { kind: 'frame', ms: 0 } } })],
        ['a trial on a photo', ig({ settings: { trial: { shareIfGood: true } }, mediaIds: ['s1'] })],
        ['a frame past the end of the video', reel('ig1', { cover: { kind: 'frame', ms: 3000 } })],
        ["another brand's image", reel('ig1', { cover: { kind: 'image', mediaId: 'm7' } })],
        ['an image still uploading', reel('ig1', { cover: { kind: 'image', mediaId: 'm3' } })],
        ['an image that is not a JPEG', reel('ig1', { cover: { kind: 'image', mediaId: 'png' } })],
        ["an image over Instagram's 8 MB", reel('ig1', { cover: { kind: 'image', mediaId: 'big' } })],
        ['a frame cover for Facebook, which takes an image', reel('fb1', { cover: { kind: 'frame', ms: 0 } })],
        ['a trial reel on Facebook', reel('fb1', { trial: { shareIfGood: true } })],
      ])('refuses %s, and saves nothing', async (_, over) => {
        harness.current.sqlite.exec(`
          INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes) VALUES
            ('png', 'b1', 'u1', 'image', 'ready', 'c.png', 'image/png', 10), ('big', 'b1', 'u1', 'image', 'ready', 'c.jpg', 'image/jpeg', 9000000);
        `)
        expect(await postOne(dana, over)).toEqual({ ok: false, error: 'invalid_settings' })
        expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
      })

      it('sends Instagram a frame as thumb_offset, and a trial that waits to be shared', async () => {
        await postOne(dana, reel('ig1', { cover: { kind: 'frame', ms: 1200 }, trial: { shareIfGood: false } }))
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(graph.calls[0]).toMatch(new RegExp(`^single c1 video ${signed('v3')} \\{"thumbOffsetMs":1200,"graduation":"MANUAL"\\}$`))
      })

      it('sends Instagram an image as a signed cover_url, and a trial shared if it does well', async () => {
        await postOne(dana, reel('ig1', { cover: { kind: 'image', mediaId: 'm2' }, trial: { shareIfGood: true } }))
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(graph.calls[0]).toMatch(new RegExp(`^single c1 video ${signed('v3')} \\{"coverUrl":"${signed('m2')}","graduation":"SS_PERFORMANCE"\\}$`))
      })

      it("sets the Page Reel's thumbnail once it is published", async () => {
        await postOne(dana, reel('fb1', { cover: { kind: 'image', mediaId: 'm2' } }))
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(graph.calls.slice(2)).toEqual(['reel finish 179000000000000001 Hello', 'thumbnail 179000000000000001 3 bytes'])
      })

      it.each([
        ['refuses it', new PlatformError('scope_missing', { code: 200 })],
        ['never answers', new PlatformError('transient')],
      ])('still ends published, with the default cover, when Meta %s', async (_, error) => {
        graph.reel.thumbnailError = error
        await postOne(dana, reel('fb1', { cover: { kind: 'image', mediaId: 'm2' } }))
        expect(await runWorkflow()).toEqual({ status: 'published' })
        expect(job()).toMatchObject({ status: 'published', platform_post_id: '179000000000000001', permalink: 'https://www.facebook.com/reel/179000000000000001/' })
      })

      it('still ends published when the thumbnail step itself fails', async () => {
        await postOne(dana, reel('fb1', { cover: { kind: 'image', mediaId: 'm2' } }))
        expect(await runWorkflow(jobId, 'reel:thumbnail')).toEqual({ status: 'published' })
        expect(job()).toMatchObject({ status: 'published', platform_post_id: '179000000000000001' })
      })
    })

    it('fails the job, posting nothing, when Instagram rejects the carousel', async () => {
      graph.statuses.set('c4', 'EXPIRED')
      await postOne(dana, ig({ settings: {} }))
      expect(await runWorkflow()).toEqual({ status: 'failed' })
      expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected' })
      expect(graph.calls.some((c) => c.startsWith('publish'))).toBe(false)
    })
  })
})

describe('TikTok Direct Post', () => {
  const photos = { kind: 'image', privacyLevel: 'PUBLIC_TO_EVERYONE', allowComment: true, disclose: true, yourBrand: true, brandedContent: false, autoAddMusic: true }
  const tiktok = (over: Record<string, unknown> = {}) => request({ mediaIds: ['s2', 's1', 's3'], caption: 'Three slides', settings: photos, ...over })
  const job = () => rows(`SELECT status, remote_id, platform_post_id, permalink, error_code, platform_error FROM publish_job`)[0]
  const signed = (id: string) => `photo https://glendy.test/api/media/${id}/file?expires=`

  beforeEach(() => {
    PUBLISHERS.tiktok = tiktokPublisher
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'true' })
  })

  it('refuses every TikTok post and lists the account as pending_review until TikTok approves the app', async () => {
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'false' })
    expect(await postOne(dana, tiktok())).toEqual({ ok: false, error: 'pending_review' })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
    expect(await listPublishTargets(dana, { brandId: 'b1' })).toMatchObject({ ok: true, targets: [{ accountId: 'a1', blocked: 'pending_review' }] })
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'true' })
    expect(await listPublishTargets(dana, { brandId: 'b1' })).toMatchObject({ ok: true, targets: [{ accountId: 'a1', blocked: null }] })
    expect(await postOne(dana, tiktok())).toMatchObject({ ok: true })
  })

  it('leaves a video unconfirmed if TikTok may have accepted its signed URL', async () => {
    tt.initError = new PlatformError('transient')
    const settings = { ...photos, kind: 'video', allowDuet: false, allowStitch: false }
    await postOne(dana, request({ settings, mediaIds: ['v3'] }))
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
    expect(tt.calls).toEqual([expect.stringContaining('"title":"Hello"'), expect.stringContaining('https://glendy.test/api/media/v3/file?expires=')])
  })

  it('saves a carousel for TikTok with its photos in order', async () => {
    expect(await postOne(dana, tiktok())).toMatchObject({ ok: true, job: { platform: 'tiktok', mediaKind: 'image', mediaCount: 3 } })
    expect(rows(`SELECT media_id FROM publish_job_media ORDER BY ordinal`)).toEqual([{ media_id: 's2' }, { media_id: 's1' }, { media_id: 's3' }])
  })

  it.each([
    ['a video among the photos', { mediaIds: ['s1', 'm1'] }, 'unsupported_media'],
    ['photo settings for a video', { mediaIds: ['m1'] }, 'invalid_settings'],
    ['settings with Duet, which photo posts lack', { settings: { ...photos, kind: 'video', allowDuet: true, allowStitch: false } }, 'invalid_settings'],
    ['a privacy level the creator was not offered', { settings: { ...photos, privacyLevel: 'MUTUAL_FOLLOW_FRIENDS' } }, 'privacy_not_allowed'],
    ['a photo over 1080p', { mediaIds: ['s1', 'wide'] }, 'photo_too_large'],
  ])('refuses %s before the job exists', async (_, over, error) => {
    expect(await postOne(dana, tiktok(over))).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it('posts the photos once, in order, from signed URLs, and links the public post', async () => {
    await postOne(dana, tiktok({ settings: { ...photos, title: 'First light' } }))
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(tt.calls).toEqual([
      `init ${JSON.stringify({ title: 'First light', description: 'Three slides', privacy_level: 'PUBLIC_TO_EVERYONE', disable_comment: false, auto_add_music: true, brand_content_toggle: false, brand_organic_toggle: true })}`,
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
    await postOne(dana, tiktok({ settings: { ...photos, privacyLevel: 'SELF_ONLY' } }))
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(job()).toMatchObject({ status: 'published', platform_post_id: null, permalink: null })
  })

  it('fails the job when TikTok reports the post failed', async () => {
    tt.statuses.push({ status: 'FAILED', failReason: 'file_format_check_failed', postId: null })
    await postOne(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'file_format_check_failed' })
  })

  it("fails the job, posting nothing, when TikTok refuses the photos' domain", async () => {
    tt.initError = new PlatformError('bad_response', { code: 'url_ownership_unverified' })
    await postOne(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'platform_rejected', platform_error: 'url_ownership_unverified' })
  })

  it('leaves the job unconfirmed when content/init gets no answer, since TikTok may have started the post', async () => {
    tt.initError = new PlatformError('transient')
    await postOne(dana, tiktok())
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
  })

  it('fails the job, posting nothing, when the creator stopped offering the privacy level', async () => {
    await postOne(dana, tiktok())
    tt.privacyLevels = ['SELF_ONLY']
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ status: 'failed', error_code: 'privacy_not_allowed' })
    expect(tt.calls).toEqual([])
  })
})

describe('YouTube Shorts', () => {
  const PART = 8 * 1024 ** 2
  const settings = { title: ' My Short ', privacyStatus: 'public', madeForKids: false }
  const saved = { title: 'My Short', privacyStatus: 'public', madeForKids: false }
  const short = (over: Record<string, unknown> = {}) => request({ accountId: 'yt1', mediaIds: ['tall'], settings, ...over })
  const job = () => rows(`SELECT status, remote_id, platform_post_id, permalink, error_code, platform_error FROM publish_job`)[0]
  const agent = { userId: 'u1', via: 'mcp' } as const

  beforeEach(() => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('yt1', 'youtube', 'UC1', 'dana');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c-yt', 'b1', 'yt1', 'youtube', 'active', 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload', 'u1', 0);
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, duration_ms, width, height)
        VALUES ('tall', 'b1', 'u1', 'video', 'ready', 't.mp4', 'video/mp4', ${PART * 2 + 5}, 30000, 1080, 1920),
               ('wide-video', 'b1', 'u1', 'video', 'ready', 'w.mp4', 'video/mp4', 10, 30000, 1920, 1080);
    `)
  })

  it('uploads the file in parts, waits for YouTube to process it, and links the Short', async () => {
    yt.statuses.push(null, { uploadStatus: 'uploaded' })
    await postOne(dana, short())
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(yt.calls).toEqual([`session ${JSON.stringify({ ...saved, description: 'Hello' })} ${PART * 2 + 5}`, `until ${PART}`, `until ${PART * 2}`, `until ${PART * 2 + 5}`])
    expect(job()).toEqual({ status: 'published', remote_id: 'short-1', platform_post_id: 'short-1', permalink: 'https://www.youtube.com/shorts/short-1', error_code: null, platform_error: null })
  })

  it('sets the cover as its thumbnail, and stays published when YouTube refuses one', async () => {
    const withCover = short({ settings: { ...settings, cover: { kind: 'image', mediaId: 'm2' } } })
    await postOne(dana, withCover)
    expect(await runWorkflow()).toEqual({ status: 'published' })
    expect(yt.calls.at(-1)).toBe('thumbnail short-1 3 bytes')

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    yt.errors.thumbnail = new PlatformError('bad_response', { code: 'forbidden' })
    const second = '00000000-0000-4000-8000-000000000002'
    await postOne(dana, { ...withCover, jobId: second })
    expect(await runWorkflow(second)).toEqual({ status: 'published' })
  })

  it.each([
    ['Google refuses the video', { session: new PlatformError('rate_limited', { code: 'quotaExceeded' }) }, 'failed', 'rate_limited'],
    ['a part before the last gets no answer', { part: new PlatformError('transient') }, 'failed', 'platform_unavailable'],
    ['Google refuses the last part', { last: new PlatformError('bad_response', { code: 'invalidTitle' }) }, 'failed', 'platform_rejected'],
    ['the last part gets no answer', { last: new PlatformError('transient') }, 'unconfirmed', 'platform_unavailable'],
    ['Google no longer knows the upload at the last part', { last: new PlatformError('bad_response', { httpStatus: 404 }) }, 'unconfirmed', 'platform_rejected'],
  ])('when %s, ends %s', async (_, errors, status, code) => {
    yt.errors = errors
    await postOne(dana, short())
    expect(await runWorkflow()).toEqual({ status })
    expect(job()).toMatchObject({ status, error_code: code })
  })

  it('stays unconfirmed when a retry of the last part is refused, so Try again cannot post a second Short', async () => {
    yt.lost = 1
    yt.errors.last = new PlatformError('rate_limited', { code: 'rateLimitExceeded' })
    await postOne(dana, short())
    expect(await runWorkflow(jobId, undefined, 2)).toEqual({ status: 'unconfirmed' })
    expect(await retryPostAccount(dana, { postId: jobId, accountId: 'yt1', jobId: '00000000-0000-4000-8000-000000000003' })).toEqual({ ok: false, error: 'not_failed' })
  })

  it('publishes when a retry finds the last part had arrived', async () => {
    yt.lost = 1
    await postOne(dana, short())
    expect(await runWorkflow(jobId, undefined, 2)).toEqual({ status: 'published' })
  })

  it("fails with YouTube's reason when it rejects the video", async () => {
    yt.statuses.push({ uploadStatus: 'rejected', rejectionReason: 'duplicate' })
    await postOne(dana, short())
    expect(await runWorkflow()).toEqual({ status: 'failed' })
    expect(job()).toMatchObject({ error_code: 'platform_rejected', platform_error: 'duplicate' })
  })

  it.each([
    ['a landscape video', { mediaIds: ['wide-video'] }, 'not_vertical'],
    ['a photo', { mediaIds: ['s1'] }, 'unsupported_media'],
    ['angle brackets in the caption', { caption: 'I <3 this' }, 'angle_brackets'],
    ['no title', { settings: { ...settings, title: ' ' } }, 'invalid_settings'],
    ['angle brackets in the title', { settings: { ...settings, title: 'a > b' } }, 'invalid_settings'],
    ["no answer to made for kids", { settings: { title: 'x', privacyStatus: 'public' } }, 'invalid_settings'],
    ["another brand's image as the cover", { settings: { ...settings, cover: { kind: 'image', mediaId: 'm7' } } }, 'invalid_settings'],
  ])('refuses %s, and saves nothing', async (_, over, error) => {
    expect(await postOne(dana, short(over))).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it("lets only the creator post, retry or move a Short, never an agent", async () => {
    const blocked = async (actor: Actor) => {
      const listed = await listPublishTargets(actor, { brandId: 'b1' })
      return listed.ok && listed.targets.map((t) => [t.accountId, t.blocked])
    }
    expect([await blocked(dana), await blocked(agent)]).toEqual([[['a1', null], ['yt1', null]], [['a1', null], ['yt1', 'creator_must_post']]])
    expect(await postOne(agent, short())).toEqual({ ok: false, error: 'creator_must_post' })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])

    const [soon, later] = [new Date(Date.now() + 3_600_000), new Date(Date.now() + 7_200_000)]
    await createPost(dana, { postId: jobId, brandId: 'b1', mediaIds: ['tall'], caption: '', scheduledAt: soon, targets: [{ accountId: 'yt1', jobId, settings }] })
    expect(await reschedulePost(agent, { postId: jobId, scheduledAt: later })).toEqual({ ok: false, error: 'creator_must_post' })
    expect(await postScheduledNow(agent, { postId: jobId })).toEqual({ ok: false, error: 'creator_must_post' })
    expect(await reschedulePost(dana, { postId: jobId, scheduledAt: later })).toMatchObject({ ok: true })
    harness.current.sqlite.exec(`UPDATE publish_job SET status = 'failed'`)
    expect(await retryPostAccount(agent, { postId: jobId, accountId: 'yt1', jobId: '00000000-0000-4000-8000-000000000003' })).toEqual({ ok: false, error: 'creator_must_post' })
  })
})
