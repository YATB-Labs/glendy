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

const { createPublishJob, listPublishJobs, listPublishTargets } = await import('./jobs')
const { PublishFailure } = await import('./platforms')
const { PUBLISHERS } = await import('./publishers')
const { PublishWorkflow } = await import('./workflow')

const created: string[] = []
let createFails = false
Object.assign(env, {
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

  it('ends unconfirmed when the platform never finishes processing', async () => {
    PUBLISHERS.tiktok!.run = async (ctx) => ctx.poll('status', async (): Promise<{ platformPostId: string; permalink: string } | null> => null)
    await createPublishJob(dana, request())
    expect(await runWorkflow()).toEqual({ status: 'unconfirmed' })
    expect(job()).toMatchObject({ status: 'unconfirmed', error_code: 'timed_out' })
  })

  it('does nothing for a job that already finished', async () => {
    await createPublishJob(dana, request())
    await runWorkflow()
    expect(await runWorkflow()).toEqual({ status: 'skipped' })
  })
})
