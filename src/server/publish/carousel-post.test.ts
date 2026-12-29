import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarouselDoc } from '#/lib/carousel-doc'
import { migratedDrizzle, saveDraft } from '#/server/db/test-db'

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
// Browser Run is faked at the browser module's boundary. `bytes` is each slide's JPEG size; `fail` makes the render throw.
const fake = vi.hoisted(() => ({ fail: false, bytes: 10 }))
vi.mock('#/server/carousel/browser', () => ({
  screenshotPages: async (urls: string[]) => {
    if (fake.fail) throw new Error('the page never set data-ready')
    return urls.map(() => new Uint8Array(fake.bytes))
  },
}))

const { deleteCarousel } = await import('#/server/carousel/carousels')
const { exportCarousel } = await import('#/server/carousel/exports')
const { ExportWorkflow } = await import('#/server/carousel/export-workflow')
const { listPublishJobs } = await import('./jobs')
const { postCarousel, postCarouselInput, startPreparedJobs } = await import('./carousel-post')
const { getPost, retryPostAccount } = await import('./posts')

/** Instances started, by Workflow: what EXPORT and PUBLISH were asked to create. */
const started = { EXPORT: [] as string[], PUBLISH: [] as string[] }
/** Set to run the export inline the moment it is started, before postCarousel saves its jobs. */
let exportInline = false
const bucket = new Map<string, Uint8Array>()
const bytes = (body: Uint8Array | ArrayBuffer | string) => (typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body))
const workflow = (name: keyof typeof started) => ({
  create: async ({ id }: { id: string }) => {
    if (started[name].includes(id)) throw new Error('instance.already_exists')
    started[name].push(id)
    if (name === 'EXPORT' && exportInline) await runExport(id)
  },
})
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  EXPORT: workflow('EXPORT'),
  PUBLISH: workflow('PUBLISH'),
  CAROUSEL: { get: async () => ({ terminate: async () => {} }) },
  MEDIA: {
    put: async (key: string, body: Uint8Array | ArrayBuffer | string) => void bucket.set(key, bytes(body)),
    get: async (key: string) => {
      const body = bucket.get(key)
      return body ? { arrayBuffer: async () => body.slice().buffer, json: async () => JSON.parse(new TextDecoder().decode(body)) } : null
    },
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/** Runs the EXPORT Workflow inline: each step once, retries not simulated. */
function runExport(exportId: string) {
  const step = { do: async (_name: string, ...args: unknown[]) => (args.at(-1) as () => Promise<unknown>)() }
  return new ExportWorkflow({} as never, {} as never).run({ payload: { exportId } } as never, step as never)
}

const dana = { userId: 'u1' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const igJob = '00000000-0000-4000-8000-000000000001'
const fbJob = '00000000-0000-4000-8000-000000000002'
const postId = '00000000-0000-4000-8000-00000000000a'
const post = (over: Record<string, unknown> = {}) => ({
  postId,
  carouselId: 'c1',
  revision: 1,
  ordinals: [2, 0],
  caption: 'Three tips',
  targets: [
    { accountId: 'ig1', jobId: igJob, settings: {} },
    { accountId: 'fb1', jobId: fbJob, settings: {} },
  ],
  ...over,
})
const posted = async (over: Record<string, unknown> = {}) => {
  const result = await postCarousel(dana, post(over))
  if (!result.ok) throw new Error(result.error)
  return result
}
const exportIdOf = () => String((rows(`SELECT id FROM carousel_export ORDER BY rowid DESC LIMIT 1`)[0] as { id: string }).id)
const jobs = () => rows(`SELECT id, status, error_code, slide_ordinals FROM publish_job ORDER BY id`)
const filesOf = (jobId: string) => rows(`SELECT media_id FROM publish_job_media WHERE job_id = '${jobId}' ORDER BY ordinal`).map((r) => (r as { media_id: string }).media_id)

const doc = (aspect: CarouselDoc['aspect'] = '4:5'): CarouselDoc => ({
  v: 1,
  title: 'Three tips',
  aspect,
  slides: [
    { id: 'sl_slide0001', layers: [] },
    { id: 'sl_slide0002', layers: [] },
    { id: 'sl_slide0003', layers: [] },
  ],
})

beforeEach(async () => {
  captured.mockClear()
  Object.assign(fake, { fail: false, bytes: 10 })
  started.EXPORT.length = 0
  started.PUBLISH.length = 0
  exportInline = false
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
      ('ig1', 'instagram', '17841400000000001', 'dana.studio'), ('fb1', 'facebook', '61550000000001', NULL),
      ('ig2', 'instagram', '17841400000000002', 'dana.makes'), ('tt1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c-ig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u1', 0),
      ('c-fb', 'b1', 'fb1', 'facebook', 'active', 'pages_show_list pages_manage_posts', 'u1', 0),
      ('c-ig2', 'b1', 'ig2', 'instagram', 'needs_reauth', 'instagram_basic instagram_content_publish', 'u1', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'tt1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating');
  `)
  saveDraft(harness.current.sqlite, 'c1', doc())
})

describe('postCarousel', () => {
  it('saves one preparing job per account at once, visible in reads, and the export posts them when it is ready', async () => {
    const result = await posted()
    const exportId = exportIdOf()
    expect(result).toMatchObject({
      ok: true,
      first: true,
      posts: [
        { accountId: 'ig1', ok: true, job: { id: igJob, status: 'preparing', platform: 'instagram', mediaKind: 'image', mediaCount: 2, carouselExportId: exportId, carouselId: 'c1' } },
        { accountId: 'fb1', ok: true, job: { id: fbJob, status: 'preparing', platform: 'facebook', mediaKind: 'image', mediaCount: 2, carouselExportId: exportId, carouselId: 'c1' } },
      ],
    })
    expect(started).toEqual({ EXPORT: [exportId], PUBLISH: [] })
    expect(jobs()).toEqual([
      { id: igJob, status: 'preparing', error_code: null, slide_ordinals: '[2,0]' },
      { id: fbJob, status: 'preparing', error_code: null, slide_ordinals: '[2,0]' },
    ])
    const listed = await listPublishJobs(dana, { brandId: 'b1', carouselId: 'c1' })
    expect(listed.ok && listed.jobs.map((j) => `${j.id} ${j.status} ${j.mediaCount}`).sort()).toEqual([`${igJob} preparing 2`, `${fbJob} preparing 2`])

    expect(await runExport(exportId)).toEqual({ status: 'ready' })
    expect(jobs()).toMatchObject([{ id: igJob, status: 'queued' }, { id: fbJob, status: 'queued' }])
    expect([filesOf(igJob), filesOf(fbJob)]).toEqual([
      [`${exportId}-2`, `${exportId}-0`],
      [`${exportId}-2`, `${exportId}-0`],
    ])
    expect(started.PUBLISH.sort()).toEqual([igJob, fbJob])
  })

  it('saves the jobs as one carousel post, which reads back with its slides still drawing', async () => {
    await posted()
    expect(rows(`SELECT id, source, carousel_export_id, caption FROM publish_post`)).toEqual([{ id: postId, source: 'carousel', carousel_export_id: exportIdOf(), caption: 'Three tips' }])
    expect(rows(`SELECT DISTINCT post_id FROM publish_job`)).toEqual([{ post_id: postId }])
    expect(await getPost(dana, { postId })).toMatchObject({
      ok: true,
      post: { source: 'carousel', carouselId: 'c1', status: 'posting', mediaCount: 2, cover: { mediaId: null, exportId: exportIdOf() }, media: [] },
    })
    await runExport(exportIdOf())
    expect(await getPost(dana, { postId })).toMatchObject({ ok: true, post: { mediaCount: 2, cover: { mediaId: `${exportIdOf()}-2` }, media: [{ id: `${exportIdOf()}-2` }, { id: `${exportIdOf()}-0` }] } })
  })

  it("posts an account's own caption in place of the shared one, checked against its platform", async () => {
    const result = await posted({
      targets: [
        { accountId: 'ig1', jobId: igJob, caption: 'Just for Instagram', settings: {} },
        { accountId: 'fb1', jobId: fbJob, caption: 'x'.repeat(2201), settings: {} },
      ],
    })
    expect(result.posts).toMatchObject([{ ok: true, job: { caption: 'Just for Instagram' } }, { ok: false, error: 'caption_too_long' }])
    expect(rows(`SELECT caption FROM publish_post`)).toEqual([{ caption: 'Three tips' }])
    await runExport(exportIdOf())
    expect(rows(`SELECT caption, status FROM publish_job`)).toEqual([{ caption: 'Just for Instagram', status: 'queued' }])
  })

  it('adds an account to the same post when Post is sent again with a new account', async () => {
    await posted({ targets: [{ accountId: 'ig1', jobId: igJob, settings: {} }] })
    await posted({ targets: [{ accountId: 'fb1', jobId: fbJob, settings: {} }] })
    expect(rows(`SELECT count(*) AS n FROM publish_post`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT id, post_id FROM publish_job ORDER BY id`)).toEqual([
      { id: igJob, post_id: postId },
      { id: fbJob, post_id: postId },
    ])
    expect(await postCarousel({ userId: 'u2' }, post())).toEqual({ ok: false, error: 'not_found' })
  })

  it("reports each account's problem at once and saves the others", async () => {
    const result = await posted({
      targets: [
        { accountId: 'ig1', jobId: igJob, settings: {} },
        { accountId: 'ig2', jobId: fbJob, settings: {} },
        { accountId: 'tt1', jobId: '00000000-0000-4000-8000-000000000003', settings: {} },
      ],
    })
    expect(result.posts).toMatchObject([
      { accountId: 'ig1', ok: true, job: { status: 'preparing' } },
      { accountId: 'ig2', ok: false, error: 'needs_reauth' },
      { accountId: 'tt1', ok: false, error: 'not_found' },
    ])
    expect(jobs()).toMatchObject([{ id: igJob }])
  })

  it('checks the slides at the size the export will draw them', async () => {
    harness.current.sqlite.exec(`UPDATE carousel SET doc = '${JSON.stringify(doc('9:16'))}'`)
    const result = await posted()
    expect(result.posts).toMatchObject([
      { accountId: 'ig1', ok: false, error: 'bad_aspect_ratio' },
      { accountId: 'fb1', ok: true, job: { status: 'preparing' } },
    ])
  })

  it('takes a 16:9 carousel on Instagram and the Page', async () => {
    harness.current.sqlite.exec(`UPDATE carousel SET doc = '${JSON.stringify(doc('16:9'))}'`)
    expect((await posted()).posts).toMatchObject([
      { accountId: 'ig1', ok: true, job: { status: 'preparing' } },
      { accountId: 'fb1', ok: true, job: { status: 'preparing' } },
    ])
    await runExport(exportIdOf())
    expect(rows(`SELECT DISTINCT width, height FROM carousel_export_image`)).toEqual([{ width: 1920, height: 1080 }])
  })

  it('starts no export when no account can take the post', async () => {
    const result = await posted({ targets: [{ accountId: 'ig2', jobId: igJob, settings: {} }] })
    expect(result).toEqual({ ok: true, first: false, posts: [{ accountId: 'ig2', ok: false, error: 'needs_reauth' }] })
    expect(started).toEqual({ EXPORT: [], PUBLISH: [] })
  })

  it('returns the same jobs for a doubled Post, from one export, and posts each once', async () => {
    const [a, b] = await Promise.all([posted(), posted()])
    expect(b.posts).toEqual(a.posts)
    expect(await posted()).toMatchObject({ posts: a.posts })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 2 }])
    expect(started.EXPORT).toHaveLength(1)
    await runExport(exportIdOf())
    await posted()
    expect(started.PUBLISH.sort()).toEqual([igJob, fbJob])
    expect(rows(`SELECT count(*) AS n FROM publish_job_media`)).toEqual([{ n: 4 }])
  })

  it('refuses a carousel of another user, a slide the carousel does not have, and repeated accounts', async () => {
    expect(await postCarousel({ userId: 'u2' }, post())).toEqual({ ok: false, error: 'not_found' })
    expect(await postCarousel(dana, post({ ordinals: [0, 3] }))).toEqual({ ok: false, error: 'bad_slides' })
    expect(postCarouselInput.safeParse(post({ targets: [post().targets[0], { ...post().targets[1], accountId: 'ig1' }] })).success).toBe(false)
    expect(postCarouselInput.safeParse(post({ targets: [post().targets[0], { ...post().targets[1], jobId: igJob }] })).success).toBe(false)
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })
})

