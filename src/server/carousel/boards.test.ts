import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fullBleedImage } from '#/lib/carousel-doc'
import type { CreateTaskInput } from '#/lib/carousel'
import { docRowsSql, migratedDrizzle } from '#/server/db/test-db'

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

const { createBoard, deleteBoard, getBoard, getSource, listBoards, listConvertiblePosts, sourceAssetKey, sourceStoryboardKey } = await import('./boards')
const { getCarouselEditor, getDraftLive } = await import('./editor')
const { addSources, addTasks, claimTasks, removeSource, startAnswer } = await import('./turns')
const { MAX_BOARD_SOURCES } = await import('#/lib/carousel')
/** Saves a create task per call, as Glendy's create_carousel calls do. */
const addCreateTasks = (turn: Parameters<typeof addTasks>[0], calls: ({ key: string } & CreateTaskInput)[]) =>
  addTasks(turn, calls.map(({ key, ...input }) => ({ key, kind: 'create' as const, input })))
const { PostWorkflow } = await import('#/server/posts/workflow')
const { processPost } = await import('#/server/posts/process')
const { parseInstagram, parseTiktok } = await import('./scrape')
const { frameCount, framesInSheet, sheetCount } = await import('./media')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

const outcomes: unknown[] = []
const processed: string[] = []
const terminated: string[] = []
const carouselRuns: string[] = []
const turnRuns: string[] = []
const bucket = new Map<string, number>()
Object.assign(env, {
  APIFY_API_ORIGIN: 'https://apify.test',
  META_GRAPH_ORIGIN: 'https://graph.test',
  APIFY_API_TOKEN: 'token',
  // Runs the post's processing inline, so processPost returns once it finished.
  PROCESS: {
    create: async ({ id, params }: { id: string; params: { postId: string; attempt: number } }) => {
      if (processed.includes(id)) throw new Error('instance.already_exists')
      processed.push(id)
      outcomes.push(await new PostWorkflow({} as never, {} as never).run({ payload: params } as never, inlineStep() as never))
    },
  },
  CAROUSEL: {
    create: async ({ id }: { id: string }) => {
      if (carouselRuns.includes(id)) throw new Error('instance.already_exists')
      carouselRuns.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  TURN: {
    create: async ({ id }: { id: string }) => {
      if (turnRuns.includes(id)) throw new Error('instance.already_exists')
      turnRuns.push(id)
    },
    get: async (id: string) => ({ terminate: async () => void terminated.push(id) }),
  },
  PHOTO_EDIT: { get: async (id: string) => ({ terminate: async () => void terminated.push(id) }) },
  EXPORT: { get: async (id: string) => ({ terminate: async () => void terminated.push(id) }) },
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

const sleeps: string[] = []

/** A Workflow step runner: each step once (twice for `rerun`), sleeps return at once, retries not simulated. */
function inlineStep(rerun?: string) {
  return {
    do: async (name: string, ...args: unknown[]) => {
      const fn = args.at(-1) as () => Promise<unknown>
      if (name === rerun) await fn()
      return fn()
    },
    sleep: async (_name: string, duration: string) => void sleeps.push(duration),
  }
}

/** Processes the post inline, as a board's first draft has it processed, and returns how its Workflow ended. */
async function prep(postId = 'p1') {
  outcomes.length = 0
  await processPost(postId)
  return outcomes.at(-1)
}

/** A board of Dana's with the post as its source, and the carousel its first turn starts, drafting, as Glendy would. */
async function made(postId = 'p1', message?: string) {
  const result = await createBoard(dana, { postIds: [postId], ...(message && { message }) })
  if (!result.ok) throw new Error(result.error)
  const { turnId } = result
  await startAnswer(turnId, 1)
  await addCreateTasks({ turnId, attempt: 1, boardId: result.board.id, brandId: 'b1', userId: 'u1' }, [{ key: 'toolu_1', brief: 'A carousel.', style: null, aspect: null }])
  const { start } = await claimTasks(turnId, 1)
  return { ...result, carouselId: start[0].carouselId }
}

/** The board's one source as clients see it. */
async function sourceOf(boardId: string) {
  const result = await getBoard(dana, { boardId })
  if (!result.ok) throw new Error(result.error)
  return result.board.sources[0]
}
const postRow = (id = 'p1') => rows(`SELECT process_status, process_attempt, process_error_code, media_type, scrape_run_id, scrape_cost_usd FROM post WHERE id = '${id}'`)[0]

beforeEach(() => {
  Object.assign(media, { transcribe: [], sheets: [], failTranscribe: false, durationMs: 48_000, hasAudio: true })
  sleeps.length = 0
  outcomes.length = 0
  processed.length = 0
  terminated.length = 0
  carouselRuns.length = 0
  turnRuns.length = 0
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
        { id: 'p1', blocked: null, accountName: 'dana.cooks', boardId: null },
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

describe('createBoard', () => {
  it("makes a board with the post as its source, the creator's message as its chat's first, and the turn on it", async () => {
    const result = await createBoard(dana, { postIds: ['p1'] })
    if (!result.ok) throw new Error(result.error)
    expect(result).toMatchObject({ ok: true, created: true, board: { brandId: 'b1', sources: [{ kind: 'post', status: 'queued', post: { id: 'p1' } }] } })
    // Glendy makes the carousels once it answers.
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 0 }])
    expect(rows(`SELECT id, status, attempt FROM glendy_turn`)).toEqual([{ id: result.turnId, status: 'queued', attempt: 1 }])
    expect(rows(`SELECT seq, role, turn_id FROM chat_message`)).toEqual([{ seq: 0, role: 'user', turn_id: result.turnId }])
    // The turn has the post processed first; making the board starts nothing else.
    expect(turnRuns).toEqual([`${result.turnId}-1`])
    expect(carouselRuns).toEqual([])
    expect(processed).toEqual([])
  })

  it('makes one board and starts one run for a retried create with the same board id', async () => {
    const boardId = crypto.randomUUID()
    const [a, b] = await Promise.all([createBoard(dana, { boardId, postIds: ['p1'] }), createBoard(dana, { boardId, postIds: ['p1'] })])
    expect([a, b].map((r) => r.ok && r.created).sort()).toEqual([false, true])
    expect(a.ok && a.turnId).toBe(b.ok && b.turnId)
    expect(rows(`SELECT count(*) AS n FROM board`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM glendy_turn`)).toEqual([{ n: 1 }])
    expect(turnRuns).toHaveLength(1)
  })

  it("returns not_found for a board id that names another user's board or another brand's, and starts nothing", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Dana two');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
        ('c2', 'b2', 'a1', 'tiktok', 'active', 'video.list', 'u2', 0), ('c3', 'b3', 'a1', 'tiktok', 'active', 'video.list', 'u1', 0);`)
    const boardId = crypto.randomUUID()
    const mine = await createBoard(dana, { boardId, brandId: 'b1', postIds: ['p1'] })
    expect(mine).toMatchObject({ ok: true, created: true })
    expect(await createBoard(eve, { boardId, postIds: ['p1'] })).toEqual({ ok: false, error: 'not_found' })
    expect(await createBoard(dana, { boardId, brandId: 'b3', postIds: ['p1'] })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM board`)).toEqual([{ n: 1 }])
    expect(turnRuns).toHaveLength(1)
  })

  it.each([
    ['a carousel', dana, 'p2', 'already_carousel'],
    ['a video over 10 minutes', dana, 'p3', 'too_long'],
    ['a post of an account the brand has not connected', eve, 'p1', 'not_found'],
  ])('refuses %s', async (_, actor, postId, error) => {
    expect(await createBoard(actor, { postIds: [postId] })).toEqual({ ok: false, error })
    expect(rows(`SELECT count(*) AS n FROM board`)).toEqual([{ n: 0 }])
  })

  describe('with several posts', () => {
    beforeEach(() => {
      harness.current.sqlite.exec(`
        INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, duration_ms, posted_at) VALUES
          ('p4', 'tiktok', 'a1', 'v4', 'https://www.tiktok.com/@dana.cooks/video/v4', 'video', 'Sourdough', 30000, 900),
          ('p5', 'tiktok', 'a1', 'v5', 'https://www.tiktok.com/@dana.cooks/video/v5', 'video', 'Focaccia', 20000, 800);
        INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a2', 'tiktok', 'union-2', 'eve.eats');
        INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, posted_at) VALUES
          ('p9', 'tiktok', 'a2', 'v9', 'https://www.tiktok.com/@eve.eats/video/v9', 'video', 10000, 700);`)
    })

    it('makes a board with every post as a source, in the order given, each once', async () => {
      const result = await createBoard(dana, { postIds: ['p5', 'p1', 'p4', 'p1'] })
      if (!result.ok) throw new Error(result.error)
      expect(result.board.sources.map((s) => s.post.id)).toEqual(['p5', 'p1', 'p4'])
      expect(rows(`SELECT count(*) AS n FROM board_source`)).toEqual([{ n: 3 }])
      // The default request speaks of the videos.
      expect(JSON.stringify(rows(`SELECT content FROM chat_message`))).toContain('Turn these videos into an Instagram carousel.')
      expect(turnRuns).toEqual([`${result.turnId}-1`])
    })

    it.each([
      ['a carousel among them', ['p1', 'p2', 'p4'], 'already_carousel'],
      ['a post of an account the brand has not connected', ['p1', 'p9'], 'not_found'],
    ])('refuses the whole create for %s', async (_, postIds, error) => {
      expect(await createBoard(dana, { postIds })).toEqual({ ok: false, error })
      expect(rows(`SELECT (SELECT count(*) FROM board) AS boards, (SELECT count(*) FROM board_source) AS sources`)).toEqual([{ boards: 0, sources: 0 }])
      expect(turnRuns).toEqual([])
    })

    it('makes one board for a retried create with the same board id', async () => {
      const boardId = crypto.randomUUID()
      const first = await createBoard(dana, { boardId, postIds: ['p1', 'p4', 'p5'] })
      const again = await createBoard(dana, { boardId, postIds: ['p1', 'p4', 'p5'] })
      expect([first, again].map((r) => r.ok && r.created)).toEqual([true, false])
      expect(again.ok && again.turnId).toBe(first.ok && first.turnId)
      expect(rows(`SELECT (SELECT count(*) FROM board) AS boards, (SELECT count(*) FROM board_source) AS sources`)).toEqual([{ boards: 1, sources: 3 }])
    })
  })

  it("starts from scratch: a board with no sources whose chat starts with the creator's words, which it needs", async () => {
    expect(await createBoard(dana, { postIds: [] })).toEqual({ ok: false, error: 'message_required' })
    const result = await createBoard(dana, { postIds: [], message: 'Five sourdough mistakes.\n\nMake an Instagram carousel.' })
    if (!result.ok) throw new Error(result.error)
    expect(result.board.sources).toEqual([])
    expect(JSON.stringify(rows(`SELECT content FROM chat_message`))).toContain('Five sourdough mistakes.')
    expect(turnRuns).toEqual([`${result.turnId}-1`])
    // The editor opens a carousel on it with no video to show.
    const { carouselId } = await made('p1')
    harness.current.sqlite.exec(`UPDATE carousel SET board_id = '${result.board.id}' WHERE id = '${carouselId}'`)
    expect(await getCarouselEditor(dana, { boardId: result.board.id, carouselId })).toMatchObject({ ok: true, post: null, prep: { status: 'ready' }, source: { sourceId: null, sheets: [] } })
  })

  it("starts the chat with the creator's message, or the default request", async () => {
    const request = (turnId: string) => JSON.stringify(rows(`SELECT m.content FROM chat_message m JOIN glendy_turn t ON t.trigger_message_id = m.id WHERE t.id = '${turnId}'`))
    expect(request((await made('p1', 'Turn this video into an Instagram carousel in my style, Cozy.')).turnId)).toContain('in my style, Cozy.')
    expect(request((await made()).turnId)).toContain('Turn this video into an Instagram carousel.')
  })

  it('makes a second board on a processed post without processing it again', async () => {
    stubNetwork()
    const first = await made()
    expect(await prep()).toEqual({ status: 'ready' })
    const before = { assets: rows(`SELECT id FROM post_asset ORDER BY id`), post: postRow() }
    const second = await made()
    expect(second.board.id).not.toBe(first.board.id)
    expect(await sourceOf(second.board.id)).toMatchObject({ status: 'ready', errorCode: null })
    // The second draft's run asks for processing, which finds the post ready and starts nothing.
    await processPost('p1')
    expect(processed).toEqual(['p1-1'])
    expect({ assets: rows(`SELECT id FROM post_asset ORDER BY id`), post: postRow() }).toEqual(before)
  })
})

describe('removeSource', () => {
  /** A board of Dana's on p1 and p4 whose first turn failed, as a failed source fails it. */
  async function failedBoard() {
    harness.current.sqlite.exec(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, posted_at) VALUES
      ('p4', 'tiktok', 'a1', 'v4', 'https://www.tiktok.com/@dana.cooks/video/v4', 'video', 30000, 900)`)
    const result = await createBoard(dana, { postIds: ['p1', 'p4'] })
    if (!result.ok) throw new Error(result.error)
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'failed', error_code = 'post_unavailable'`)
    return { boardId: result.board.id, turnId: result.turnId, sourceId: result.board.sources[1].id }
  }

  it('takes the source off the board and runs the failed turn again without it, once however often it is asked', async () => {
    const { boardId, turnId, sourceId } = await failedBoard()
    const first = await removeSource(dana, { boardId, sourceId, retry: { turnId } })
    expect(first).toMatchObject({ ok: true, turn: { id: turnId, status: 'queued', attempt: 2 } })
    const again = await removeSource(dana, { boardId, sourceId, retry: { turnId } })
    expect(again).toMatchObject({ ok: true, turn: { id: turnId, attempt: 2 } })
    expect((await getBoard(dana, { boardId })).ok && (await sourceOf(boardId)).post.id).toBe('p1')
    expect(rows(`SELECT post_id FROM board_source`)).toEqual([{ post_id: 'p1' }])
    // The post stays on the hub.
    expect(rows(`SELECT count(*) AS n FROM post WHERE id = 'p4'`)).toEqual([{ n: 1 }])
    expect(turnRuns).toEqual([`${turnId}-1`, `${turnId}-2`])
  })

  it('is busy while a turn is under way, and not_found for another user', async () => {
    const { boardId, sourceId } = await failedBoard()
    expect(await removeSource(eve, { boardId, sourceId })).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'running'`)
    expect(await removeSource(dana, { boardId, sourceId })).toEqual({ ok: false, error: 'busy' })
    expect(rows(`SELECT count(*) AS n FROM board_source`)).toEqual([{ n: 2 }])
  })

  it('is busy while a task runs after its turn ended', async () => {
    const { boardId, turnId, sourceId } = await failedBoard()
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'done', error_code = NULL;
      INSERT INTO glendy_task (id, turn_id, board_id, kind, key, input, status) VALUES ('t1', '${turnId}', '${boardId}', 'create', 'k1', '{}', 'running')`)
    expect(await removeSource(dana, { boardId, sourceId })).toEqual({ ok: false, error: 'busy' })
    expect(rows(`SELECT count(*) AS n FROM board_source`)).toEqual([{ n: 2 }])
  })

  it('keeps the source when the run to continue is not found', async () => {
    const { boardId, sourceId } = await failedBoard()
    expect(await removeSource(dana, { boardId, sourceId, retry: { turnId: 'nope' } })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeSource(dana, { boardId, sourceId, retry: { taskId: 'nope' } })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM board_source`)).toEqual([{ n: 2 }])
  })
})

