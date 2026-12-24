import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/publish/platforms', () => ({ publishToken: async () => 'token', viewToken: async () => 'token' }))
// The ffmpeg container and Whisper are faked at the media module's boundary.
const media = vi.hoisted(() => ({ transcribe: [] as number[], sheets: [] as number[], failTranscribe: false, durationMs: 48_000, hasAudio: true }))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is faked in media.ts')) }))
vi.mock('./media', async (original) => ({
  ...(await original<typeof import('./media')>()),
  probe: async () => ({ durationMs: media.durationMs, hasAudio: media.hasAudio }),
  transcribeChunk: async (_key: string, chunk: number) => {
    media.transcribe.push(chunk)
    if (media.failTranscribe) throw new Error('Whisper is down')
    return {
      text: 'Hi, I am Dana.',
      language: 'en',
      segments: [{ startMs: chunk * 60_000, endMs: chunk * 60_000 + 1200, text: 'Hi, I am Dana.', words: [{ startMs: chunk * 60_000, endMs: chunk * 60_000 + 300, word: 'Hi,' }] }],
    }
  },
  storyboardSheet: async (_key: string, sheet: number) => {
    media.sheets.push(sheet)
    return { jpeg: new Uint8Array(100), tileWidth: 180, tileHeight: 320 }
  },
}))

