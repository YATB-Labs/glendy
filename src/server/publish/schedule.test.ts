import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/social/tokens', () => ({ getAccessToken: async () => 'token' }))
const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: captured }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
vi.mock('./from-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./from-export')>()
  return {
    ...actual,
    mediaFromExport: async () => ({
      ok: true as const,
      media: [
        { id: 's1', kind: 'image' as const, status: 'ready' as const, fileName: 's1.jpg', contentType: 'image/jpeg', sizeBytes: 10, durationMs: null, width: 1080, height: 1350 },
      ],
    }),
  }
})

const { writeDraft } = await import('#/server/carousel/carousels')
const { createPost, getPost, listPosts, retryPostAccount } = await import('./posts')
const { jobForRun, updateJob } = await import('./jobs')
const { postCarousel, startPreparedJobs } = await import('./carousel-post')
const { cancelScheduledPost, dispatchDuePosts, postScheduledNow, reschedulePost } = await import('./schedule')

const started: string[] = []
let failWorkflowStart = false
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PUBLISH: {
    create: async ({ id }: { id: string }) => {
      if (failWorkflowStart) throw new Error('transient_error')
      if (started.includes(id)) throw new Error('instance.already_exists')
      started.push(id)
    },
  },
  EXPORT: {
    create: async () => undefined,
  },
})

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const exec = (sql: string) => harness.current.sqlite.exec(sql)
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const future = (minutes = 60) => new Date(Date.now() + minutes * 60_000)