describe('addSources', () => {
  /** A board of Dana's on p1 whose first turn is done, and more of Dana's videos, and one of Eve's. */
  async function idleBoard() {
    harness.current.sqlite.exec(`
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, posted_at) VALUES
        ('p4', 'tiktok', 'a1', 'v4', 'https://www.tiktok.com/@dana.cooks/video/v4', 'video', 30000, 900),
        ('p5', 'tiktok', 'a1', 'v5', 'https://www.tiktok.com/@dana.cooks/video/v5', 'video', 20000, 800);
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a2', 'tiktok', 'union-2', 'eve.eats');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, posted_at) VALUES
        ('p9', 'tiktok', 'a2', 'v9', 'https://www.tiktok.com/@eve.eats/video/v9', 'video', 10000, 700);`)
    const result = await createBoard(dana, { postIds: ['p1'] })
    if (!result.ok) throw new Error(result.error)
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'done'`)
    return result.board.id
  }
  const sourcePosts = () => rows(`SELECT post_id FROM board_source ORDER BY created_at, id`).map((r) => r.post_id)

  it('adds posts after the board has, in the order given, only saving them, and ignores one already on it', async () => {
    const boardId = await idleBoard()
    const result = await addSources(dana, { boardId, postIds: ['p5', 'p1', 'p4', 'p5'] })
    expect(result).toMatchObject({ ok: true, board: { id: boardId, sources: [{ post: { id: 'p1' } }, { post: { id: 'p5' }, status: 'queued' }, { post: { id: 'p4' }, status: 'queued' }] } })
    expect(sourcePosts()).toEqual(['p1', 'p5', 'p4'])
    // The next message's turn processes them.
    expect(processed).toEqual([])
    expect(rows(`SELECT count(*) AS n FROM glendy_turn`)).toEqual([{ n: 1 }])
  })

  it('adds once for a retried or doubled add', async () => {
    const boardId = await idleBoard()
    const [a, b] = await Promise.all([addSources(dana, { boardId, postIds: ['p4', 'p5'] }), addSources(dana, { boardId, postIds: ['p4', 'p5'] })])
    const again = await addSources(dana, { boardId, postIds: ['p4', 'p5'] })
    for (const r of [a, b, again]) expect(r.ok && r.board.sources.map((s) => s.post.id)).toEqual(['p1', 'p4', 'p5'])
    expect(sourcePosts()).toEqual(['p1', 'p4', 'p5'])
  })

  it.each([
    ['a post of an account the brand has not connected', ['p4', 'p9'], 'not_found'],
    ['a carousel', ['p4', 'p2'], 'already_carousel'],
    ['a video over the length cap', ['p3', 'p4'], 'too_long'],
  ])('refuses the whole add for %s', async (_, postIds, error) => {
    const boardId = await idleBoard()
    expect(await addSources(dana, { boardId, postIds })).toEqual({ ok: false, error })
    expect(sourcePosts()).toEqual(['p1'])
  })

  it("is not_found on another user's board", async () => {
    const boardId = await idleBoard()
    expect(await addSources(eve, { boardId, postIds: ['p4'] })).toEqual({ ok: false, error: 'not_found' })
    expect(sourcePosts()).toEqual(['p1'])
  })

  it(`refuses the whole add past ${MAX_BOARD_SOURCES} videos on the board`, async () => {
    const boardId = await idleBoard()
    const many = Array.from({ length: MAX_BOARD_SOURCES }, (_, i) => `q${i}`)
    harness.current.sqlite.exec(
      `INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, posted_at) VALUES ${many
        .map((id) => `('${id}', 'tiktok', 'a1', '${id}', 'https://www.tiktok.com/@dana.cooks/video/${id}', 'video', 10000, 100)`)
        .join(', ')}`,
    )
    expect(await addSources(dana, { boardId, postIds: many })).toEqual({ ok: false, error: 'too_many_sources' })
    expect(sourcePosts()).toEqual(['p1'])
    // Up to the cap, it takes them; a post already on the board doesn't count twice.
    expect(await addSources(dana, { boardId, postIds: ['p1', ...many.slice(1)] })).toMatchObject({ ok: true })
    expect(sourcePosts()).toHaveLength(MAX_BOARD_SOURCES)
  })

  it('is busy while a turn is under way or a task runs, and adds nothing', async () => {
    const boardId = await idleBoard()
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'running'`)
    expect(await addSources(dana, { boardId, postIds: ['p4'] })).toEqual({ ok: false, error: 'busy' })
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'done';
      INSERT INTO glendy_task (id, turn_id, board_id, kind, key, input, status) SELECT 't1', id, '${boardId}', 'create', 'k1', '{}', 'running' FROM glendy_turn`)
    expect(await addSources(dana, { boardId, postIds: ['p4'] })).toEqual({ ok: false, error: 'busy' })
    expect(sourcePosts()).toEqual(['p1'])
    // A source already on the board is no change, so a retry that lands after the next send still succeeds.
    expect(await addSources(dana, { boardId, postIds: ['p1'] })).toMatchObject({ ok: true })
  })
})

describe("PostWorkflow, for a board's source", () => {
  it('scrapes through Apify, downloads the video and cover into R2, transcribes, draws sheets and ends ready', async () => {
    const calls = stubNetwork()
    const { board } = await made()
    expect(await prep()).toEqual({ status: 'ready' })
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
    expect(postRow()).toEqual({ process_status: 'ready', process_attempt: 1, process_error_code: null, media_type: 'video', scrape_run_id: 'run-1', scrape_cost_usd: 0.004 })
    expect(rows(`SELECT role, ordinal, r2_key, size_bytes, duration_ms, source FROM post_asset ORDER BY role`)).toEqual([
      { role: 'cover', ordinal: 0, r2_key: 'posts/p1/source/0-cover.jpg', size_bytes: 64, duration_ms: null, source: 'apify' },
      { role: 'video', ordinal: 0, r2_key: 'posts/p1/source/0-video.mp4', size_bytes: 2048, duration_ms: 48000, source: 'apify' },
    ])
    expect(calls[0]).toBe('POST /v2/acts/OtzYfK1ndEGdwWFKQ/runs')
    const source = await sourceOf(board.id)
    expect(await getSource(dana, { boardId: board.id, sourceId: source.id })).toMatchObject({
      ok: true,
      source: { status: 'ready' },
      assets: [{ role: 'cover' }, { role: 'video', sizeBytes: 2048 }],
      transcript: { hasSpeech: true, segments: [{ startMs: 0, words: [{ word: 'Hi,' }] }] },
      sheets: [{ sheet: 0, columns: 4, rows: 4, intervalMs: 1000 }, { sheet: 1 }, { sheet: 2 }],
    })
    expect(await getSource(eve, { boardId: board.id, sourceId: source.id })).toEqual({ ok: false, error: 'not_found' })
  })

  it('takes the length from ffprobe and transcribes it in 60 s chunks, whatever the scrape said', async () => {
    harness.current.sqlite.exec(`UPDATE post SET duration_ms = NULL`)
    media.durationMs = 130_400
    stubNetwork({ dataset: [{ ...tiktokVideo, videoMeta: { coverUrl: 'https://cdn.test/cover.jpg' } }] })
    expect(await prep()).toEqual({ status: 'ready' })
    expect(media.transcribe).toEqual([0, 1, 2])
    expect(rows(`SELECT duration_ms FROM post_asset WHERE role = 'video'`)).toEqual([{ duration_ms: 130_400 }])
    expect(rows(`SELECT count(*) AS n, max(frame_count) AS last FROM storyboard_sheet WHERE sheet = 8`)).toEqual([{ n: 1, last: 3 }])
  })

  it('saves an empty transcript for a video without sound, without calling Whisper', async () => {
    media.hasAudio = false
    stubNetwork()
    expect(await prep()).toEqual({ status: 'ready' })
    expect(media.transcribe).toEqual([])
    expect(rows(`SELECT has_speech, text, srt FROM video_transcript`)).toEqual([{ has_speech: 0, text: '', srt: '' }])
  })

  it('ends too_long when the file is longer than the cap, even if the scrape said less', async () => {
    media.durationMs = 31 * 60_000
    stubNetwork()
    expect(await prep()).toEqual({ status: 'failed', errorCode: 'too_long' })
    expect(media.transcribe).toEqual([])
  })

  it('ends transcribe_failed when Whisper keeps failing, and the retry skips the download', async () => {
    media.failTranscribe = true
    stubNetwork()
    const { board } = await made()
    expect(await prep()).toEqual({ status: 'failed', errorCode: 'transcribe_failed' })
    expect(await sourceOf(board.id)).toMatchObject({ status: 'failed', errorCode: 'transcribe_failed' })
    media.failTranscribe = false
    const calls = stubNetwork()
    expect(await prep()).toEqual({ status: 'ready' })
    expect(calls).toEqual([])
  })

  it('reuses the video, transcript and sheets the post already has when it is processed again', async () => {
    stubNetwork()
    await prep()
    harness.current.sqlite.exec(`UPDATE post SET process_status = 'failed'`)
    const calls = stubNetwork()
    Object.assign(media, { transcribe: [], sheets: [] })
    expect(await prep()).toEqual({ status: 'ready' })
    expect(calls).toEqual([])
    expect(media).toMatchObject({ transcribe: [], sheets: [] })
  })

  it('scrapes again when the video URL expired before the download', async () => {
    const calls = stubNetwork({ expire: 1 })
    expect(await prep()).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toHaveLength(2)
    expect(sleeps.filter((d) => d !== '10 seconds')).toEqual(['30 seconds'])
    expect(postRow()).toMatchObject({ scrape_cost_usd: 0.008 })
  })

  it('scrapes again when the video download keeps failing, not only when its URL expired', async () => {
    const calls = stubNetwork({ fail: 1 })
    expect(await prep()).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toHaveLength(2)
  })

  it('gives up after 3 fresh scrapes, waiting 30, 60 and 120 s before them', async () => {
    const calls = stubNetwork({ expire: 99 })
    expect(await prep()).toEqual({ status: 'failed', errorCode: 'download_failed' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toHaveLength(4)
    expect(sleeps.filter((d) => d !== '10 seconds')).toEqual(['30 seconds', '60 seconds', '120 seconds'])
    expect(rows(`SELECT count(*) AS n FROM post_asset WHERE role = 'video'`)).toEqual([{ n: 0 }])
  })

  it.each([
    ['a private post', { dataset: [{ error: 'Post not found or private' }] }, 'post_unavailable'],
    ['a run Apify aborted', { runStatus: 'ABORTED' }, 'scrape_failed'],
  ])('ends failed for %s', async (_, network, code) => {
    stubNetwork(network)
    const { board } = await made()
    expect(await prep()).toEqual({ status: 'failed', errorCode: code })
    expect(await sourceOf(board.id)).toMatchObject({ status: 'failed', errorCode: code })
    expect(postRow()).toMatchObject({ process_status: 'failed', process_error_code: code })
    expect(rows(`SELECT count(*) AS n FROM post_asset WHERE role = 'video'`)).toEqual([{ n: 0 }])
  })

  it('processes a slideshow fully, downloading its slides, and the source turns it down', async () => {
    stubNetwork({ dataset: [{ isSlideshow: true, slideshowImageLinks: [{ downloadLink: 'https://cdn.test/1.jpg' }, { downloadLink: 'https://cdn.test/2.jpg' }] }] })
    const { board } = await made()
    expect(await prep()).toEqual({ status: 'ready' })
    expect(postRow()).toMatchObject({ process_status: 'ready', media_type: 'carousel' })
    expect(await sourceOf(board.id)).toMatchObject({ status: 'failed', errorCode: 'not_a_video' })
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
      expect(await prep()).toEqual({ status: 'failed', errorCode: 'scrape_failed' })
    } finally {
      Object.assign(env, { APIFY_API_TOKEN: 'token' })
    }
    expect(calls).toEqual([])
    expect(rows(`SELECT process_error_detail FROM post WHERE id = 'p1'`)).toEqual([{ process_error_detail: 'APIFY_API_TOKEN is not set' }])
  })

  it('ends scrape_failed when Apify refuses the token', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":{"type":"token-not-valid"}}', { status: 401 }))
    expect(await prep()).toEqual({ status: 'failed', errorCode: 'scrape_failed' })
    expect(rows(`SELECT process_error_detail FROM post WHERE id = 'p1'`)).toEqual([{ process_error_detail: 'Apify refused the token (401)' }])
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

  async function processReel() {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a2', 'instagram', '1784', 'dana.studio');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c3', 'b1', 'a2', 'instagram', 'active', 'instagram_basic instagram_manage_insights', 'u1', 0);
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, surface, caption, posted_at)
        VALUES ('p9', 'instagram', 'a2', 'ig-media-1', 'https://www.instagram.com/reel/abc/', 'video', 'reel', 'A reel', 4000);`)
    return prep('p9')
  }

  const videoSources = () => rows(`SELECT role, source FROM post_asset WHERE post_id = 'p9' ORDER BY role`)

  it("downloads from Instagram's own API when it gives the file, without Apify", async () => {
    const calls = stubInstagram({ media_type: 'VIDEO', media_url: 'https://cdn.test/video.mp4', thumbnail_url: 'https://cdn.test/cover.jpg' })
    expect(await processReel()).toEqual({ status: 'ready' })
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
    expect(await processReel()).toEqual({ status: 'ready' })
    expect(calls.filter((c) => c.startsWith('POST /v2/acts/'))).toEqual(['POST /v2/acts/shu8hvrXbJbY3Eb9W/runs'])
    expect(videoSources()).toEqual([{ role: 'cover', source: 'apify' }, { role: 'video', source: 'apify' }])
  })

  it('reads a carousel from the API as a carousel, not a video', async () => {
    stubInstagram({ media_type: 'CAROUSEL_ALBUM', children: { data: [{ media_type: 'IMAGE', media_url: 'https://cdn.test/1.jpg' }] } })
    expect(await processReel()).toEqual({ status: 'ready' })
    expect(postRow('p9')).toMatchObject({ media_type: 'carousel' })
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

  it("shows a board's source its post's stage, queued before anyone asked to process it", async () => {
    const { board } = await made()
    expect(await sourceOf(board.id)).toMatchObject({ status: 'queued', errorCode: null })
    for (const [stage, shown] of [['scraping', 'downloading'], ['transcribing', 'transcribing'], ['ready', 'ready'], ['failed', 'failed']]) {
      harness.current.sqlite.exec(`UPDATE post SET process_status = '${stage}' WHERE id = 'p1'`)
      expect(await sourceOf(board.id)).toMatchObject({ status: shown })
    }
  })
})