const { convertPost, convertPostToBoard, deleteConversion, getConversion, listConversions, listConvertiblePosts } = await import('./conversions')
const { ConversionWorkflow } = await import('./workflow')
const { PostWorkflow } = await import('#/server/posts/workflow')
const { processPost } = await import('#/server/posts/process')
const { parseInstagram, parseTiktok } = await import('./scrape')
const { frameCount, framesInSheet, sheetCount } = await import('./media')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const created: string[] = []
const processed: string[] = []
const terminated: string[] = []
const carouselRuns: string[] = []
const bucket = new Map<string, number>()
Object.assign(env, {
  APIFY_API_ORIGIN: 'https://apify.test',
  META_GRAPH_ORIGIN: 'https://graph.test',
  APIFY_API_TOKEN: 'token',
  CONVERT: {
    create: async ({ id }: { id: string }) => {
      if (created.includes(id)) throw new Error('instance.already_exists')
      created.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  // Runs the post's processing inline, so the conversion finds it finished on its first look.
  PROCESS: {
    create: async ({ id, params }: { id: string; params: { postId: string; attempt: number } }) => {
      if (processed.includes(id)) throw new Error('instance.already_exists')
      processed.push(id)
      await new PostWorkflow({} as never, {} as never).run({ payload: params } as never, inlineStep() as never)
    },
  },
  CAROUSEL: {
    create: async ({ id }: { id: string }) => {
      if (carouselRuns.includes(id)) throw new Error('instance.already_exists')
      carouselRuns.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  PHOTO_EDIT: { get: async (id: string) => ({ terminate: async () => void terminated.push(id) }) },
  MEDIA: {
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    put: async (key: string, body: ReadableStream | ArrayBuffer) => {
      const size = body instanceof ArrayBuffer ? body.byteLength : (await new Response(body).arrayBuffer()).byteLength
      bucket.set(key, size)
      return { size }
    },
    delete: async (keys: string[]) => keys.forEach((k) => bucket.delete(k)),
  },
})

/** A fake Apify and CDN. `dataset` is what the run returns; the first `expire` video downloads get a 403, and the
 *  first `fail` get a 500. */
function stubNetwork({ dataset = [tiktokVideo] as unknown[], runStatus = 'SUCCEEDED', expire = 0, fail = 0 } = {}) {
  const calls: string[] = []
  let videoHits = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)
    if (url.pathname.startsWith('/v2/acts/')) return Response.json({ data: { id: 'run-1', status: 'RUNNING', defaultDatasetId: 'ds-1' } })
    if (url.pathname === '/v2/actor-runs/run-1') return Response.json({ data: { id: 'run-1', status: runStatus, defaultDatasetId: 'ds-1', usageTotalUsd: 0.004 } })
    if (url.pathname === '/v2/datasets/ds-1/items') return Response.json(dataset)
    if (url.pathname === '/video.mp4') {
      videoHits++
      if (videoHits <= expire) return new Response('expired', { status: 403 })
      if (videoHits <= fail) return new Response('busy', { status: 500 })
      return new Response(new Uint8Array(2048), { headers: { 'content-type': 'video/mp4', 'content-length': '2048' } })
    }
    if (url.pathname.endsWith('.jpg')) return new Response(new Uint8Array(64), { headers: { 'content-type': 'image/jpeg', 'content-length': '64' } })
    return new Response('not found', { status: 404 })
  })
  return calls
}

const tiktokVideo = {
  isSlideshow: false,
  mediaUrls: ['https://cdn.test/video.mp4'],
  videoMeta: { coverUrl: 'https://cdn.test/cover.jpg', duration: 48, width: 1080, height: 1920 },
}

const sleeps: (string | number)[] = []

/** A Workflow step runner: each step once (twice for `rerun`), sleeps return at once, retries not simulated. */
function inlineStep(rerun?: string) {
  return {
    do: async (name: string, ...args: unknown[]) => {
      const fn = args.at(-1) as () => Promise<unknown>
      if (name === rerun) await fn()
      return fn()
    },
    sleep: async (_name: string, duration: string | number) => void sleeps.push(duration),
  }
}

/** Runs the conversion's Workflow inline, and with it the post's. */
async function runWorkflow(conversionId: string, attempt = 1, rerun?: string) {
  return new ConversionWorkflow({} as never, {} as never).run({ payload: { conversionId, attempt } } as never, inlineStep(rerun) as never)
}

const conversionRow = () => rows(`SELECT status, attempt, error_code FROM video_conversion`)[0]
const postRow = (id = 'p1') => rows(`SELECT process_status, process_attempt, process_error_code, media_type, scrape_run_id, scrape_cost_usd FROM post WHERE id = '${id}'`)[0]

beforeEach(() => {
  Object.assign(env, { GLENDY_AGENT_ENABLED: 'true', BILLING_ENABLED: 'false' })
  Object.assign(media, { transcribe: [], sheets: [], failTranscribe: false, durationMs: 48_000, hasAudio: true })
  sleeps.length = 0
  created.length = 0
  processed.length = 0
  terminated.length = 0
  carouselRuns.length = 0
  bucket.clear()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, duration_ms, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 'Week in the Bay', 48000, 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/photo/v2', 'carousel', '5 tools', NULL, 2000),
      ('p3', 'tiktok', 'a1', 'v3', 'https://www.tiktok.com/@dana.cooks/video/v3', 'video', 'Long one', 1900000, 1000);
  `)
})

afterEach(() => vi.unstubAllGlobals())

describe('listConvertiblePosts', () => {
  it('lists the brand posts newest first with why each one cannot convert', async () => {
    const result = await listConvertiblePosts(dana, {})
    expect(result).toMatchObject({
      ok: true,
      posts: [
        { id: 'p1', blocked: null, accountName: 'dana.cooks', conversionId: null },
        { id: 'p2', blocked: 'already_carousel' },
        { id: 'p3', blocked: 'too_long' },
      ],
      next: null,
    })
  })

  it('pages with a cursor', async () => {
    const first = await listConvertiblePosts(dana, { limit: 2 })
    if (!first.ok) throw new Error('expected ok')
    expect(first.posts.map((p) => p.id)).toEqual(['p1', 'p2'])
    const second = await listConvertiblePosts(dana, { limit: 2, before: first.next! })
    expect(second).toMatchObject({ ok: true, posts: [{ id: 'p3' }], next: null })
  })

  it('shows another user nothing', async () => {
    expect(await listConvertiblePosts(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await listConvertiblePosts(eve, {})).toMatchObject({ ok: true, posts: [] })
  })
})

describe('convertPost', () => {
  it('saves a queued conversion and its first carousel, and starts one Workflow instance for a doubled submit', async () => {
    const first = await convertPost(dana, { postId: 'p1' })
    const second = await convertPost(dana, { postId: 'p1' })
    expect(first).toMatchObject({ ok: true, created: true, conversion: { status: 'queued', attempt: 1, post: { id: 'p1' } } })
    expect(second).toMatchObject({ ok: true, created: false })
    expect(rows(`SELECT count(*) AS n FROM video_conversion`)).toEqual([{ n: 1 }])
    expect(created).toHaveLength(1)
    // The carousel waits for the video: its draft starts once the conversion is ready.
    expect(rows(`SELECT id, status, progress FROM carousel`)).toEqual([{ id: first.ok && first.carouselId, status: 'generating', progress: null }])
    expect(second.ok && second.carouselId).toBe(first.ok && first.carouselId)
    expect(carouselRuns).toEqual([])
  })

  it.each([
    ['a carousel', dana, 'p2', 'already_carousel'],
    ['a video over 10 minutes', dana, 'p3', 'too_long'],
    ['a post of an account the brand has not connected', eve, 'p1', 'not_found'],
  ])('refuses %s', async (_, actor, postId, error) => {
    expect(await convertPost(actor, { postId })).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM video_conversion`)).toEqual([{ n: 0 }])
  })

  it("keeps the creator's message for the first draft, and leaves a conversion already in progress alone", async () => {
    expect(await convertPost(dana, { postId: 'p1', message: 'In my style, Cozy.' })).toMatchObject({ ok: true, created: true })
    await convertPost(dana, { postId: 'p1', message: 'In my style, Loud.' })
    expect(rows(`SELECT message FROM video_conversion`)).toEqual([{ message: 'In my style, Cozy.' }])
  })

  it('retries a failed conversion with the message sent this time, or the one it had', async () => {
    stubNetwork({ dataset: [] })
    const first = await convertPost(dana, { postId: 'p1', message: 'In my style, Cozy.' })
    if (!first.ok) throw new Error('expected ok')
    await runWorkflow(first.conversion.id)
    await convertPost(dana, { postId: 'p1', message: 'In my style, Loud.' })
    expect(rows(`SELECT status, attempt, message FROM video_conversion`)).toEqual([{ status: 'queued', attempt: 2, message: 'In my style, Loud.' }])
    await runWorkflow(first.conversion.id, 2)
    await convertPost(dana, { postId: 'p1' })
    expect(rows(`SELECT attempt, message FROM video_conversion`)).toEqual([{ attempt: 3, message: 'In my style, Loud.' }])
  })

  it('retries a failed conversion under a new attempt and a new instance', async () => {
    stubNetwork({ dataset: [] })
    const first = await convertPost(dana, { postId: 'p1' })
    if (!first.ok) throw new Error('expected ok')
    await runWorkflow(first.conversion.id)
    expect(conversionRow()).toMatchObject({ status: 'failed', error_code: 'post_unavailable' })
    expect(await convertPost(dana, { postId: 'p1' })).toMatchObject({ ok: true, created: false, carouselId: first.carouselId, conversion: { status: 'queued', attempt: 2, errorCode: null } })
    expect(created).toEqual([`${first.conversion.id}-1`, `${first.conversion.id}-2`])
    // The retry reuses the first carousel, and writes it once the video is ready.
    stubNetwork()
    expect(await runWorkflow(first.conversion.id, 2)).toEqual({ status: 'ready' })
    expect(rows(`SELECT id, status FROM carousel`)).toEqual([{ id: first.carouselId, status: 'generating' }])
    expect(carouselRuns).toEqual([`${first.carouselId}-1`])
  })
})