describe('the export and the Post, in every order', () => {
  it('the export ready before Post: Post starts the jobs itself', async () => {
    const download = await exportCarousel(dana, { carouselId: 'c1', revision: 1 })
    if (!download.ok) throw new Error(download.error)
    await runExport(download.export.id)
    const result = await posted()
    expect(result.posts).toMatchObject([{ job: { status: 'queued', mediaCount: 2 } }, { job: { status: 'queued', mediaCount: 2 } }])
    expect(started.PUBLISH.sort()).toEqual([igJob, fbJob])
  })

  it('the export finishing while Post saves its jobs: its last step finds none, and Post starts them', async () => {
    exportInline = true
    const result = await posted()
    expect(result.posts).toMatchObject([{ job: { status: 'queued' } }, { job: { status: 'queued' } }])
    expect(started.PUBLISH.sort()).toEqual([igJob, fbJob])
  })

  it('the export finishing after Post: its last step starts them, and a second start doubles nothing', async () => {
    await posted()
    expect(started.PUBLISH).toEqual([])
    await runExport(exportIdOf())
    await startPreparedJobs(exportIdOf())
    expect(await runExport(exportIdOf())).toEqual({ status: 'skipped' })
    expect(started.PUBLISH.sort()).toEqual([igJob, fbJob])
    expect([filesOf(igJob).length, filesOf(fbJob).length]).toEqual([2, 2])
  })

  it('the export finishing after who posted left the brand: it still posts', async () => {
    harness.current.sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'u2', 'owner')`)
    await posted()
    harness.current.sqlite.exec(`DELETE FROM brand_member WHERE brand_id = 'b1' AND user_id = 'u1'`)
    await runExport(exportIdOf())
    expect(jobs()).toMatchObject([{ id: igJob, status: 'queued' }, { id: fbJob, status: 'queued' }])
    expect(started.PUBLISH.sort()).toEqual([igJob, fbJob])
  })

  it('the export failing: every waiting job ends render_failed, and no Workflow starts', async () => {
    fake.fail = true
    await posted()
    expect(await runExport(exportIdOf())).toEqual({ status: 'failed', errorCode: 'render_failed' })
    expect(jobs()).toMatchObject([
      { id: igJob, status: 'failed', error_code: 'render_failed' },
      { id: fbJob, status: 'failed', error_code: 'render_failed' },
    ])
    expect(started.PUBLISH).toEqual([])
    expect(rows(`SELECT count(*) AS n FROM publish_job_media`)).toEqual([{ n: 0 }])
    expect(captured.mock.calls).toEqual(
      ['instagram', 'facebook'].map((platform) => ['u1', { event: 'post_publish_finished', properties: { platform, status: 'failed', scheduled: false, source: 'web' } }]),
    )
  })

  it('a Post after a failed export draws it again and posts', async () => {
    fake.fail = true
    const failed = await exportCarousel(dana, { carouselId: 'c1', revision: 1 })
    if (!failed.ok) throw new Error(failed.error)
    await runExport(failed.export.id)
    fake.fail = false
    await posted()
    expect(exportIdOf()).not.toBe(failed.export.id)
    await runExport(exportIdOf())
    expect(jobs()).toMatchObject([{ status: 'queued' }, { status: 'queued' }])
  })

  it('Try again after a failed export draws the slides again and posts that account', async () => {
    fake.fail = true
    await posted()
    const failed = exportIdOf()
    await runExport(failed)
    fake.fail = false
    const retryJob = '00000000-0000-4000-8000-000000000003'
    expect(await retryPostAccount(dana, { postId, accountId: 'ig1', jobId: retryJob })).toMatchObject({ ok: true, job: { id: retryJob, status: 'preparing' } })
    expect(exportIdOf()).not.toBe(failed)
    await runExport(exportIdOf())
    expect(filesOf(retryJob)).toEqual([`${exportIdOf()}-2`, `${exportIdOf()}-0`])
    expect(started.PUBLISH).toEqual([retryJob])
    expect(rows(`SELECT carousel_export_id FROM publish_post`)).toEqual([{ carousel_export_id: exportIdOf() }])
    const read = await getPost(dana, { postId })
    expect(read.ok && read.post.accounts.map((a) => [a.accountId, a.jobId, a.status])).toEqual([
      ['ig1', retryJob, 'queued'],
      ['fb1', fbJob, 'failed'],
    ])
  })

  it('a repeated Try again moves on a job still preparing on a ready export', async () => {
    fake.fail = true
    await posted()
    await runExport(exportIdOf())
    fake.fail = false
    const retryJob = '00000000-0000-4000-8000-000000000003'
    await retryPostAccount(dana, { postId, accountId: 'ig1', jobId: retryJob })
    await runExport(exportIdOf())
    // As if the export's last step had missed the job.
    harness.current.sqlite.exec(`UPDATE publish_job SET status = 'preparing' WHERE id = '${retryJob}'; DELETE FROM publish_job_media WHERE job_id = '${retryJob}'`)
    started.PUBLISH.length = 0
    expect(await retryPostAccount(dana, { postId, accountId: 'ig1', jobId: retryJob })).toMatchObject({ ok: true, job: { id: retryJob, status: 'queued', mediaCount: 2 } })
    expect(started.PUBLISH).toEqual([retryJob])
  })

  it('refuses a jobId that is already a job of another post or account', async () => {
    await posted()
    const other = '00000000-0000-4000-8000-00000000000b'
    expect(await posted({ postId: other })).toMatchObject({ posts: [{ accountId: 'ig1', ok: false, error: 'job_conflict' }, { accountId: 'fb1', ok: false, error: 'job_conflict' }] })
    expect(await posted({ targets: [{ accountId: 'fb1', jobId: igJob, settings: {} }] })).toMatchObject({ posts: [{ ok: false, error: 'job_conflict' }] })
  })

  it('a file only the real slides show is too large: that job fails before any Workflow, and the others post', async () => {
    fake.bytes = 8 * 1024 ** 2 + 1
    await posted()
    await runExport(exportIdOf())
    expect(jobs()).toMatchObject([
      { id: igJob, status: 'failed', error_code: 'file_too_large' },
      { id: fbJob, status: 'queued', error_code: null },
    ])
    expect(started.PUBLISH).toEqual([fbJob])
  })

  it("reports an agent's post as mcp", async () => {
    fake.fail = true
    expect(await postCarousel({ ...dana, via: 'mcp' }, post())).toMatchObject({ ok: true })
    await runExport(exportIdOf())
    expect(captured.mock.calls.map(([, e]) => e.properties.source)).toEqual(['mcp', 'mcp'])
  })

  it('deleting the carousel while it renders fails its waiting jobs', async () => {
    await posted()
    await deleteCarousel(dana, { carouselId: 'c1' })
    expect(jobs()).toMatchObject([
      { id: igJob, status: 'failed', error_code: 'render_failed' },
      { id: fbJob, status: 'failed', error_code: 'render_failed' },
    ])
  })

  it('a Download-only export starts no job', async () => {
    await posted({ revision: 1 })
    await runExport(exportIdOf())
    started.PUBLISH.length = 0
    harness.current.sqlite.exec(`UPDATE carousel SET revision = 2`)
    const download = await exportCarousel(dana, { carouselId: 'c1', revision: 2 })
    if (!download.ok) throw new Error(download.error)
    expect(await runExport(download.export.id)).toEqual({ status: 'ready' })
    expect(started.PUBLISH).toEqual([])
    expect(rows(`SELECT count(*) AS n FROM publish_job WHERE carousel_export_id = '${download.export.id}'`)).toEqual([{ n: 0 }])
  })
})