describe('listBoards and deleteBoard', () => {
  it("lists the brand's boards and hides them from others", async () => {
    await made()
    expect(await listBoards(dana, {})).toMatchObject({ ok: true, boards: [{ sources: [{ status: 'queued', post: { id: 'p1', caption: 'Week in the Bay' } }] }] })
    expect(await listBoards(eve, {})).toMatchObject({ ok: true, boards: [] })
    expect(await listBoards(eve, { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
  })

  it("counts each board's carousels and covers it with the first slide of the newest draft", async () => {
    const id = (await made()).board.id
    expect(await listBoards(dana, {})).toMatchObject({ boards: [{ carouselCount: 1, cover: null }] })
    const slide = (photoId: string) => ({ id: `sl_${photoId.slice(3)}`, layers: [fullBleedImage(photoId, '1:1', 'ly_photo0001')] })
    const doc = (aspect: string, photoId: string) => ({ title: 'T', aspect, slides: [slide(photoId), slide(`${photoId}x`)] })
    harness.current.sqlite.exec(`
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, revision, created_at, updated_at) VALUES
        ('k1', '${id}', 'b1', 'u1', 'draft', 1, 1000, 1000),
        ('k2', '${id}', 'b1', 'u1', 'draft', 1, 2000, 2000),
        ('k3', '${id}', 'b1', 'u1', 'generating', 0, 3000, 3000);
      ${docRowsSql('k1', doc('4:5', 'ph_older001'))}
      ${docRowsSql('k2', doc('1:1', 'ph_newer001'))}`)
    expect(await listBoards(dana, {})).toMatchObject({
      boards: [{ carouselCount: 4, cover: { aspect: '1:1', slide: { id: 'sl_newer001', layers: [{ photoId: 'ph_newer001' }] } } }],
    })
  })

  it("deletes the board with its carousels and photos, keeps the post's files, and is idempotent", async () => {
    stubNetwork()
    const { board, carouselId, turnId } = await made()
    await prep()
    expect(bucket.size).toBe(5)
    // The first carousel is still being written, Remove captions works on a slide, and the board has a photo and an
    // earlier export's files.
    const [first] = rows(`SELECT id, attempt FROM carousel`) as { id: string; attempt: number }[]
    expect(first.id).toBe(carouselId)
    const photoKey = `brands/b1/boards/${board.id}/photos/ph_frame0001.jpg`
    harness.current.sqlite.exec(`
      ${docRowsSql(first.id, { title: '', aspect: '4:5', slides: [{ id: 'sl_slide0001', layers: [] }] })}
      INSERT INTO photo (id, board_id, brand_id, origin, time_ms, r2_key, width, height)
        VALUES ('ph_frame0001', '${board.id}', 'b1', 'frame', 0, '${photoKey}', 1, 1);
      INSERT INTO photo_edit (id, carousel_id, slide_id, source_photo_id, edit, status) VALUES ('e1', '${first.id}', 'sl_slide0001', 'ph_frame0001', 'remove_captions', 'working');
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('x2', '${first.id}', 0, '4:5', 'rendering');`)
    const boardFiles = [photoKey, ...['01.jpg', 'doc.json', 'carousel.zip'].map((f) => `brands/b1/boards/${board.id}/carousels/${first.id}/exports/x1/${f}`)]
    for (const key of boardFiles) bucket.set(key, 1)

    expect(await deleteBoard(eve, { boardId: board.id })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM board`)).toEqual([{ n: 1 }])

    expect(await deleteBoard(dana, { boardId: board.id })).toEqual({ ok: true })
    expect([`board`, `board_source`, `carousel`, `photo`, `photo_edit`, `chat_message`, `glendy_turn`].map((t) => rows(`SELECT count(*) AS n FROM ${t}`)[0])).toEqual(Array(7).fill({ n: 0 }))
    // The post's video, cover and storyboard sheets stay with the post, for the next board that uses it.
    expect(rows(`SELECT count(*) AS n FROM post_asset`)).toEqual([{ n: 2 }])
    expect([...bucket.keys()].every((k) => k.startsWith('posts/p1/'))).toBe(true)
    expect(bucket.size).toBe(5)
    // The turn waiting for its source stops with the draft, the edit and the export.
    expect(terminated.sort()).toEqual([`${turnId}-1`, `${first.id}-${first.attempt}`, 'e1-1', 'x2'].sort())
    expect(await deleteBoard(dana, { boardId: board.id })).toEqual({ ok: true })
  })
})

describe('deleting a board with many carousels', () => {
  it('stops every generating carousel past the 100 values D1 binds to one statement', async () => {
    const { board } = await made()
    const ids = Array.from({ length: 120 }, (_, i) => `k${String(i).padStart(3, '0')}`)
    harness.current.sqlite.exec(
      `INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ${ids.map((id) => `('${id}', '${board.id}', 'b1', 'u1', 'generating')`).join(', ')}`,
    )
    expect(await deleteBoard(dana, { boardId: board.id })).toEqual({ ok: true })
    // The first carousel's turn, and 121 drafts.
    expect(terminated).toHaveLength(122)
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 0 }])
  })
})

describe("a source's files and the editor's reads", () => {
  it("streams a source's video and storyboard sheets to the board's owner only", async () => {
    stubNetwork()
    const { board } = await made()
    await prep()
    const source = await sourceOf(board.id)
    const [video] = rows(`SELECT id, r2_key FROM post_asset WHERE role = 'video'`) as { id: string; r2_key: string }[]
    expect(await sourceAssetKey(dana, { boardId: board.id, sourceId: source.id, assetId: video.id })).toEqual({ ok: true, key: video.r2_key, contentType: 'video/mp4' })
    expect(await sourceStoryboardKey(dana, { boardId: board.id, sourceId: source.id, sheet: '1' })).toMatchObject({ ok: true, key: expect.stringMatching(/storyboard\/1\.jpg$/) })
    for (const [actor, boardId, sourceId] of [[eve, board.id, source.id], [dana, board.id, 'not-a-source'], [dana, 'not-a-board', source.id]] as const) {
      expect(await sourceAssetKey(actor, { boardId, sourceId, assetId: video.id })).toEqual({ ok: false, error: 'not_found' })
      expect(await sourceStoryboardKey(actor, { boardId, sourceId, sheet: 0 })).toEqual({ ok: false, error: 'not_found' })
    }
    expect(await sourceStoryboardKey(dana, { boardId: board.id, sourceId: source.id, sheet: -1 })).toEqual({ ok: false, error: 'not_found' })
    expect(await sourceStoryboardKey(dana, { boardId: board.id, sourceId: source.id, sheet: 9 })).toEqual({ ok: false, error: 'not_found' })
  })

  it("shows a draft its source's prep, a failed post as queued while the draft is retried, and the failure once the draft failed", async () => {
    const { board, carouselId } = await made()
    const live = async () => {
      const result = await getDraftLive(dana, { boardId: board.id, carouselId: carouselId! })
      if (!result.ok) throw new Error(result.error)
      return result.prep
    }
    expect(await live()).toEqual({ status: 'queued', errorCode: null })
    harness.current.sqlite.exec(`UPDATE post SET process_status = 'transcribing'`)
    expect(await live()).toEqual({ status: 'transcribing', errorCode: null })
    // A failed post is processed again by the draft's run before it fails the draft.
    harness.current.sqlite.exec(`UPDATE post SET process_status = 'failed', process_error_code = 'post_unavailable'`)
    expect(await live()).toEqual({ status: 'queued', errorCode: null })
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'failed', error_code = 'post_unavailable'`)
    expect(await live()).toEqual({ status: 'failed', errorCode: 'post_unavailable' })
    expect(await getCarouselEditor(dana, { boardId: board.id, carouselId: carouselId! })).toMatchObject({
      ok: true,
      prep: { status: 'failed', errorCode: 'post_unavailable' },
      post: { id: 'p1' },
      source: { boardId: board.id, videoUrl: null, durationMs: 48000 },
    })
  })

  it("opens a ready source's video in the editor, and refuses another board's carousel or another user", async () => {
    stubNetwork()
    const { board, carouselId } = await made()
    const other = await made()
    await prep()
    const source = await sourceOf(board.id)
    const [video] = rows(`SELECT id FROM post_asset WHERE role = 'video'`) as { id: string }[]
    expect(await getCarouselEditor(dana, { boardId: board.id, carouselId: carouselId! })).toMatchObject({
      ok: true,
      prep: { status: 'ready' },
      source: { sourceId: source.id, videoUrl: `/api/boards/${board.id}/sources/${source.id}/assets/${video.id}`, sheets: [{ sheet: 0 }, { sheet: 1 }, { sheet: 2 }] },
    })
    expect(await getCarouselEditor(dana, { boardId: board.id, carouselId: other.carouselId! })).toEqual({ ok: false, error: 'not_found' })
    expect(await getDraftLive(dana, { boardId: other.board.id, carouselId: carouselId! })).toEqual({ ok: false, error: 'not_found' })
    expect(await getCarouselEditor(eve, { boardId: board.id, carouselId: carouselId! })).toEqual({ ok: false, error: 'not_found' })
    expect(await getDraftLive(eve, { boardId: board.id, carouselId: carouselId! })).toEqual({ ok: false, error: 'not_found' })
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