describe('convertPostToBoard', () => {
  const board = '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f'

  it('saves one blank draft board named for the post and no Glendy draft, however often it is called', async () => {
    const [first] = await Promise.all([convertPostToBoard(dana, { postId: 'p1' }), convertPostToBoard(dana, { postId: 'p1' })])
    if (!first.ok) throw new Error('expected ok')
    expect(await convertPostToBoard(dana, { postId: 'p1' })).toMatchObject({ ok: true, carouselId: first.carouselId, conversion: { id: first.conversion.id, status: 'queued' } })
    expect(rows(`SELECT id, status, title, revision FROM carousel`)).toEqual([{ id: first.carouselId, status: 'draft', title: 'Week in the Bay', revision: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_conversation`)).toEqual([{ n: 1 }])
    expect(created).toEqual([`${first.conversion.id}-1`])
  })

  it('names the board after requestId: the same one finds it again, a new one adds a board to the same conversion', async () => {
    const first = await convertPostToBoard(dana, { postId: 'p1', requestId: board })
    expect(first).toMatchObject({ ok: true, carouselId: board })
    expect(await convertPostToBoard(dana, { postId: 'p1', requestId: board })).toEqual(first)
    const other = '7a1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f'
    expect(await convertPostToBoard(dana, { postId: 'p1', requestId: other, plannedDay: '2027-01-19' })).toMatchObject({ ok: true, carouselId: other })
    expect(rows(`SELECT planned_day AS day FROM carousel ORDER BY planned_day`)).toEqual([{ day: null }, { day: '2027-01-19' }])
    expect(rows(`SELECT count(*) AS n FROM video_conversion`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 2 }])
  })

  it('without requestId, returns the newest draft of a post converted before, and starts nothing again once it is ready', async () => {
    stubNetwork()
    const first = await convertPostToBoard(dana, { postId: 'p1' })
    if (!first.ok) throw new Error('expected ok')
    await runWorkflow(first.conversion.id)
    await convertPostToBoard(dana, { postId: 'p1', requestId: board })
    harness.current.sqlite.exec(`UPDATE carousel SET created_at = created_at + 1000 WHERE id = '${board}'`)
    expect(await convertPostToBoard(dana, { postId: 'p1' })).toMatchObject({ ok: true, carouselId: board, conversion: { status: 'ready' } })
    expect(created).toHaveLength(1)
  })

  it('retries a failed video on the same board', async () => {
    stubNetwork({ dataset: [] })
    const first = await convertPostToBoard(dana, { postId: 'p1', requestId: board })
    if (!first.ok) throw new Error('expected ok')
    await runWorkflow(first.conversion.id)
    expect(await convertPostToBoard(dana, { postId: 'p1', requestId: board })).toMatchObject({ ok: true, carouselId: board, conversion: { status: 'queued', attempt: 2 } })
    expect(created).toEqual([`${first.conversion.id}-1`, `${first.conversion.id}-2`])
  })

  it('with hosted AI off, the Workflow drafts nothing even when the board is gone', async () => {
    Object.assign(env, { GLENDY_AGENT_ENABLED: 'false' })
    stubNetwork()
    const first = await convertPostToBoard(dana, { postId: 'p1' })
    if (!first.ok) throw new Error('expected ok')
    harness.current.sqlite.exec(`DELETE FROM carousel`)
    expect(await runWorkflow(first.conversion.id)).toEqual({ status: 'ready' })
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 0 }])
    expect(carouselRuns).toEqual([])
  })

  it('lets the Workflow finish without a Glendy draft', async () => {
    stubNetwork()
    const first = await convertPostToBoard(dana, { postId: 'p1', requestId: board })
    if (!first.ok) throw new Error('expected ok')
    expect(await runWorkflow(first.conversion.id)).toEqual({ status: 'ready' })
    expect(rows(`SELECT id, status FROM carousel`)).toEqual([{ id: board, status: 'draft' }])
    expect(carouselRuns).toEqual([])
  })

  it("refuses a post it can't convert, and a board id that is another conversion's", async () => {
    await convertPostToBoard(dana, { postId: 'p1', requestId: board })
    expect(await convertPostToBoard(eve, { postId: 'p1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await convertPostToBoard(dana, { postId: 'p2', requestId: board })).toEqual({ ok: false, error: 'already_carousel' })
    harness.current.sqlite.exec(`UPDATE post SET media_type = 'video', duration_ms = 1000 WHERE id = 'p2'`)
    expect(await convertPostToBoard(dana, { postId: 'p2', requestId: board })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT post_id FROM video_conversion`)).toEqual([{ post_id: 'p1' }])
  })
})

describe('ConversionWorkflow', () => {
  async function converted() {
    const result = await convertPost(dana, { postId: 'p1' })
    if (!result.ok) throw new Error('expected ok')
    return result.conversion.id
  }

  it('scrapes through Apify, downloads the video and cover into R2, transcribes, draws sheets and ends ready', async () => {
    const calls = stubNetwork()
    const id = await converted()
    expect(await runWorkflow(id)).toEqual({ status: 'ready' })
    expect(media.transcribe).toEqual([0])
    expect(media.sheets).toEqual([0, 1, 2])
    expect(rows(`SELECT sheet, start_ms, frame_count, r2_key FROM storyboard_sheet ORDER BY sheet`)).toEqual([
      { sheet: 0, start_ms: 0, frame_count: 16, r2_key: expect.stringMatching(/^posts\/p1\/derived\/.+\/storyboard\/0\.jpg$/) },
      { sheet: 1, start_ms: 16000, frame_count: 16, r2_key: expect.any(String) },
      { sheet: 2, start_ms: 32000, frame_count: 16, r2_key: expect.any(String) },
    ])
    expect(rows(`SELECT language, has_speech, text, srt FROM video_transcript`)).toEqual([
      { language: 'en', has_speech: 1, text: 'Hi, I am Dana.', srt: '1\n00:00:00,000 --> 00:00:01,200\nHi, I am Dana.\n' },
    ])
    expect(conversionRow()).toEqual({ status: 'ready', attempt: 1, error_code: null })
    expect(postRow()).toEqual({ process_status: 'ready', process_attempt: 1, process_error_code: null, media_type: 'video', scrape_run_id: 'run-1', scrape_cost_usd: 0.004 })
    expect(rows(`SELECT role, ordinal, r2_key, size_bytes, duration_ms, source FROM post_asset ORDER BY role`)).toEqual([
      { role: 'cover', ordinal: 0, r2_key: 'posts/p1/source/0-cover.jpg', size_bytes: 64, duration_ms: null, source: 'apify' },
      { role: 'video', ordinal: 0, r2_key: 'posts/p1/source/0-video.mp4', size_bytes: 2048, duration_ms: 48000, source: 'apify' },
    ])
    expect(calls[0]).toBe('POST /v2/acts/OtzYfK1ndEGdwWFKQ/runs')
    const view = await getConversion(dana, { conversionId: id })
    expect(view).toMatchObject({
      ok: true,
      conversion: { status: 'ready' },
      assets: [{ role: 'cover' }, { role: 'video', sizeBytes: 2048 }],
      transcript: { hasSpeech: true, segments: [{ startMs: 0, words: [{ word: 'Hi,' }] }] },
      sheets: [{ sheet: 0, columns: 4, rows: 4, intervalMs: 1000 }, { sheet: 1 }, { sheet: 2 }],
    })
  })

  it('takes the length from ffprobe and transcribes it in 60 s chunks, whatever the scrape said', async () => {
    harness.current.sqlite.exec(`UPDATE post SET duration_ms = NULL`)
    media.durationMs = 130_400
    stubNetwork({ dataset: [{ ...tiktokVideo, videoMeta: { coverUrl: 'https://cdn.test/cover.jpg' } }] })
    expect(await runWorkflow(await converted())).toEqual({ status: 'ready' })
    expect(media.transcribe).toEqual([0, 1, 2])
    expect(rows(`SELECT duration_ms FROM post_asset WHERE role = 'video'`)).toEqual([{ duration_ms: 130_400 }])
    expect(rows(`SELECT count(*) AS n, max(frame_count) AS last FROM storyboard_sheet WHERE sheet = 8`)).toEqual([{ n: 1, last: 3 }])
  })

  it('saves an empty transcript for a video without sound, without calling Whisper', async () => {
    media.hasAudio = false
    stubNetwork()
    expect(await runWorkflow(await converted())).toEqual({ status: 'ready' })
    expect(media.transcribe).toEqual([])
    expect(rows(`SELECT has_speech, text, srt FROM video_transcript`)).toEqual([{ has_speech: 0, text: '', srt: '' }])
  })

  it('ends too_long when the file is longer than the cap, even if the scrape said less', async () => {
    media.durationMs = 31 * 60_000
    stubNetwork()
    expect(await runWorkflow(await converted())).toEqual({ status: 'failed', errorCode: 'too_long' })
    expect(media.transcribe).toEqual([])
  })

  it('ends transcribe_failed when Whisper keeps failing, and the retry skips the download', async () => {
    media.failTranscribe = true
    stubNetwork()
    const id = await converted()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'transcribe_failed' })
    media.failTranscribe = false
    const calls = stubNetwork()
    await convertPost(dana, { postId: 'p1' })
    expect(await runWorkflow(id, 2)).toEqual({ status: 'ready' })
    expect(calls).toEqual([])
  })

  it('reuses the video, transcript and sheets the post already has', async () => {
    stubNetwork()
    await runWorkflow(await converted())
    harness.current.sqlite.exec(`DELETE FROM video_conversion`)
    const calls = stubNetwork()
    Object.assign(media, { transcribe: [], sheets: [] })
    expect(await runWorkflow(await converted())).toEqual({ status: 'ready' })
    expect(calls).toEqual([])
    expect(media).toMatchObject({ transcribe: [], sheets: [] })
  })

  it('scrapes again when the video URL expired before the download', async () => {
    const calls = stubNetwork({ expire: 1 })
    expect(await runWorkflow(await converted())).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toHaveLength(2)
    expect(sleeps.filter((d) => typeof d === 'string')).toEqual(['30 seconds'])
    expect(postRow()).toMatchObject({ scrape_cost_usd: 0.008 })
  })

  it('scrapes again when the video download keeps failing, not only when its URL expired', async () => {
    const calls = stubNetwork({ fail: 1 })
    expect(await runWorkflow(await converted())).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toHaveLength(2)
  })

  it('gives up after 3 fresh scrapes, waiting 30, 60 and 120 s before them', async () => {
    const calls = stubNetwork({ expire: 99 })
    expect(await runWorkflow(await converted())).toEqual({ status: 'failed', errorCode: 'download_failed' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toHaveLength(4)
    expect(sleeps.filter((d) => typeof d === 'string')).toEqual(['30 seconds', '60 seconds', '120 seconds'])
    expect(rows(`SELECT count(*) AS n FROM post_asset WHERE role = 'video'`)).toEqual([{ n: 0 }])
  })

  it.each([
    ['a private post', { dataset: [{ error: 'Post not found or private' }] }, 'post_unavailable'],
    ['a run Apify aborted', { runStatus: 'ABORTED' }, 'scrape_failed'],
  ])('ends failed for %s', async (_, network, code) => {
    stubNetwork(network)
    expect(await runWorkflow(await converted())).toEqual({ status: 'failed', errorCode: code })
    expect(conversionRow()).toMatchObject({ status: 'failed', error_code: code })
    expect(postRow()).toMatchObject({ process_status: 'failed', process_error_code: code })
    expect(rows(`SELECT count(*) AS n FROM post_asset WHERE role = 'video'`)).toEqual([{ n: 0 }])
  })

  it('processes a slideshow fully, downloading its slides, before the conversion turns it down', async () => {
    stubNetwork({ dataset: [{ isSlideshow: true, slideshowImageLinks: [{ downloadLink: 'https://cdn.test/1.jpg' }, { downloadLink: 'https://cdn.test/2.jpg' }] }] })
    expect(await runWorkflow(await converted())).toEqual({ status: 'failed', errorCode: 'not_a_video' })
    expect(postRow()).toMatchObject({ process_status: 'ready', media_type: 'carousel' })
    expect(rows(`SELECT role, ordinal, r2_key FROM post_asset ORDER BY ordinal`)).toEqual([
      { role: 'image', ordinal: 0, r2_key: 'posts/p1/source/0-image.jpg' },
      { role: 'image', ordinal: 1, r2_key: 'posts/p1/source/1-image.jpg' },
    ])
    expect(media).toMatchObject({ transcribe: [], sheets: [] })
  })

  it('ends scrape_failed without calling Apify when the token is missing', async () => {
    const calls = stubNetwork()
    Object.assign(env, { APIFY_API_TOKEN: '' })
    try {
      expect(await runWorkflow(await converted())).toEqual({ status: 'failed', errorCode: 'scrape_failed' })
    } finally {
      Object.assign(env, { APIFY_API_TOKEN: 'token' })
    }
    expect(calls).toEqual([])
    expect(rows(`SELECT error_detail FROM video_conversion`)).toEqual([{ error_detail: 'APIFY_API_TOKEN is not set' }])
  })

  it('ends scrape_failed when Apify refuses the token', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":{"type":"token-not-valid"}}', { status: 401 }))
    expect(await runWorkflow(await converted())).toEqual({ status: 'failed', errorCode: 'scrape_failed' })
    expect(rows(`SELECT error_detail FROM video_conversion`)).toEqual([{ error_detail: 'Apify refused the token (401)' }])
  })

  it("starts writing one carousel as the conversion's creator once ready, even when that step reruns", async () => {
    stubNetwork()
    const id = await converted()
    expect(await runWorkflow(id, 1, 'carousel')).toEqual({ status: 'ready' })
    const carousels = rows(`SELECT id, conversion_id, created_by_user_id, status, attempt FROM carousel`) as { id: string }[]
    expect(carousels).toEqual([{ id: expect.any(String), conversion_id: id, created_by_user_id: 'u1', status: 'generating', attempt: 1 }])
    expect(carouselRuns).toEqual([`${carousels[0].id}-1`])
  })

  it('makes the first carousel when Convert saved none, as after a crash before that save', async () => {
    stubNetwork()
    const id = await converted()
    harness.current.sqlite.exec(`DELETE FROM carousel`)
    expect(await runWorkflow(id)).toEqual({ status: 'ready' })
    const carousels = rows(`SELECT id, status FROM carousel`) as { id: string }[]
    expect(carousels).toEqual([{ id: expect.any(String), status: 'generating' }])
    expect(carouselRuns).toEqual([`${carousels[0].id}-1`])
  })

  it("opens the first carousel's conversation with the conversion's message, or the default request", async () => {
    stubNetwork()
    const result = await convertPost(dana, { postId: 'p1', message: 'Turn this video into an Instagram carousel in my style, Cozy.' })
    if (!result.ok) throw new Error('expected ok')
    await runWorkflow(result.conversion.id)
    const request = () => rows(`SELECT m.content FROM carousel_message m JOIN carousel_conversation c ON c.id = m.conversation_id WHERE m.seq = 0`).map((r) => JSON.stringify(r))
    expect(request()).toEqual([expect.stringContaining('in my style, Cozy.')])
    harness.current.sqlite.exec(`DELETE FROM video_conversion`)
    await runWorkflow(await converted())
    expect(request()).toEqual([expect.stringContaining('Turn this video into an Instagram carousel.')])
  })

  it('skips a stale attempt', async () => {
    stubNetwork({ dataset: [] })
    const id = await converted()
    await runWorkflow(id)
    await convertPost(dana, { postId: 'p1' })
    expect(await runWorkflow(id, 1)).toEqual({ status: 'skipped' })
    expect(conversionRow()).toMatchObject({ status: 'queued', attempt: 2 })
  })
})