beforeEach(() => {
  captured.mockClear()
  started.length = 0
  failWorkflowStart = false
  harness.current = migratedDrizzle()
  exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
      ('ig1', 'instagram', '17841400000000001', 'dana.studio'),
      ('fb1', 'facebook', '61550000000001', NULL);
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c-ig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u1', 0),
      ('c-fb', 'b1', 'fb1', 'facebook', 'active', 'pages_show_list pages_manage_posts', 'u1', 0);
    INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, width, height, duration_ms) VALUES
      ('s1', 'b1', 'u1', 'image', 'ready', 's1.jpg', 'image/jpeg', 10, 1080, 1350, NULL);
  `)
})

describe('scheduled posts', () => {
  it('saves scheduled jobs without starting workflows and rejects past times', async () => {
    const past = new Date(Date.now() - 60_000)
    expect(
      await createPost(dana, {
        postId: uuid(1),
        brandId: 'b1',
        mediaIds: ['s1'],
        caption: 'Too late',
        scheduledAt: past,
        targets: [{ accountId: 'ig1', jobId: uuid(2), settings: {} }],
      }),
    ).toEqual({ ok: false, error: 'invalid_schedule' })

    const when = future(90)
    const created = await createPost(dana, {
      postId: uuid(10),
      brandId: 'b1',
      mediaIds: ['s1'],
      caption: 'Planned post',
      scheduledAt: when,
      targets: [
        { accountId: 'ig1', jobId: uuid(11), settings: {} },
        { accountId: 'fb1', jobId: uuid(12), settings: {} },
      ],
    })
    expect(created).toMatchObject({
      ok: true,
      postId: uuid(10),
      results: [
        { accountId: 'ig1', ok: true, job: { id: uuid(11), status: 'scheduled', scheduledAt: when } },
        { accountId: 'fb1', ok: true, job: { id: uuid(12), status: 'scheduled', scheduledAt: when } },
      ],
    })
    expect(started).toEqual([])
    // Defence in depth: jobForRun refuses to run a scheduled job.
    expect(await jobForRun(uuid(11))).toBeNull()
    // Repeated submit is idempotent and still starts nothing.
    expect(
      await createPost(dana, {
        postId: uuid(10),
        brandId: 'b1',
        mediaIds: ['s1'],
        caption: 'Planned post',
        scheduledAt: when,
        targets: [
          { accountId: 'ig1', jobId: uuid(11), settings: {} },
          { accountId: 'fb1', jobId: uuid(12), settings: {} },
        ],
      }),
    ).toEqual(created)
    expect(started).toEqual([])
  })

  it('lists scheduled posts in their future window and filters by scheduled status', async () => {
    const when = future(48 * 60)
    await createPost(dana, {
      postId: uuid(20),
      brandId: 'b1',
      mediaIds: ['s1'],
      caption: 'Next week',
      scheduledAt: when,
      targets: [{ accountId: 'ig1', jobId: uuid(21), settings: {} }],
    })

    const listed = await listPosts(dana, {
      brandId: 'b1',
      from: new Date(when.getTime() - 60_000),
      to: new Date(when.getTime() + 60_000),
      statuses: ['scheduled'],
    })
    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    expect(listed.posts).toHaveLength(1)
    expect(listed.posts[0]).toMatchObject({ id: uuid(20), status: 'scheduled', scheduledAt: when })
  })

  it('reschedules, posts now, and cancels with ownership and race guards', async () => {
    const when = future(60)
    const later = future(180)
    await createPost(dana, {
      postId: uuid(30),
      brandId: 'b1',
      mediaIds: ['s1'],
      caption: 'Editable',
      scheduledAt: when,
      targets: [{ accountId: 'ig1', jobId: uuid(31), settings: {} }],
    })

    expect(await reschedulePost(eve, { postId: uuid(30), scheduledAt: later })).toEqual({ ok: false, error: 'not_found' })
    expect(await reschedulePost(dana, { postId: uuid(30), scheduledAt: new Date(Date.now() - 1000) })).toEqual({ ok: false, error: 'invalid_schedule' })

    const moved = await reschedulePost(dana, { postId: uuid(30), scheduledAt: later })
    expect(moved.ok).toBe(true)
    if (moved.ok) expect(moved.post.scheduledAt).toEqual(later)

    // Cancel removes the post and cascades jobs.
    expect(await cancelScheduledPost(eve, { postId: uuid(30) })).toEqual({ ok: false, error: 'not_found' })
    expect(await cancelScheduledPost(dana, { postId: uuid(30) })).toEqual({ ok: true })
    expect(await getPost(dana, { postId: uuid(30) })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT id FROM publish_job WHERE post_id = '${uuid(30)}'`)).toEqual([])

    // Post now releases a scheduled post immediately and blocks further reschedules/cancels.
    await createPost(dana, {
      postId: uuid(32),
      brandId: 'b1',
      mediaIds: ['s1'],
      caption: 'Release early',
      scheduledAt: when,
      targets: [{ accountId: 'ig1', jobId: uuid(33), settings: {} }],
    })
    const released = await postScheduledNow(dana, { postId: uuid(32) })
    expect(released.ok).toBe(true)
    if (released.ok) expect(released.post.status).toBe('posting')
    expect(started).toEqual([uuid(33)])
    expect(await reschedulePost(dana, { postId: uuid(32), scheduledAt: later })).toEqual({ ok: false, error: 'already_started' })
    expect(await cancelScheduledPost(dana, { postId: uuid(32) })).toEqual({ ok: false, error: 'already_started' })
  })

  it('dispatches due posts exactly once and recovers interrupted workflow starts', async () => {
    const dueTime = future(30)
    const laterTime = future(120)
    await createPost(dana, {
      postId: uuid(40),
      brandId: 'b1',
      mediaIds: ['s1'],
      caption: 'Due soon',
      scheduledAt: dueTime,
      targets: [{ accountId: 'ig1', jobId: uuid(41), settings: {} }],
    })
    await createPost(dana, {
      postId: uuid(42),
      brandId: 'b1',
      mediaIds: ['s1'],
      caption: 'Still waiting',
      scheduledAt: laterTime,
      targets: [{ accountId: 'ig1', jobId: uuid(43), settings: {} }],
    })

    // Before dueTime: nothing is claimed.
    expect(await dispatchDuePosts(dueTime.getTime() - 1000)).toEqual({ claimed: 0, started: 0 })
    expect(started).toEqual([])

    // Simulate a crash during Workflow start after claiming.
    failWorkflowStart = true
    expect(await dispatchDuePosts(dueTime.getTime())).toEqual({ claimed: 1, started: 0 })
    expect(started).toEqual([])

    // Next sweep recovers the queued job and starts its Workflow once.
    failWorkflowStart = false
    expect(await dispatchDuePosts(dueTime.getTime() + 1000)).toEqual({ claimed: 0, started: 1 })
    expect(started).toEqual([uuid(41)])

    // Third sweep is a no-op (already_exists swallowed, never double-posted).
    await dispatchDuePosts(dueTime.getTime() + 2000)
    expect(started).toEqual([uuid(41)])
    // Later post is still scheduled.
    const later = await getPost(dana, { postId: uuid(42) })
    expect(later.ok && later.post.status).toBe('scheduled')
  })

  it('reports a scheduled post as scheduled when it ends, and a Try again after its time as not', async () => {
    const due = future(30)
    await createPost(dana, { postId: uuid(50), brandId: 'b1', mediaIds: ['s1'], caption: 'Later', scheduledAt: due, targets: [{ accountId: 'ig1', jobId: uuid(51), settings: {} }] })
    await dispatchDuePosts(due.getTime())
    expect(captured).not.toHaveBeenCalled()
    await updateJob(uuid(51), { status: 'failed', errorCode: 'platform_rejected', platformError: null })
    const ended = (status: string, scheduled: boolean, source: string) => ['u1', { event: 'post_publish_finished', properties: { platform: 'instagram', status, scheduled, source } }]
    expect(captured.mock.calls).toEqual([ended('failed', true, 'web')])

    exec(`UPDATE publish_post SET scheduled_at = ${Date.now() - 60_000}`)
    expect(await retryPostAccount({ ...dana, via: 'mcp' }, { postId: uuid(50), accountId: 'ig1', jobId: uuid(52) })).toMatchObject({ ok: true })
    await updateJob(uuid(52), { status: 'published', platformPostId: 'p1', permalink: null })
    expect(captured.mock.calls.slice(1)).toEqual([ended('published', false, 'mcp')])
  })

  it('keeps scheduled carousel jobs in scheduled status after export finishes until due', async () => {
    exec(`
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
        ('p1', 'instagram', 'ig1', 'v1', 'https://instagram.com/p/v1', 'video', 3000);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('car1', 'vc1', 'b1', 'u1', 'generating');
    `)
    await writeDraft('car1', 1, {
      doc: { v: 1, title: 'Carousel', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [] }] },
      model: 'claude-sonnet-5-5',
    })
    exec(`
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('exp1', 'car1', 1, '4:5', 'ready');
    `)
    const when = future(90)
    const posted = await postCarousel(dana, {
      postId: uuid(50),
      carouselId: 'car1',
      revision: 1,
      ordinals: [0],
      caption: 'Scheduled carousel',
      scheduledAt: when,
      targets: [{ accountId: 'ig1', jobId: uuid(51), settings: {} }],
    })
    expect(posted.ok).toBe(true)
    if (!posted.ok) return
    expect(posted.posts[0]).toMatchObject({ ok: true, job: { id: uuid(51), status: 'scheduled', scheduledAt: when } })
    expect(started).toEqual([])

    // Calling startPreparedJobs again does not start the scheduled job early.
    await startPreparedJobs('exp1')
    expect(started).toEqual([])

    // Dispatching at due time starts the job once.
    expect(await dispatchDuePosts(when.getTime())).toEqual({ claimed: 1, started: 1 })
    expect(started).toEqual([uuid(51)])
  })
})
