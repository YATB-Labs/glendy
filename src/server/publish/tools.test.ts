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
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
// Browser Run is faked at the browser module's boundary. `bytes` is each slide's JPEG size; `fail` makes the render throw.
const fake = vi.hoisted(() => ({ fail: false, bytes: 10 }))
vi.mock('#/server/carousel/browser', () => ({
  screenshotPages: async (urls: string[]) => {
    if (fake.fail) throw new Error('the page never set data-ready')
    return urls.map(() => new Uint8Array(fake.bytes))
  },
}))

const { writeDraft } = await import('#/server/carousel/carousels')
const { ExportWorkflow } = await import('#/server/carousel/export-workflow')
const { executeMcpTool, listMcpTools, CAROUSEL_TOOL_META } = await import('#/server/mcp/tools')
const { CHAT_TOOLS } = await import('#/server/carousel/ask-agent')
const { runTool } = await import('#/server/carousel/tools')

/** Instances started, by Workflow: what EXPORT and PUBLISH were asked to create. */
const started = { EXPORT: [] as string[], PUBLISH: [] as string[] }
const bucket = new Map<string, Uint8Array>()
const bytes = (body: Uint8Array | ArrayBuffer | string) => (typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body))
const workflow = (name: keyof typeof started) => ({
  create: async ({ id }: { id: string }) => {
    if (started[name].includes(id)) throw new Error('instance.already_exists')
    started[name].push(id)
  },
})
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  TIKTOK_DIRECT_POST_AUDITED: 'false',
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
const eve = { userId: 'u2' }
type Scheduled = { postId: string; posts: { jobId: string }[] }
const mcp = (userId: string) => ({ userId, via: 'mcp' as const, runId: 'run', grantId: 'grant' })
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
const batch = '11111111-1111-4111-8111-111111111111'
const exportIdOf = () => String((rows(`SELECT id FROM carousel_export ORDER BY rowid DESC LIMIT 1`)[0] as { id: string }).id)
const jobStatuses = () => rows(`SELECT social_account_id AS account, status FROM publish_job ORDER BY social_account_id`)
const schedule = (over: Record<string, unknown> = {}, who = dana) =>
  runTool(who, 'schedule_post', { carouselId: 'c1', batchId: batch, scheduledAt: days(40), caption: 'Three tips', slides: [3, 1], targets: [{ accountId: 'ig1' }, { accountId: 'fb1' }], ...over })