describe('Instagram downloads', () => {
  const reel = { type: 'Video', videoUrl: 'https://cdn.test/video.mp4', displayUrl: 'https://cdn.test/cover.jpg', videoDuration: 48 }

  /** The Instagram Graph API answering `media` with `status`; Apify and the CDN as in stubNetwork. */
  function stubInstagram(media: Record<string, unknown>, status = 200) {
    const calls = stubNetwork({ dataset: [reel] })
    const apifyAndCdn = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.origin !== 'https://graph.test') return apifyAndCdn(input, init)
      calls.push(`GET graph ${url.pathname} ${url.searchParams.get('fields')}`)
      return Response.json(media, { status })
    })
    return calls
  }

  async function convertReel() {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a2', 'instagram', '1784', 'dana.studio');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c3', 'b1', 'a2', 'instagram', 'active', 'instagram_basic instagram_manage_insights', 'u1', 0);
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, surface, caption, posted_at)
        VALUES ('p9', 'instagram', 'a2', 'ig-media-1', 'https://www.instagram.com/reel/abc/', 'video', 'reel', 'A reel', 4000);`)
    const result = await convertPost(dana, { postId: 'p9' })
    if (!result.ok) throw new Error('expected ok')
    return runWorkflow(result.conversion.id)
  }

  const videoSources = () => rows(`SELECT role, source FROM post_asset WHERE post_id = 'p9' ORDER BY role`)

  it("downloads from Instagram's own API when it gives the file, without Apify", async () => {
    const calls = stubInstagram({ media_type: 'VIDEO', media_url: 'https://cdn.test/video.mp4', thumbnail_url: 'https://cdn.test/cover.jpg' })
    expect(await convertReel()).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.includes('/v2/acts/'))).toEqual([])
    expect(calls).toContain('GET graph /v27.0/ig-media-1 media_type,media_url,thumbnail_url,children{media_type,media_url}')
    expect(videoSources()).toEqual([{ role: 'cover', source: 'graph' }, { role: 'video', source: 'graph' }])
    expect(postRow('p9')).toMatchObject({ scrape_cost_usd: null })
  })

  it.each([
    ['Meta leaves out the URL (copyrighted music)', { media_type: 'VIDEO', thumbnail_url: 'https://cdn.test/cover.jpg' }, 200],
    ['the token is refused', { error: { code: 190 } }, 401],
  ])('falls back to Apify when %s', async (_, media, status) => {
    const calls = stubInstagram(media, status)
    expect(await convertReel()).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toEqual(['POST /v2/acts/shu8hvrXbJbY3Eb9W/runs'])
    expect(videoSources()).toEqual([{ role: 'cover', source: 'apify' }, { role: 'video', source: 'apify' }])
  })

  it('reads a carousel from the API as not a video', async () => {
    stubInstagram({ media_type: 'CAROUSEL_ALBUM', children: { data: [{ media_type: 'IMAGE', media_url: 'https://cdn.test/1.jpg' }] } })
    expect(await convertReel()).toEqual({ status: 'failed', errorCode: 'not_a_video' })
  })
})

describe('post processing', () => {
  it('processes a pasted post with no account through Apify by its permalink', async () => {
    harness.current.sqlite.exec(`INSERT INTO post (id, platform, platform_post_id, permalink) VALUES ('p7', 'tiktok', 'v7', 'https://www.tiktok.com/@chef/photo/v7')`)
    const calls = stubNetwork({
      dataset: [{ isSlideshow: true, slideshowImageLinks: [{ downloadLink: 'https://cdn.test/1.jpg' }], authorMeta: { name: 'chef' }, text: 'Pasta, 3 ways' }],
    })
    expect(await processPost('p7')).toEqual({ status: 'queued', attempt: 1 })
    expect(postRow('p7')).toMatchObject({ process_status: 'ready', media_type: 'carousel', scrape_cost_usd: 0.004 })
    expect(rows(`SELECT author_handle, caption FROM post WHERE id = 'p7'`)).toEqual([{ author_handle: 'chef', caption: 'Pasta, 3 ways' }])
    expect(calls[0]).toBe('POST /v2/acts/OtzYfK1ndEGdwWFKQ/runs')
    expect(rows(`SELECT r2_key, source FROM post_asset WHERE post_id = 'p7'`)).toEqual([{ r2_key: 'posts/p7/source/0-image.jpg', source: 'apify' }])
  })

  it('starts once for a ready post or a doubled call, and gives a failed one a new attempt', async () => {
    stubNetwork({ dataset: [] })
    await processPost('p1')
    expect(postRow()).toMatchObject({ process_status: 'failed', process_attempt: 1, process_error_code: 'post_unavailable' })
    stubNetwork()
    await processPost('p1')
    await processPost('p1')
    expect(postRow()).toMatchObject({ process_status: 'ready', process_attempt: 2, process_error_code: null })
    expect(processed).toEqual(['p1-1', 'p1-2'])
  })

  it("shows a waiting conversion its post's stage", async () => {
    const result = await convertPost(dana, { postId: 'p1' })
    if (!result.ok) throw new Error('expected ok')
    for (const [stage, shown] of [['scraping', 'downloading'], ['transcribing', 'transcribing'], ['ready', 'storyboarding'], ['failed', 'queued']]) {
      harness.current.sqlite.exec(`UPDATE post SET process_status = '${stage}' WHERE id = 'p1'`)
      expect(await getConversion(dana, { conversionId: result.conversion.id })).toMatchObject({ conversion: { status: shown } })
    }
  })
})

describe('listConversions and deleteConversion', () => {
  it('lists the brand conversions and hides them from others', async () => {
    await convertPost(dana, { postId: 'p1' })
    expect(await listConversions(dana, {})).toMatchObject({ ok: true, conversions: [{ status: 'queued', post: { id: 'p1', caption: 'Week in the Bay' } }] })
    expect(await listConversions(eve, {})).toMatchObject({ ok: true, conversions: [] })
  })

  it('counts each conversion carousels and covers it with the first slide of the newest draft', async () => {
    const result = await convertPost(dana, { postId: 'p1' })
    if (!result.ok) throw new Error('expected ok')
    const id = result.conversion.id
    expect(await listConversions(dana, {})).toMatchObject({ conversions: [{ carouselCount: 1, cover: null }] })
    const slide = (photoId: string) => ({ id: `sl_${photoId.slice(3)}`, layers: [{ id: `ly_${photoId.slice(3)}`, type: 'photo', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, photoId, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }] })
    const doc = (aspect: string, photoId: string) => JSON.stringify({ v: 1, title: 'T', aspect, slides: [slide(photoId), slide(`${photoId}x`)] })
    harness.current.sqlite.exec(`
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision, doc, created_at, updated_at) VALUES
        ('k1', '${id}', 'b1', 'u1', 'draft', 'T', 1, '${doc('4:5', 'ph_older001')}', 1000, 1000),
        ('k2', '${id}', 'b1', 'u1', 'draft', 'T', 1, '${doc('1:1', 'ph_newer001')}', 2000, 2000),
        ('k3', '${id}', 'b1', 'u1', 'generating', '', 0, NULL, 3000, 3000);`)
    expect(await listConversions(dana, {})).toMatchObject({
      conversions: [{ carouselCount: 4, cover: { aspect: '1:1', slide: { id: 'sl_newer001', layers: [{ photoId: 'ph_newer001' }] } } }],
    })
  })

  it("deletes the conversion with its carousels and photos, keeps the post's files, and is idempotent", async () => {
    stubNetwork()
    const result = await convertPost(dana, { postId: 'p1' })
    if (!result.ok) throw new Error('expected ok')
    await runWorkflow(result.conversion.id)
    expect(bucket.size).toBe(5)
    // The first carousel is still being written, Remove captions works on a slide, and an earlier export left files.
    const [first] = rows(`SELECT id, attempt FROM carousel`) as { id: string; attempt: number }[]
    harness.current.sqlite.exec(`
      INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height)
        VALUES ('ph_frame0001', '${result.conversion.id}', 'b1', 'frame', 0, 'k', 1, 1);
      INSERT INTO photo_edit (id, carousel_id, slide_id, layer_id, source_photo_id, edit, status) VALUES ('e1', '${first.id}', 'sl_slide0001', 'ly_photo001', 'ph_frame0001', 'remove_captions', 'working');`)
    const exportFiles = ['01.jpg', 'doc.json', 'carousel.zip'].map((f) => `brands/b1/carousels/${first.id}/exports/x1/${f}`)
    for (const key of exportFiles) bucket.set(key, 1)

    expect(await deleteConversion(eve, { conversionId: result.conversion.id })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM video_conversion`)).toEqual([{ n: 1 }])

    expect(await deleteConversion(dana, { conversionId: result.conversion.id })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM video_conversion`)).toEqual([{ n: 0 }])
    // The post's video, cover and storyboard sheets stay with the post, for the next brand or style that uses it.
    expect(rows(`SELECT count(*) AS n FROM post_asset`)).toEqual([{ n: 2 }])
    expect([...bucket.keys()].every((k) => k.startsWith('posts/p1/'))).toBe(true)
    expect(bucket.size).toBe(5)
    expect(terminated.sort()).toEqual([`${result.conversion.id}-1`, `${first.id}-${first.attempt}`, 'e1-1'].sort())
    expect(await deleteConversion(dana, { conversionId: result.conversion.id })).toEqual({ ok: true })
  })
})

describe('dataset parsers', () => {
  it('reads a TikTok slideshow as a carousel of images', () => {
    expect(
      parseTiktok({ isSlideshow: true, slideshowImageLinks: [{ downloadLink: 'https://a/1.jpg' }, { tiktokLink: 'https://a/2.jpg' }] }),
    ).toMatchObject({ kind: 'carousel', items: [{ role: 'image', ordinal: 0, url: 'https://a/1.jpg' }, { role: 'image', ordinal: 1, url: 'https://a/2.jpg' }] })
  })

  it('reads an Instagram Reel with its separate music track and cover', () => {
    expect(
      parseInstagram({ type: 'Video', videoUrl: 'https://a/v.mp4', audioUrl: 'https://a/a.m4a', displayUrl: 'https://a/c.jpg', videoDuration: 31.4 }),
    ).toMatchObject({
      kind: 'video',
      durationMs: 31400,
      items: [{ role: 'video', url: 'https://a/v.mp4' }, { role: 'audio', url: 'https://a/a.m4a' }, { role: 'cover', url: 'https://a/c.jpg' }],
    })
  })

  it('reads an Instagram carousel child by child', () => {
    expect(
      parseInstagram({
        type: 'Sidecar',
        displayUrl: 'https://a/c.jpg',
        childPosts: [{ type: 'Image', displayUrl: 'https://a/1.jpg' }, { type: 'Video', videoUrl: 'https://a/2.mp4', displayUrl: 'https://a/2.jpg' }],
      }),
    ).toMatchObject({ kind: 'carousel', items: [{ role: 'image', ordinal: 0 }, { role: 'video', ordinal: 1, url: 'https://a/2.mp4' }, { role: 'cover' }] })
  })
})

describe('storyboard frame math', () => {
  it.each([
    [16_760, 17, 2, [16, 1]],
    [16_000, 16, 1, [16]],
    [16_001, 17, 2, [16, 1]],
    [400, 1, 1, [1]],
  ])('a %i ms video has %i frames on %i sheets', (ms, frames, sheets, perSheet) => {
    expect(frameCount(ms)).toBe(frames)
    expect(sheetCount(ms)).toBe(sheets)
    expect(Array.from({ length: sheets }, (_, i) => framesInSheet(ms, i))).toEqual(perSheet)
  })
})