beforeEach(async () => {
  bucket.clear()
  started.PUBLISH.length = 0
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
      ('ig1', 'instagram', '17841400000000001', 'dana.studio'), ('fb1', 'facebook', '61550000000001', NULL), ('tt1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c-ig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u1', 0),
      ('c-fb', 'b1', 'fb1', 'facebook', 'active', 'pages_show_list pages_manage_posts', 'u1', 0),
      ('c-tt', 'b1', 'tt1', 'tiktok', 'needs_reauth', 'user.info.basic video.publish', 'u1', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'tt1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating');
  `)
  await writeDraft('c1', 1, {
    doc: { v: 1, title: 'Three tips', aspect: '4:5', slides: [1, 2, 3].map((n) => ({ id: `sl_slide000${n}`, layers: [] })) },
    model: 'claude-sonnet-5-5',
  })
})

describe('scheduling tools', () => {
  it('reach the board chat and every MCP client, with the hints that mark what each does', () => {
    const names = ['list_post_targets', 'schedule_post', 'list_posts', 'reschedule_post', 'cancel_scheduled_post'] as const
    expect(listMcpTools().map((t) => t.name)).toEqual(expect.arrayContaining([...names]))
    expect(CHAT_TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining([...names]))
    expect(names.map((n) => CAROUSEL_TOOL_META[n].cost)).toEqual(names.map(() => 'free'))
    expect(CAROUSEL_TOOL_META.schedule_post.annotations.openWorldHint).toBe(true)
    expect(CAROUSEL_TOOL_META.cancel_scheduled_post.annotations.destructiveHint).toBe(true)
    expect(CAROUSEL_TOOL_META.list_posts.annotations.readOnlyHint).toBe(true)
    const chatSchedule = CHAT_TOOLS.find((t) => t.name === 'schedule_post')
    expect(JSON.stringify(chatSchedule?.inputSchema)).not.toMatch(/carouselId|mediaIds/)
    expect(listMcpTools().find((t) => t.name === 'schedule_post')?.inputSchema.required).toEqual(['caption', 'targets'])
  })

  it("lists the brand's accounts with what each needs, and nothing for another user's carousel", async () => {
    const result = (await executeMcpTool(mcp('u1'), 'list_post_targets', { carouselId: 'c1' })) as unknown as { result: { targets: { accountId: string; blocked: string | null; format?: string; captionMax?: number; settings: unknown }[] } }
    expect(result.result.targets.map((t) => [t.accountId, t.blocked, t.format, t.captionMax])).toEqual([
      ['ig1', null, 'carousel', 2200],
      ['fb1', null, 'multi_photo', 2200],
      ['tt1', 'pending_review', 'photo_post', 4000],
    ])
    expect(result.result.targets.every((t) => typeof t.settings === 'object')).toBe(true)
    expect(await runTool(eve, 'list_post_targets', { carouselId: 'c1' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
  })

  it('warns that an Instagram carousel posts without music, before and after posting, and only then', async () => {
    const codes = (list: { accountId: string; notices?: { code: string }[] }[]) => Object.fromEntries(list.map((a) => [a.accountId, a.notices?.map((n) => n.code)]))
    const listed = (await runTool(dana, 'list_post_targets', { carouselId: 'c1' })) as { targets: { accountId: string; notices: { code: string }[] }[] }
    expect(codes(listed.targets)).toMatchObject({ ig1: ['instagram_carousel_no_music'], fb1: [] })
    const posted = (await schedule()) as { posts: { accountId: string; notices: { code: string }[] }[] }
    expect(codes(posted.posts)).toEqual({ ig1: ['instagram_carousel_no_music'], fb1: [] })
    const onePhoto = (await schedule({ slides: [1], batchId: crypto.randomUUID() })) as typeof posted
    expect(codes(onePhoto.posts)).toEqual({ ig1: [], fb1: [] })
  })

  it('schedules far ahead, once per batchId, lists it, moves it, and cancels it', async () => {
    const first = (await executeMcpTool(mcp('u1'), 'schedule_post', { carouselId: 'c1', batchId: batch, scheduledAt: days(40), caption: 'Three tips', slides: [3, 1], targets: [{ accountId: 'ig1' }, { accountId: 'fb1' }] })) as unknown as { result: Scheduled }
    expect(first.result).toMatchObject({ ok: true, revision: 1, posts: [{ accountId: 'ig1', ok: true, status: 'preparing' }, { accountId: 'fb1', ok: true, status: 'preparing' }] })
    expect(started.PUBLISH).toEqual([])
    await runExport(exportIdOf())
    expect(jobStatuses()).toEqual([{ account: 'fb1', status: 'scheduled' }, { account: 'ig1', status: 'scheduled' }])
    expect(rows(`SELECT slide_ordinals FROM publish_job LIMIT 1`)).toEqual([{ slide_ordinals: '[2,0]' }])

    // A retry returns the same post and jobs, and posts nothing twice.
    const again = (await executeMcpTool(mcp('u1'), 'schedule_post', { carouselId: 'c1', batchId: batch, scheduledAt: days(40), caption: 'Three tips', slides: [3, 1], targets: [{ accountId: 'ig1' }, { accountId: 'fb1' }] })) as unknown as { result: Scheduled }
    expect(again.result.postId).toBe(first.result.postId)
    expect(again.result.posts.map((p) => p.jobId)).toEqual(first.result.posts.map((p) => p.jobId))
    expect(rows(`SELECT count(*) AS n FROM publish_post`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 2 }])
    expect(started.PUBLISH).toEqual([])

    const listed = (await runTool(dana, 'list_posts', { carouselId: 'c1', statuses: ['scheduled'] })) as { ok: true; posts: { id: string; status: string; accounts: unknown[] }[] }
    expect(listed.posts.map((p) => [p.id, p.status, p.accounts.length])).toEqual([[first.result.postId, 'scheduled', 2]])
    expect(await runTool(dana, 'list_posts', { carouselId: 'c1', statuses: ['published'] })).toMatchObject({ ok: true, posts: [] })
    expect(await runTool(dana, 'list_posts', { carouselId: 'c1', from: days(60) })).toMatchObject({ ok: true, posts: [] })
    expect(await runTool(dana, 'list_posts', { carouselId: 'c1', limit: 1 })).toMatchObject({ ok: true, posts: [{ id: first.result.postId }], nextCursor: null })
    expect(await runTool(dana, 'list_posts', { carouselId: 'c1', cursor: 'nope' })).toEqual({ ok: false, error: 'bad_cursor' })

    const moved = days(50)
    expect(await runTool(dana, 'reschedule_post', { postId: first.result.postId, scheduledAt: moved })).toMatchObject({ ok: true, postId: first.result.postId, scheduledAt: new Date(moved), status: 'scheduled' })
    expect(await runTool(dana, 'reschedule_post', { postId: first.result.postId, scheduledAt: days(-1) })).toEqual({ ok: false, error: 'invalid_schedule' })

    expect(await runTool(eve, 'reschedule_post', { postId: first.result.postId, scheduledAt: days(41) })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(await runTool(eve, 'cancel_scheduled_post', { postId: first.result.postId })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(await runTool(dana, 'cancel_scheduled_post', { postId: first.result.postId })).toEqual({ ok: true })
    expect(await runTool(dana, 'list_posts', { carouselId: 'c1' })).toMatchObject({ ok: true, posts: [] })
    expect(await runTool(dana, 'cancel_scheduled_post', { postId: first.result.postId })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 0 }])
  })

  it('posts now when no time is given, once the export is ready', async () => {
    const now = (await schedule({ scheduledAt: undefined })) as { ok: true; scheduledAt: null; posts: { jobId: string; status: string }[] }
    expect(now).toMatchObject({ ok: true, scheduledAt: null, posts: [{ status: 'preparing' }, { status: 'preparing' }] })
    await runExport(exportIdOf())
    expect(rows(`SELECT scheduled_at FROM publish_post`)).toEqual([{ scheduled_at: null }])
    expect(started.PUBLISH.sort()).toEqual(now.posts.map((p) => p.jobId).sort())
  })

  it('refuses the same account twice, whose two captions would make one job', async () => {
    const call = await executeMcpTool(mcp('u1'), 'schedule_post', { carouselId: 'c1', caption: 'x', targets: [{ accountId: 'ig1', caption: 'a' }, { accountId: 'ig1', caption: 'b' }] })
    expect(call).toMatchObject({ result: { ok: false, error: 'invalid_input' } })
    expect(rows(`SELECT count(*) AS n FROM publish_post`)).toEqual([{ n: 0 }])
  })

  it('refuses a past time, an unknown slide, and a carousel that is not yours, and saves nothing', async () => {
    expect(await schedule({ scheduledAt: days(-1) })).toEqual({ ok: false, error: 'invalid_schedule' })
    expect(await schedule({ scheduledAt: days(400) })).toEqual({ ok: false, error: 'invalid_schedule' })
    expect(await schedule({ slides: [4] })).toEqual({ ok: false, error: 'bad_slides' })
    expect(await schedule({}, eve)).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(rows(`SELECT count(*) AS n FROM publish_post`)).toEqual([{ n: 0 }])
  })

  it("passes settings to the platform's own check and reports each account's error, never inventing defaults", async () => {
    expect(await schedule({ targets: [{ accountId: 'tt1' }] })).toMatchObject({ ok: false, error: 'no_target_accepted', posts: [{ accountId: 'tt1', ok: false, error: 'pending_review' }] })
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'true' })
    expect(await schedule({ targets: [{ accountId: 'tt1' }] })).toMatchObject({ posts: [{ accountId: 'tt1', ok: false, error: 'needs_reauth' }] })
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'false' })
    expect(await schedule({ targets: [{ accountId: 'ig1', settings: { cover: 'nope' } }, { accountId: 'fb1', caption: 'x'.repeat(2201) }] })).toMatchObject({
      ok: false,
      error: 'no_target_accepted',
      posts: [{ accountId: 'ig1', error: 'invalid_settings' }, { accountId: 'fb1', error: 'caption_too_long' }],
    })
    expect(rows(`SELECT count(*) AS n FROM publish_post`)).toEqual([{ n: 0 }])
  })

  describe('with an uploaded video', () => {
    const video = (over: Record<string, unknown> = {}, who = dana) =>
      runTool(who, 'schedule_post', { mediaIds: ['m1'], batchId: batch, scheduledAt: days(3), caption: 'Watch this', targets: [{ accountId: 'ig1' }, { accountId: 'fb1' }], ...over })
    beforeEach(() =>
      harness.current.sqlite.exec(`
        INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, duration_ms, width, height) VALUES
          ('m1', 'b1', 'u1', 'video', 'ready', 'a.mp4', 'video/mp4', 100, 17000, 1080, 1920),
          ('m2', 'b1', 'u1', 'video', 'uploading', 'b.mp4', 'video/mp4', 100, NULL, NULL, NULL);
      `),
    )

    it('says what each account makes of it', async () => {
      const result = (await runTool(dana, 'list_post_targets', { mediaIds: ['m1'] })) as { targets: { accountId: string; blocked: string | null; format: string }[] }
      expect(result.targets.map((t) => [t.accountId, t.blocked, t.format])).toMatchObject([['ig1', null, 'reel'], ['fb1', null, 'reel'], ['tt1', 'pending_review', 'video']])
    })

    it('schedules it once per batchId, and lists it by brand', async () => {
      const first = await video()
      expect(first).toMatchObject({ ok: true, posts: [{ accountId: 'ig1', status: 'scheduled' }, { accountId: 'fb1', status: 'scheduled' }] })
      expect(await video()).toMatchObject({ postId: (first as Scheduled).postId })
      expect(rows(`SELECT count(*) AS n FROM publish_job`)).toEqual([{ n: 2 }])
      expect(started.PUBLISH).toEqual([])
      expect(await runTool(dana, 'list_posts', { brandId: 'b1' })).toMatchObject({ ok: true, posts: [{ id: (first as Scheduled).postId }] })
      expect(await runTool(eve, 'list_posts', { brandId: 'b1' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
      // Neither carouselId nor brandId, as an agent sent { limit: 30 }: the first brand's posts.
      expect(await runTool(dana, 'list_posts', { limit: 30 })).toMatchObject({ ok: true, posts: [{ id: (first as Scheduled).postId }] })
      expect(await runTool(dana, 'list_posts', { carouselId: 'c1', brandId: 'b1' })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'brandId', received: '"b1"' }] })
    })

    it('posts it now when no time is given, with a trial reel and a frame for its cover', async () => {
      const settings = { cover: { kind: 'frame', ms: 2000 }, trial: { shareIfGood: true } }
      const now = (await video({ scheduledAt: undefined, targets: [{ accountId: 'ig1', settings }] })) as Scheduled
      expect(started.PUBLISH).toEqual(now.posts.map((p) => p.jobId))
      expect(JSON.parse(String((rows(`SELECT settings FROM publish_job`)[0] as { settings: string }).settings))).toEqual(settings)
    })

    it('refuses TikTok until its audit, a cover past the end, and files that are unfinished, foreign or mixed with a carousel', async () => {
      expect(await video({ targets: [{ accountId: 'tt1' }] })).toMatchObject({ ok: false, posts: [{ error: 'pending_review' }] })
      expect(await video({ targets: [{ accountId: 'ig1', settings: { cover: { kind: 'frame', ms: 17000 } } }] })).toMatchObject({ ok: false, posts: [{ error: 'invalid_settings' }] })
      expect(await video({ targets: [{ accountId: 'ig1', settings: { cover: { kind: 'image', mediaId: 'as_gone' } } }] })).toMatchObject({ ok: false, posts: [{ error: 'invalid_settings' }] })
      expect(await video({ mediaIds: ['m2'] })).toEqual({ ok: false, error: 'media_not_ready' })
      expect(await video({}, eve)).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
      expect(await video({ carouselId: 'c1' })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'mediaIds', message: 'Give carouselId or mediaIds, not both.' }] })
      expect(await video({ mediaIds: undefined })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'carouselId', received: 'missing', expected: 'carouselId or mediaIds' }] })
      expect(await video({ slides: [1] })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'slides', received: '[1]' }] })
      expect(rows(`SELECT count(*) AS n FROM publish_post`)).toEqual([{ n: 0 }])
    })
  })
})
