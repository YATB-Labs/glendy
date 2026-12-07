import { env } from 'cloudflare:workers'
import type { StreamChunk } from '@tanstack/ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { carouselRequest, unsentSources, type CarouselProgress, type ConversationPart, type CreateTaskInput } from '#/lib/carousel'
import { boardSql, migratedDrizzle } from '#/server/db/test-db'
import type { DraftAnswer, DraftRequest } from './ai'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

type Script = (turn: number) => { say?: string; calls?: { name: string; input: object }[]; finish?: string }
// The model, the browser and the ffmpeg container are faked at the ai, browser and media modules' boundaries.
const fake = vi.hoisted(() => ({
  script: (() => ({})) as unknown as Script,
  /** Glendy on the board, told apart by its create_carousel tool. */
  board: (() => ({})) as unknown as Script,
  boardFailAt: null as number | null,
  boardRequests: [] as unknown[],
  /** An edit task's loop, told apart by its apply_ops tool. */
  edit: (() => ({})) as unknown as Script,
  editRequests: [] as unknown[],
  requests: [] as unknown[],
  // The URL of each render, and what the progress and the conversation's live reply held when it started.
  renders: [] as { url: string; progress: unknown; live: unknown }[],
  cuts: [] as number[][],
  failCut: false,
  failAt: null as number | null,
  // Set to stream each write_slide input in two pieces, the last layer cut in half, calling it after each piece.
  onStream: null as ((at: string) => Promise<void>) | null,
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is faked in media.ts')) }))
vi.mock('./ai', async (original) => {
  const ai = await original<typeof import('./ai')>()
  return {
    ...ai,
    askDraftModel: async (request: DraftRequest, watch?: (chunk: StreamChunk) => void): Promise<DraftAnswer> => {
      const board = request.tools.some((t) => t.name === 'create_carousel')
      const edit = request.tools.some((t) => t.name === 'apply_ops')
      ;(board ? fake.boardRequests : edit ? fake.editRequests : fake.requests).push(request)
      // On a board, the model turns since the creator's newest message; the chat before it is earlier turns'.
      const since = board ? request.messages.slice(request.messages.map((m) => m.role).lastIndexOf('user')) : request.messages
      const turn = since.filter((m) => m.role === 'assistant').length + 1
      if (turn === (board ? fake.boardFailAt : fake.failAt)) throw new ai.AiFailure('script_failed', 'the model answered with a 400')
      const { say, calls = [], finish = calls.length ? 'tool_calls' : 'stop' } = (board ? fake.board : edit ? fake.edit : fake.script)(turn)
      if (finish === 'length') return { messages: [], finishReason: 'length' }
      const toolCalls = calls.map((c, i) => ({ id: `toolu_${turn}x${i}abcdef`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input) } }))
      for (const { id, function: call } of toolCalls) {
        if (!fake.onStream || !watch || call.name !== 'write_slide') continue
        const cut = call.arguments.lastIndexOf('{"name"') + 12
        const index = (JSON.parse(call.arguments) as { index: number }).index
        // Past the preview's 300 ms throttle.
        vi.setSystemTime(Date.now() + 1000)
        watch({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: call.name } as StreamChunk)
        watch({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta: call.arguments.slice(0, cut) } as StreamChunk)
        await fake.onStream(`${index} streaming`)
        watch({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta: call.arguments.slice(cut) } as StreamChunk)
        watch({ type: 'TOOL_CALL_END', toolCallId: id } as StreamChunk)
        await fake.onStream(`${index} written`)
      }
      return { messages: [{ role: 'assistant', content: say ?? null, ...(toolCalls.length && { toolCalls }) }], finishReason: finish }
    },
  }
})
vi.mock('./browser', () => ({
  screenshotPages: async (urls: string[]) => {
    const row = harness.current.sqlite.prepare(`SELECT progress, live FROM carousel JOIN glendy_task ON carousel_id = carousel.id WHERE carousel.status = 'generating'`).get() as { progress: string; live: string }
    fake.renders.push({ url: urls[0], progress: JSON.parse(row.progress), live: JSON.parse(row.live) })
    return [new Uint8Array([0xff, 0xd8, fake.renders.length])]
  },
}))
vi.mock('./media', async (original) => ({
  ...(await original<typeof import('./media')>()),
  cutFrames: async (_key: string, timesMs: number[]) => {
    fake.cuts.push(timesMs)
    await new Promise((resolve) => setTimeout(resolve, 1))
    if (fake.failCut) throw new Error('ffmpeg exited 1')
    return timesMs.map((timeMs) => ({ timeMs, width: 1080, height: 1920, jpeg: new Uint8Array([0xff, 0xd8, timeMs % 256]) }))
  },
}))

const { applyAgentOps, applyCarouselOps, captureFrame, deleteCarousel, getCarousel, undoCarousel } = await import('./carousels')
const { CarouselWorkflow } = await import('./carousel-workflow')
const { TurnWorkflow } = await import('./turn-workflow')
const { addSources, addTasks, claimTasks, endTurn, getBoardChat, retryTurn, sendMessage, startAnswer, startTasks } = await import('./turns')
/** Saves a create task per call, as Glendy's create_carousel calls do. */
const addCreateTasks = (turn: Parameters<typeof addTasks>[0], calls: ({ key: string } & CreateTaskInput)[]) =>
  addTasks(turn, calls.map(({ key, ...input }) => ({ key, kind: 'create' as const, input })))
const { carouselTask, retryTask } = await import('./tasks')
const { deleteBoard, getBoard } = await import('./boards')
const { MAX_TURNS, PERSON_SVG } = await import('./draft-agent')
const { renderSheet, renderSlide } = await import('./render')
const { boardPhotoKey, framePhotos } = await import('./photos')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const round = (n: number) => Math.round(n * 1e4) / 1e4

const runs: string[] = []
/** The drafts the turns started, for drainDrafts to run. */
const started: { taskId: string; carouselId: string; attempt: number }[] = []
const turnRuns: string[] = []
const processed: string[] = []
const terminated: string[] = []
/** What the post's processing does while the run waits for it, called at each of the run's sleeps. */
let whileWaiting: () => void | Promise<void> = () => {}
const bucket = new Map<string, Uint8Array>()
Object.assign(env, {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'http://localhost:3100',
  CAROUSEL: {
    create: async ({ id, params }: { id: string; params: (typeof started)[number] }) => {
      if (runs.includes(id)) throw new Error('instance.already_exists')
      runs.push(id)
      started.push(params)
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
  PROCESS: {
    create: async ({ id }: { id: string }) => {
      if (processed.includes(id)) throw new Error('instance.already_exists')
      processed.push(id)
    },
  },
  MEDIA: {
    put: async (key: string, body: Uint8Array) => void bucket.set(key, body),
    get: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length, arrayBuffer: async () => bucket.get(key)?.buffer } : null),
    head: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)?.length } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
    delete: async (keys: string | string[]) => [keys].flat().forEach((k) => bucket.delete(k)),
  },
})

/**
 * A Workflow step runner: a step that throws runs once more, after `beforeRetry`, as Workflows would retry it. A turn's
 * wait for its tasks runs the drafts it started.
 */
const steps = (beforeRetry = () => {}) => ({
  do: async (_name: string, ...args: unknown[]) => {
    const fn = args.at(-1) as () => Promise<unknown>
    try {
      return await fn()
    } catch {
      beforeRetry()
      return fn()
    }
  },
  sleep: async (name: string) => (name.startsWith('tasks:') ? drainDrafts() : whileWaiting()),
})

/** The task that drafts the carousel. */
const taskOf = (carouselId: string) => String(rows(`SELECT id FROM glendy_task WHERE carousel_id = '${carouselId}' ORDER BY created_at DESC`)[0]?.id)

/** Runs the draft's Workflow inline, for the task that drafts the carousel. */
function runWorkflow(carouselId: string, attempt = 1, beforeRetry = () => {}) {
  return new CarouselWorkflow({} as never, {} as never).run({ payload: { carouselId, attempt, taskId: taskOf(carouselId) } } as never, steps(beforeRetry) as never)
}

/** Runs every draft a turn started and none ran yet, in order. */
async function drainDrafts() {
  for (let draft = started.shift(); draft; draft = started.shift()) await new CarouselWorkflow({} as never, {} as never).run({ payload: draft } as never, steps() as never)
}

/** Runs a turn's Workflow inline: its sources' processing, Glendy's answer, then its tasks' drafts until they end. */
function runTurn(turnId: string, attempt = 1) {
  return new TurnWorkflow({} as never, {} as never).run({ payload: { turnId, attempt } } as never, steps() as never)
}

/**
 * Sends a message on the board and saves the one create task Glendy starts for it, running, as its turn would, with
 * the message as the brief, and lets the turn go, so the board takes another; the carousel the task drafts. The tests run
 * the draft themselves.
 */
async function generated(message?: string, boardId = 'bd1') {
  const result = await sendMessage(dana, { boardId, messageId: crypto.randomUUID(), ...(message && { text: message }) })
  if (!result.ok) throw new Error(result.error)
  const turnId = result.turn.id
  await startAnswer(turnId, 1)
  await addCreateTasks({ turnId, attempt: 1, boardId, brandId: 'b1', userId: 'u1' }, [{ key: 'toolu_board', brief: message ?? carouselRequest([]), style: null, aspect: null }])
  const { start } = await claimTasks(turnId, 1)
  // Not endTurn, which fails a task whose draft hasn't begun: as if the turn moved on while its draft runs.
  harness.current.sqlite.prepare(`UPDATE glendy_turn SET status = 'done' WHERE id = ?`).run(turnId)
  return start[0].carouselId
}

/** The steps Glendy took on the carousel, as its editor's panel shows them. */
const draftChat = async (carouselId: string) => (await carouselTask(carouselId)).messages

async function drafted() {
  const id = await generated()
  expect(await runWorkflow(id)).toEqual({ status: 'draft' })
  const result = await getCarousel(dana, { carouselId: id })
  if (!result.ok || !result.doc) throw new Error('expected a draft')
  return { id, doc: result.doc }
}

const outline = {
  title: 'Three things I learned',
  look: {
    displayFont: 'Anton',
    bodyFont: 'Inter',
    sizes: { headline: 120, subhead: 64, body: 40, label: 28 },
    colors: { background: '#000000', text: '#ffffff', muted: '#a1a1aa', accent: '#548cff', highlight: '#facc15' },
    margin: 72,
    background: 'Flat black.',
    decoration: 'None.',
  },
  slides: [
    { idea: 'Hook', layout: 'big statement', content: ['Three things I learned'], needsPerson: true },
    { idea: 'The end', layout: 'quote', content: ['The end'], needsPerson: false },
  ],
}
const hook = {
  index: 0,
  note: null,
  layers: [
    { name: 'Background', role: null, left: 0, top: 0, width: 1080, height: 1350, html: '<div style="width:100%;height:100%;background:#000"><img src="photo:ph_abc12345"></div>' },
    { name: 'Me', role: 'person', left: 540, top: 700, width: 540, height: 650, html: PERSON_SVG },
  ],
}
const end = { index: 1, note: null, layers: [{ name: 'Headline', role: null, left: 72, top: 900, width: 936, height: 200, html: '<p>The end</p>' }] }

/** Outline, slide 0, a render and a frame, slide 1, the whole carousel, finish. */
const story: Script = (turn) =>
  [
    { say: 'Bold type on black.', calls: [{ name: 'set_outline', input: outline }] },
    { calls: [{ name: 'write_slide', input: hook }] },
    { calls: [{ name: 'render_slide', input: { index: 0 } }, { name: 'view_frame', input: { source: 1, ms: 7010 } }] },
    { calls: [{ name: 'write_slide', input: end }] },
    { calls: [{ name: 'render_carousel', input: {} }] },
    { calls: [{ name: 'finish', input: { summary: 'Two slides, hook first.' } }] },
  ][turn - 1] ?? {}

/** Glendy on the board: one carousel, then a line. */
const oneCarousel: Script = (turn) =>
  turn === 1 ? { calls: [{ name: 'create_carousel', input: { brief: carouselRequest([]), style: null, aspect: null } }] } : { say: 'On it.' }

beforeEach(() => {
  Object.assign(fake, { script: story, board: oneCarousel, boardFailAt: null, boardRequests: [], edit: () => ({}), editRequests: [], requests: [], renders: [], cuts: [], failCut: false, failAt: null, onStream: null })
  vi.useRealTimers()
  runs.length = 0
  started.length = 0
  turnRuns.length = 0
  processed.length = 0
  terminated.length = 0
  whileWaiting = () => {}
  bucket.clear()
  bucket.set('accounts/a1/posts/p1/derived/v1/storyboard/0.jpg', new Uint8Array([1, 2, 3]))
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://www.tiktok.com/@dana.cooks/video/v1', 'video', 3000),
      ('p2', 'tiktok', 'a1', 'v2', 'https://www.tiktok.com/@dana.cooks/video/v2', 'video', 2000);
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, duration_ms, fps, source) VALUES
      ('v1', 'p1', 'video', 0, 'accounts/a1/posts/p1/source/video-0.mp4', 'video/mp4', 2048, 10000, 30, 'apify');
    INSERT INTO video_transcript (asset_id, model, has_speech, text, segments) VALUES
      ('v1', 'whisper', 1, 'Hi, I am Dana.', '[{"startMs":0,"endMs":1200,"text":"Hi, I am Dana.","words":[]}]');
    INSERT INTO storyboard_sheet (asset_id, sheet, r2_key, start_ms, interval_ms, columns, rows, frame_count, tile_width, tile_height) VALUES
      ('v1', 0, 'accounts/a1/posts/p1/derived/v1/storyboard/0.jpg', 0, 1000, 4, 4, 10, 270, 480);
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    ${boardSql('bd2', 'b1', 'p2', 'u1', null)}
  `)
})

const requests = () => fake.requests as DraftRequest[]
/** The ids of the calls in the answer saved at `seq`, in order. */
const toolCallIds = (seq: number) => {
  const [answer] = JSON.parse(String(rows(`SELECT content FROM glendy_task_message WHERE seq = ${seq}`)[0].content)) as { toolCalls: { id: string }[] }[]
  const ids = answer.toolCalls.map((c) => c.id)
  return [ids.slice(0, 3), ids[3]] as const
}
const askedTurns = () => requests().map((r) => r.messages.filter((m) => m.role === 'assistant').length + 1)
const seqs = () => rows(`SELECT seq, role FROM glendy_task_message ORDER BY seq`).map((r) => `${r.seq}${String(r.role)[0]}`).join(' ')
const FULL_RUN = '0u 1a 2u 3a 4u 5a 6u 7a 8u 9a 10u 11a 12u'

/** A part as one line. */
const said = (p: ConversationPart) => (p.type === 'text' ? p.text : p.label)

describe('the CAROUSEL Workflow', () => {
  it("shows a call its task never ran as under way while the task runs, and failed once it has ended", async () => {
    const id = await generated()
    const call = { id: 'toolu_x', type: 'function', function: { name: 'set_outline', arguments: '{"slides":[]}' } }
    harness.current.sqlite
      .prepare(`INSERT INTO glendy_task_message (id, task_id, seq, role, content) SELECT 'tm1', id, 1, 'assistant', ? FROM glendy_task`)
      .run(JSON.stringify([{ role: 'assistant', content: null, toolCalls: [call] }]))
    const status = async () => (await draftChat(id)).flatMap((m) => m.parts.flatMap((p) => (p.type === 'step' ? [p.status] : [])))
    expect(await status()).toEqual(['queued'])
    harness.current.sqlite.exec(`UPDATE glendy_task SET status = 'failed'`)
    expect(await status()).toEqual(['failed'])
  })

  it('writes the draft as a tool loop: outline, slides drawn in layers with no photo, a render and a frame it looked at, the whole carousel, then finish', async () => {
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])

    const result = await getCarousel(dana, { carouselId: id })
    if (!result.ok || !result.doc) throw new Error('expected a draft')
    expect(result.carousel).toMatchObject({ status: 'draft', revision: 1, title: 'Three things I learned', model: 'claude-haiku-5-5', progress: null })
    const { doc } = result
    expect(doc.slides.map((s) => s.layers.some((l) => l.type === 'image'))).toEqual([false, false])
    expect(doc.slides[0].layers).toEqual([
      expect.objectContaining({ type: 'html', name: 'Background', html: '<div style="width:100%;height:100%;background:#000"></div>' }),
      expect.objectContaining({ type: 'html', name: 'Person', role: 'person', x: 0.5, y: round(700 / 1350), w: 0.5, h: round(650 / 1080) }),
    ])
    expect(rows(`SELECT revision, actor_via FROM carousel_revision`)).toEqual([{ revision: 1, actor_via: 'system' }])

    // The render loaded slide 0 from the progress through a signed URL, and its picture went to R2 under the carousel.
    const [render, sheet] = fake.renders
    expect(render.progress).toMatchObject({ aspect: '4:5', plan: { title: 'Three things I learned' }, slides: [{ id: doc.slides[0].id }, null], slideStatus: ['checking', 'queued'] })
    expect([...new URL(render.url).searchParams.keys()].sort()).toEqual(['attempt', 'slide', 'token'])
    // render_carousel loaded every written slide through a sheet URL, once each was done.
    expect(sheet.progress).toMatchObject({ slides: [{ id: doc.slides[0].id }, { id: doc.slides[1].id }], slideStatus: ['done', 'done'] })
    expect([...new URL(sheet.url).searchParams.keys()].sort()).toEqual(['attempt', 'sheet', 'token'])
    expect([...bucket.keys()].filter((k) => k.includes('/drafts/'))).toEqual([`brands/b1/boards/bd1/carousels/${id}/drafts/1/toolu_3x0abcdef.jpg`, `brands/b1/boards/bd1/carousels/${id}/drafts/1/toolu_5x0abcdef.jpg`])

    // The next turn saw the render and the frame as images, read back from R2.
    const shown = JSON.stringify(requests()[3].messages.slice(-2))
    expect(shown).toContain(Buffer.from([0xff, 0xd8, 1]).toString('base64'))
    expect(shown).toContain(Buffer.from([0xff, 0xd8, 7000 % 256]).toString('base64'))
    expect(fake.cuts).toEqual([[7000]])
    expect(rows(`SELECT origin, time_ms FROM photo`)).toEqual([{ origin: 'frame', time_ms: 7000 }])

    // The run is its task's chat, from the brief.
    expect(seqs()).toBe(FULL_RUN)
    const messages = await draftChat(id)
    expect(messages.flatMap((m) => m.parts.map(said))).toEqual([
      'Turn this video into an Instagram carousel.',
      'Bold type on black.',
      'Wrote the outline: 2 slides',
      'Wrote slide 1',
      'Checked slide 1',
      'Looked closer at 0:07 in your video',
      'Wrote slide 2',
      'Looked at the whole carousel',
      'Two slides, hook first.',
    ])
    expect(messages.flatMap((m) => m.parts.map((p) => (p.type === 'step' ? p.status : 'text')))).not.toContain('queued')
    // Once saved, nothing is live, and the draft ended its task.
    expect(rows(`SELECT live, status, finished_at IS NOT NULL AS finished FROM glendy_task`)).toEqual([{ live: null, status: 'done', finished: 1 }])
    // Deleting the carousel takes its renders with it.
    await deleteCarousel(dana, { carouselId: id })
    expect([...bucket.keys()].filter((k) => k.includes('/drafts/'))).toEqual([])
  })

  it('runs the calls of one answer in order, so a render sees the slide written earlier in the same answer', async () => {
    fake.script = (turn) =>
      [
        { calls: [{ name: 'set_outline', input: outline }] },
        {
          calls: [
            { name: 'write_slide', input: hook },
            { name: 'write_slide', input: end },
            { name: 'render_slide', input: { index: 0 } },
            { name: 'render_slide', input: { index: 1 } },
          ],
        },
        { calls: [{ name: 'finish', input: { summary: 'Two slides.' } }] },
      ][turn - 1] ?? {}
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(fake.renders.map((r) => r.progress)).toMatchObject([
      { slideStatus: ['checking', 'done'] },
      { slideStatus: ['done', 'checking'] },
    ])
    expect(JSON.stringify(rows(`SELECT content FROM glendy_task_message WHERE seq = 4`))).not.toContain('not written yet')
    // While each render runs, the live reply has the calls before it done, it running, and the rest waiting.
    const [first, second] = toolCallIds(3)
    expect(fake.renders.map((r) => r.live)).toEqual([
      { seq: 3, thinking: false, parts: [], status: { [first[0]]: 'done', [first[1]]: 'done', [first[2]]: 'running' } },
      { seq: 3, thinking: false, parts: [], status: { [first[0]]: 'done', [first[1]]: 'done', [first[2]]: 'done', [second]: 'running' } },
    ])
  })

  it('marks a call that fails as failed in the live reply and in the conversation', async () => {
    let live: unknown
    fake.script = (turn) => {
      if (turn === 2) return { calls: [{ name: 'render_slide', input: { index: 5 } }, { name: 'write_slide', input: hook }, { name: 'render_slide', input: { index: 0 } }] }
      if (turn === 3) live = rows(`SELECT live FROM glendy_task`)[0].live
      return turn === 1 ? { calls: [{ name: 'set_outline', input: outline }] } : { calls: [{ name: 'finish', input: { summary: 'One slide.' } }] }
    }
    const id = await generated()
    await runWorkflow(id)
    expect(fake.renders[0].live).toMatchObject({ status: { 'toolu_2x0abcdef': 'failed', 'toolu_2x1abcdef': 'done', 'toolu_2x2abcdef': 'running' } })
    // The next turn starts thinking.
    expect(JSON.parse(String(live))).toEqual({ seq: 5, thinking: true, parts: [], status: {} })
    expect((await draftChat(id))[2].parts.map((p) => (p.type === 'step' ? `${p.label} ${p.status}` : p.text))).toEqual(["Couldn't check slide 6 failed", 'Wrote slide 1 done', 'Checked slide 1 done'])
  })

  describe('while an answer streams', () => {
    const twoSlides: Script = (turn) =>
      [
        { calls: [{ name: 'set_outline', input: outline }] },
        { calls: [{ name: 'write_slide', input: hook }, { name: 'write_slide', input: end }, { name: 'render_slide', input: { index: 0 } }] },
        { calls: [{ name: 'finish', input: { summary: 'Two slides.' } }] },
      ][turn - 1] ?? {}
    const progressNow = () => JSON.parse(String(rows(`SELECT progress FROM carousel`)[0].progress)) as CarouselProgress
    const building = (p: CarouselProgress) => (p.building ?? []).map((b) => `${b.index}:${b.slide.layers.map((l) => (l.type === 'html' ? l.name : l.type)).join(',')}`).join(' ')
    /** Lets the preview's save land, then notes what the progress shows. */
    const watching = (seen: string[], then?: (at: string) => void) => async (at: string) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      const p = progressNow()
      seen.push(`${at}: ${building(p)} | ${p.slides.map((s) => s?.layers.length ?? '-').join(',')}`)
      then?.(at)
    }

    it("shows each slide's complete layers in progress.building as they arrive, and the write that saves a slide replaces its preview", async () => {
      fake.script = twoSlides
      const seen: string[] = []
      let previewIds: string[] = []
      fake.onStream = watching(seen, (at) => at === '1 written' && (previewIds = (progressNow().building ?? []).map((b) => b.slide.id)))
      const id = await generated()
      expect(await runWorkflow(id)).toEqual({ status: 'draft' })
      expect(seen).toEqual([
        '0 streaming: 0:Background | -,-',
        '0 written: 0:Background,Person | -,-',
        '1 streaming: 0:Background,Person 1: | -,-',
        '1 written: 0:Background,Person 1:Headline | -,-',
      ])
      // Both writes ran before the render, each taking its own slide out of the preview.
      const atRender = fake.renders[0].progress as CarouselProgress
      expect(building(atRender)).toBe('')
      // The preview is the slide the write saved, ids included, so it turns into it in place.
      expect(atRender.slides.map((s) => s?.id)).toEqual(previewIds)
    })

    it('clears a preview whose call fails', async () => {
      let afterFailure = ''
      fake.script = (turn) => {
        if (turn === 3) afterFailure = `${building(progressNow())} | ${progressNow().slides.map((s) => s?.layers.length ?? '-').join(',')}`
        return turn === 2 ? { calls: [{ name: 'write_slide', input: { ...hook, layers: [...hook.layers, { name: 'Bad', left: 0 }] } }] } : twoSlides(turn)
      }
      const seen: string[] = []
      fake.onStream = watching(seen)
      const id = await generated()
      await runWorkflow(id)
      expect(seen.at(-1)).toBe('0 written: 0:Background,Person | -,-')
      expect(afterFailure).toBe(' | -,-')
    })

    it('writes no preview for a stale attempt', async () => {
      const id = await generated()
      const seen: string[] = []
      fake.script = twoSlides
      fake.onStream = watching(seen, (at) => at === '0 streaming' && void rows(`UPDATE carousel SET attempt = 2 WHERE id = '${id}'`))
      await runWorkflow(id)
      // The progress stays as it was when the attempt moved on.
      expect(new Set(seen.map((s) => s.split(': ')[1]))).toEqual(new Set(['0:Background | -,-']))
      expect(seen).toHaveLength(4)
    })
  })

  it('renders a slide of the progress, or all of them tiled, only for its own signed slide or sheet and attempt, while the draft is being written', async () => {
    const id = await generated()
    await runWorkflow(id)
    const { attempt, slide, token } = Object.fromEntries(new URL(fake.renders[0].url).searchParams)
    const query = { attempt, slide, token }
    // Saved: the progress is gone.
    expect(await renderSlide({ carouselId: id, ...query })).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`UPDATE carousel SET status = 'generating', progress = '{"aspect":"4:5","slides":[{"id":"sl_slide0001","photo":null,"layers":[]},{"id":"sl_slide0002","photo":null,"layers":[]}]}'`)
    expect(await renderSlide({ carouselId: id, ...query })).toEqual({ ok: true, aspect: '4:5', width: 1080, height: 1350, slide: { id: 'sl_slide0001', photo: null, layers: [] }, photos: {} })
    expect(await renderSlide({ carouselId: id, ...query, slide: '1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSlide({ carouselId: id, ...query, attempt: '2' })).toEqual({ ok: false, error: 'not_found' })

    const sheet = { attempt, token: new URL(fake.renders[1].url).searchParams.get('token') ?? '' }
    expect(await renderSheet({ carouselId: id, ...sheet })).toMatchObject({
      ok: true,
      aspect: '4:5',
      slides: [{ index: 0, slide: { id: 'sl_slide0001' } }, { index: 1, slide: { id: 'sl_slide0002' } }],
      columns: 2,
      tile: { width: 300, height: 375 },
      width: 24 + 2 * 324,
      height: 24 + 36 + 375 + 24,
    })
    // A slide's token opens no sheet, and a sheet's token opens no other attempt.
    expect(await renderSheet({ carouselId: id, attempt, token })).toEqual({ ok: false, error: 'not_found' })
    expect(await renderSheet({ carouselId: id, ...sheet, attempt: '2' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('replays a turn that failed after its answer was saved, without asking the model again', async () => {
    const id = await generated()
    // Turn 2's tool results fail to save once, after its answer is in.
    harness.current.sqlite.exec(`CREATE TRIGGER d1_down BEFORE INSERT ON glendy_task_message WHEN NEW.seq = 4 BEGIN SELECT RAISE(ABORT, 'D1 is down'); END`)
    const retried: string[] = []
    const retry = () => (retried.push('turn'), harness.current.sqlite.exec(`DROP TRIGGER IF EXISTS d1_down`))
    expect(await runWorkflow(id, 1, retry)).toEqual({ status: 'draft' })
    expect(retried).toHaveLength(1)
    expect(askedTurns()).toEqual([1, 2, 3, 4, 5, 6])
    expect(seqs()).toBe(FULL_RUN)
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides.map((s) => s.layers.length)).toEqual([2, 1])
  })

  it(`stops after ${MAX_TURNS} turns and three renders of a slide, keeps what it wrote, and sends only the newest render`, async () => {
    fake.script = (turn) => (turn <= 2 ? story(turn) : { calls: [{ name: 'render_slide', input: { index: 0 } }] })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toHaveLength(MAX_TURNS)
    expect(fake.renders).toHaveLength(3)
    const last = JSON.stringify(requests().at(-1)?.messages)
    expect(last).toContain('turns left. Finish the slides you have and call finish.')
    expect(last).toContain('rendered 3 times already')
    expect(last.match(/"type":"image"/g)).toHaveLength(2) // the storyboard sheet and the newest render
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides).toHaveLength(1)
  })

  it('keeps nothing of an answer cut off at the length limit, runs none of it, and asks again with a note the creator never sees', async () => {
    let cut = false
    fake.script = (turn) => (turn === 2 && !cut ? ((cut = true), { calls: [{ name: 'write_slide', input: hook }], finish: 'length' }) : story(turn))
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    expect(askedTurns()).toEqual([1, 2, 2, 3, 4, 5, 6])
    expect(JSON.stringify(requests()[2].messages.at(-1))).toContain('cut off at the length limit')
    expect(seqs()).toBe('0u 1a 2u 3u 4a 5u 6a 7u 8a 9u 10a 11u 12a 13u')
    expect((await draftChat(id)).map((m) => m.seq)).toEqual([0, 1, 4, 6, 8, 10, 12])
  })

  it('fails as script_failed when the model refuses before it writes a slide', async () => {
    fake.script = () => ({ say: 'I cannot help with that.', finish: 'content_filter' })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT seq FROM glendy_task_message`)).toEqual([{ seq: 0 }])
  })

  it('keeps the slides written before the model failed for good', async () => {
    fake.failAt = 3
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })
    const result = await getCarousel(dana, { carouselId: id })
    expect(result.ok && result.doc?.slides.map((s) => s.layers.length)).toEqual([2])
  })

  it('ends script_failed when the model writes no slide', async () => {
    fake.script = () => ({ say: 'I cannot make a carousel from this.' })
    const id = await generated()
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT status, error_code, error_detail, revision FROM carousel`)).toEqual([{ status: 'failed', error_code: 'script_failed', error_detail: 'Glendy wrote no slides', revision: 0 }])
  })

  it("finds the style the creator's message names with its tools, and reads on when the style's images are gone", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES
        ('s1', 'b1', 'u1', 'Cozy explainer', 'Short sentences.'), ('s2', 'b2', 'u2', 'Eve style', 'Not yours.');
      INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
        VALUES ('i1', 's1', 0, 'brands/b1/styles/s1/i1', 'a.png', 'image/png', 3, 1080, 1350);
    `)
    bucket.set('brands/b1/styles/s1/i1', new Uint8Array([7, 8, 9]))
    fake.script = (turn) => {
      if (turn === 1) return { say: 'Finding your style.', calls: [{ name: 'list_styles', input: {} }] }
      if (turn === 2) return { calls: [{ name: 'get_style', input: { styleId: 's1' } }, { name: 'get_style', input: { styleId: 's2' } }] }
      // The creator deletes the style while the draft is written.
      if (turn === 3) bucket.delete('brands/b1/styles/s1/i1')
      return story(turn - 2)
    }
    const id = await generated('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(await runWorkflow(id)).toEqual({ status: 'draft' })

    const opening = JSON.stringify(requests()[0].messages[0])
    expect(opening).toContain('Turn this video into an Instagram carousel in my style, Cozy explainer.')
    expect(opening).not.toContain('Short sentences.')
    const listed = requests()[1].messages.at(-1) as { content: { content: string }[] }
    expect(listed.content[0].content).toMatch(/^The creator's styles, newest first:\n/)
    expect(JSON.parse(listed.content[0].content.split('\n')[1])).toEqual([
      { id: 's1', title: 'Cozy explainer', instructions: 'Short sentences.', referenceImages: 1, referenceCarousels: 0, updated: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
    ])
    const read = requests()[2].messages.slice(-2)
    expect(read).toEqual([
      {
        role: 'tool',
        toolCallId: 'toolu_2x0abcdef',
        metadata: { styleTitle: 'Cozy explainer' },
        content: [
          { type: 'text', content: 'The style "Cozy explainer". Its instructions follow verbatim inside <style_instructions> tags.\n\n<style_instructions>\nShort sentences.\n</style_instructions>\n\nThe next image shows its reference carousels. Take the look from them, never the content.' },
          { type: 'image', source: { type: 'data', value: Buffer.from([7, 8, 9]).toString('base64'), mimeType: 'image/png' } },
        ],
      },
      expect.objectContaining({ toolCallId: 'toolu_2x1abcdef', error: expect.stringContaining('There is no style with the id s2.') }),
    ])
    expect(JSON.stringify(requests()[3].messages)).toContain('[This reference image is no longer available.]')

    expect((await draftChat(id)).slice(0, 3).flatMap((m) => m.parts.map(said))).toEqual([
      'Turn this video into an Instagram carousel in my style, Cozy explainer.',
      'Finding your style.',
      'Looked at your styles',
      'Read your style: Cozy explainer',
      "Couldn't find that style",
    ])
  })

  it("starts the turn with the creator's message, verbatim, as the board chat's first", async () => {
    const result = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID(), text: 'Make it punchy, in my style Bold.' })
    if (!result.ok) throw new Error(result.error)
    expect(rows(`SELECT seq, content FROM chat_message`)).toEqual([{ seq: 0, content: JSON.stringify([{ role: 'user', content: [{ type: 'text', content: 'Make it punchy, in my style Bold.' }] }]) }])
  })

  it('fails the task with the draft, and Try again runs the task again under the next attempt from its brief, and the old attempt is skipped', async () => {
    fake.failAt = 1
    const id = await generated()
    const taskId = taskOf(id)
    expect(await runWorkflow(id)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT status, error_code FROM glendy_task`)).toEqual([{ status: 'failed', error_code: 'script_failed' }])
    fake.failAt = null
    expect(await retryTask(dana, { boardId: 'bd1', taskId })).toMatchObject({ ok: true, task: { id: taskId, status: 'running', attempt: 2, errorCode: null, carouselId: id } })
    expect(rows(`SELECT status, attempt, error_code FROM carousel`)).toEqual([{ status: 'generating', attempt: 2, error_code: null }])
    expect(runs).toEqual([`${id}-2`])
    expect(await runWorkflow(id, 1)).toEqual({ status: 'skipped' })
    expect(await runWorkflow(id, 2)).toEqual({ status: 'draft' })
    // The brief stays; the second attempt's draft follows it.
    expect(seqs()).toBe(FULL_RUN)
    expect(rows(`SELECT status, attempt FROM glendy_task`)).toEqual([{ status: 'done', attempt: 2 }])
    // Another user's board, or a task of another board, is not found.
    expect(await retryTask(eve, { boardId: 'bd1', taskId })).toEqual({ ok: false, error: 'not_found' })
    expect(await retryTask(dana, { boardId: 'bd2', taskId })).toEqual({ ok: false, error: 'not_found' })
  })

  it('saves the draft and ends its task in one write, and Try again leaves a task whose draft was saved alone', async () => {
    const { id } = await drafted()
    const taskId = taskOf(id)
    expect(rows(`SELECT status FROM glendy_task`)).toEqual([{ status: 'done' }])
    // A task marked failed with its draft saved: running it again would start over on a finished carousel.
    harness.current.sqlite.exec(`UPDATE glendy_task SET status = 'failed', error_code = 'unknown'`)
    const before = seqs()
    expect(await retryTask(dana, { boardId: 'bd1', taskId })).toMatchObject({ ok: true, task: { status: 'failed', attempt: 1 } })
    expect([seqs(), rows(`SELECT status, attempt FROM carousel`)]).toEqual([before, [{ status: 'draft', attempt: 1 }]])
    expect(runs).toEqual([])
  })

  it('skips a carousel deleted while it was generating, and the delete stops its draft and ends its task as cancelled, so its turn can end', async () => {
    const id = await generated()
    const turnId = String(rows(`SELECT turn_id FROM glendy_task`)[0].turn_id)
    expect(await deleteCarousel(dana, { carouselId: id })).toEqual({ ok: true })
    expect(terminated).toEqual([`${id}-1`])
    expect(await runWorkflow(id)).toEqual({ status: 'skipped' })
    expect(rows(`SELECT status, error_code, carousel_id FROM glendy_task`)).toEqual([{ status: 'failed', error_code: 'cancelled', carousel_id: null }])
    expect(await claimTasks(turnId, 1)).toEqual({ start: [], settled: true })
  })
})

describe("Glendy's answer on a board", () => {
  const sent = async (text?: string) => {
    const result = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID(), ...(text && { text }) })
    if (!result.ok) throw new Error(result.error)
    return result.turn.id
  }
  const styled = (titles: string[]): Script => (turn) =>
    turn === 1 ? { calls: titles.map((style) => ({ name: 'create_carousel', input: { brief: carouselRequest([]), style, aspect: null } })) } : { say: 'On it.' }
  const boardChat = async () => {
    const read = await getBoardChat(dana, { boardId: 'bd1' })
    if (!read.ok) throw new Error(read.error)
    return read
  }

  it('starts a carousel per style named, drafting them at once, shows each as a step with its task, and ends the turn once every draft has', async () => {
    fake.board = styled(['Bold', 'Cozy', 'Clean'])
    const turnId = await sent(carouselRequest(['Bold', 'Cozy', 'Clean']))
    // What the board shows once Glendy started them, before any draft ran.
    let during: Awaited<ReturnType<typeof boardChat>> | undefined
    const drain = drainDrafts
    started.length = 0
    whileWaiting = () => {
      throw new Error('a ready post needs no wait')
    }
    const read = vi.fn(async () => (during ??= await boardChat()))
    const ran = new TurnWorkflow({} as never, {} as never).run({ payload: { turnId, attempt: 1 } } as never, {
      ...steps(),
      sleep: async (name: string) => (name.startsWith('tasks:') ? (await read(), drain()) : whileWaiting()),
    } as never)
    expect(await ran).toEqual({ status: 'done' })
    if (!during) throw new Error('the turn never waited for its tasks')
    // All three started at once, each a carousel of its own.
    expect(during.tasks.map((t) => t.status)).toEqual(['running', 'running', 'running'])
    expect(runs).toHaveLength(3)
    expect(new Set(during.tasks.map((t) => t.carouselId)).size).toBe(3)
    expect(during.messages.flatMap((m) => m.parts.map((p) => (p.type === 'step' ? `${p.label} [${p.status}]` : p.text)))).toEqual([
      carouselRequest(['Bold', 'Cozy', 'Clean']),
      "Processed @dana.cooks's video [done]",
      'Drafting a carousel in Bold [running]',
      'Drafting a carousel in Cozy [running]',
      'Drafting a carousel in Clean [running]',
      'On it.',
    ])
    // The board agent saw the creator's styles before the message, and never the server's step.
    const [first] = fake.boardRequests as DraftRequest[]
    expect(JSON.stringify(first.messages)).toContain('The creator has no styles yet.')
    expect(JSON.stringify(first.messages)).not.toContain('process_source')
    // Each draft read its own brief, with its style.
    expect(requests().filter((r) => r.messages.length === 1).map((r) => JSON.stringify(r.messages[0]).match(/Use my style \\"(\w+)\\"/)?.[1])).toEqual(['Bold', 'Cozy', 'Clean'])

    const after = await boardChat()
    expect(after.turns.map((t) => t.status)).toEqual(['done'])
    expect(after.tasks.map((t) => t.status)).toEqual(['done', 'done', 'done'])
    expect(rows(`SELECT status FROM carousel ORDER BY created_at`)).toEqual([{ status: 'draft' }, { status: 'draft' }, { status: 'draft' }])
    const steps_ = after.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'step' && p.tool === 'create_carousel' ? [p] : [])))
    expect(steps_.map((p) => `${p.label} [${p.status}]`)).toEqual(['Drafted a carousel in Bold [done]', 'Drafted a carousel in Cozy [done]', 'Drafted a carousel in Clean [done]'])
    expect(steps_.map((p) => p.carouselId)).toEqual(after.tasks.map((t) => t.carouselId))
  })

  it("answers a later message with the board's chat so far and its carousels as they are, leaving out a call a crash left unanswered", async () => {
    fake.board = styled(['Bold'])
    expect(await runTurn(await sent(carouselRequest(['Bold'])))).toEqual({ status: 'done' })
    // A call whose result a crash kept from being saved, which the model's API would refuse, next to words that stay.
    // Its id repeats the first turn's call, which was answered.
    const unanswered = { id: 'toolu_1x0abcdef', type: 'function', function: { name: 'create_carousel', arguments: '{}' } }
    harness.current.sqlite
      .prepare(`INSERT INTO chat_message (id, board_id, seq, role, content, created_at) VALUES ('m-lost', 'bd1', 50, 'assistant', ?, 0)`)
      .run(JSON.stringify([{ role: 'assistant', content: 'One moment.', toolCalls: [unanswered] }]))
    fake.board = () => ({ say: 'Glad you like them!' })
    fake.boardRequests = []
    expect(await runTurn(await sent('These look great.'))).toEqual({ status: 'done' })

    const [request] = fake.boardRequests as DraftRequest[]
    expect(request.messages.map((m) => `${m.role}${m.toolCalls ? ' calls' : ''}`)).toEqual(['user', 'assistant calls', 'tool', 'assistant', 'assistant', 'user'])
    expect(request.messages.at(-2)).toEqual({ role: 'assistant', content: 'One moment.' })
    const context = (request.messages[0].content as { type: string; content?: string }[]).flatMap((p) => (p.type === 'text' && p.content ? [p.content] : []))
    expect(context.find((t) => t.startsWith('The carousels on the board now'))).toContain('"state":"drafted"')
    expect(context.at(-1)).toBe(carouselRequest(['Bold']))
    expect(request.messages.at(-1)?.content).toMatchObject([{ type: 'text', content: 'These look great.' }])
    // Only what the newest message asked for: nothing more.
    expect(rows(`SELECT count(*) AS n FROM glendy_task`)).toEqual([{ n: 1 }])
    expect((await boardChat()).messages.at(-1)?.parts).toEqual([{ type: 'text', text: 'Glad you like them!' }])
  })

  it(`runs at most six tasks at once and starts the rest as others end`, async () => {
    const titles = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
    fake.board = styled(titles)
    const turnId = await sent(carouselRequest(titles))
    const waves: number[] = []
    const ran = new TurnWorkflow({} as never, {} as never).run({ payload: { turnId, attempt: 1 } } as never, {
      ...steps(),
      sleep: async (name: string) => {
        if (!name.startsWith('tasks:')) return
        waves.push(started.length)
        // One draft ends per wait, so the queue moves up by one.
        const next = started.shift()
        if (next) await new CarouselWorkflow({} as never, {} as never).run({ payload: next } as never, steps() as never)
      },
    } as never)
    expect(await ran).toEqual({ status: 'done' })
    expect(waves.slice(0, 3)).toEqual([6, 6, 6])
    expect(runs).toHaveLength(8)
    expect(rows(`SELECT count(*) AS n FROM glendy_task WHERE status = 'done'`)).toEqual([{ n: 8 }])
  })

  it('saves a task once when the step that saves it runs again', async () => {
    const turnId = await sent()
    await startAnswer(turnId, 1)
    const turn = { turnId, attempt: 1, boardId: 'bd1', brandId: 'b1', userId: 'u1' }
    const call = { key: 'toolu_1', brief: 'A carousel.', style: null, aspect: '1:1' as const }
    await addCreateTasks(turn, [call])
    await addCreateTasks(turn, [call])
    expect(rows(`SELECT kind, status, input FROM glendy_task`)).toEqual([{ kind: 'create', status: 'queued', input: JSON.stringify({ brief: 'A carousel.', style: null, aspect: '1:1' }) }])
    expect(rows(`SELECT aspect, status FROM carousel`)).toEqual([{ aspect: '1:1', status: 'generating' }])
    // A stale attempt saves none.
    await addCreateTasks({ ...turn, attempt: 2 }, [{ ...call, key: 'toolu_2' }])
    expect(rows(`SELECT count(*) AS n FROM glendy_task`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 1 }])
  })

  it("fails the tasks that never got to draft with their carousels when the turn stops waiting, and each runs again on its own", async () => {
    const turnId = await sent()
    await startAnswer(turnId, 1)
    const turn = { turnId, attempt: 1, boardId: 'bd1', brandId: 'b1', userId: 'u1' }
    await addCreateTasks(turn, Array.from({ length: 7 }, (_, i) => ({ key: `toolu_${i}`, brief: 'A carousel.', style: null, aspect: null })))
    // Six claimed, none of whose drafts began (the start failed), and one still queued.
    await claimTasks(turnId, 1)
    await endTurn(turnId, 1)
    expect(rows(`SELECT k.status, k.error_code AS task, c.status AS carousel, c.error_code AS error FROM glendy_task k JOIN carousel c ON c.id = k.carousel_id`)).toEqual(
      Array.from({ length: 7 }, () => ({ status: 'failed', task: 'unknown', carousel: 'failed', error: 'unknown' })),
    )
    const [first] = rows(`SELECT id FROM glendy_task ORDER BY rowid LIMIT 1`) as { id: string }[]
    expect(await retryTask(dana, { boardId: 'bd1', taskId: first.id })).toMatchObject({ ok: true, task: { status: 'running', attempt: 2 } })
  })

  it("doesn't make a deleted carousel again when the step that saved its task runs again", async () => {
    const turnId = await sent()
    await startAnswer(turnId, 1)
    const turn = { turnId, attempt: 1, boardId: 'bd1', brandId: 'b1', userId: 'u1' }
    const call = { key: 'toolu_1', brief: 'A carousel.', style: null, aspect: null }
    await addCreateTasks(turn, [call])
    const [{ id }] = rows(`SELECT id FROM carousel`) as { id: string }[]
    expect(await deleteCarousel(dana, { carouselId: id })).toMatchObject({ ok: true })
    await addCreateTasks(turn, [call])
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 0 }])
    expect(rows(`SELECT status, carousel_id FROM glendy_task`)).toEqual([{ status: 'failed', carousel_id: null }])
  })

  it('starts a claimed task again when the step that claimed it runs again, until its draft begins', async () => {
    const turnId = await sent()
    await startAnswer(turnId, 1)
    const turn = { turnId, attempt: 1, boardId: 'bd1', brandId: 'b1', userId: 'u1' }
    await addCreateTasks(turn, [{ key: 'toolu_1', brief: 'A carousel.', style: null, aspect: null }])
    const first = await claimTasks(turnId, 1)
    // The claim was saved, but the step's result was lost: the rerun finds the task running, and starts it again.
    expect(await claimTasks(turnId, 1)).toEqual(first)
    expect(first.start).toHaveLength(1)
    await new CarouselWorkflow({} as never, {} as never).run({ payload: first.start[0] } as never, steps() as never)
    expect(await claimTasks(turnId, 1)).toEqual({ start: [], settled: true })
  })

  it('fails the turn when Glendy fails before starting a carousel, and Try again answers again as attempt 2', async () => {
    fake.boardFailAt = 1
    const turnId = await sent()
    expect(await runTurn(turnId)).toEqual({ status: 'failed', errorCode: 'script_failed' })
    expect(rows(`SELECT status, error_code FROM glendy_turn`)).toEqual([{ status: 'failed', error_code: 'script_failed' }])
    fake.boardFailAt = null
    expect(await retryTurn(dana, { boardId: 'bd1', turnId })).toMatchObject({ ok: true, turn: { status: 'queued', attempt: 2 } })
    expect(await runTurn(turnId, 2)).toEqual({ status: 'done' })
    expect(rows(`SELECT status FROM carousel`)).toEqual([{ status: 'draft' }])
  })

  it('keeps waiting for the carousels Glendy started when it fails after, and ends the turn done', async () => {
    fake.board = (turn) => (turn === 1 ? oneCarousel(turn) : {})
    fake.boardFailAt = 2
    const turnId = await sent()
    // While the turn waits for the carousel, the board no longer shows Glendy thinking.
    const waiting: unknown[] = []
    const base = steps()
    const sleep = (name: string) => (name.startsWith('tasks:') && waiting.push(...rows(`SELECT live FROM glendy_turn`)), base.sleep(name))
    expect(await new TurnWorkflow({} as never, {} as never).run({ payload: { turnId, attempt: 1 } } as never, { ...base, sleep } as never)).toEqual({ status: 'done' })
    expect(waiting[0]).toEqual({ live: null })
    expect(rows(`SELECT status, error_code FROM glendy_turn`)).toEqual([{ status: 'done', error_code: null }])
    expect(rows(`SELECT status FROM glendy_task`)).toEqual([{ status: 'done' }])
    // A turn that started a task never runs again.
    expect(await retryTurn(dana, { boardId: 'bd1', turnId })).toMatchObject({ ok: true, turn: { status: 'done', attempt: 1 } })
  })

  it("stops the board's turn when the board is deleted", async () => {
    const turnId = await sent()
    await deleteBoard(dana, { boardId: 'bd1' })
    expect(terminated).toEqual([`${turnId}-1`])
    expect(await runTurn(turnId)).toEqual({ status: 'skipped' })
  })

  it('ends the turn it stopped when the board delete fails after, so the board takes a message again', async () => {
    await sent()
    vi.spyOn(env.MEDIA, 'list').mockRejectedValueOnce(new Error('R2 is down'))
    await expect(deleteBoard(dana, { boardId: 'bd1' })).rejects.toThrow('R2 is down')
    expect(rows(`SELECT status, error_code FROM glendy_turn`)).toEqual([{ status: 'failed', error_code: 'cancelled' }])
    expect(await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID() })).toMatchObject({ ok: true })
  })
})

describe('tag and edit', () => {
  const tagged = (refs: { all?: boolean; carouselIds?: string[]; slideIds?: string[] }, text = 'Make the titles punchier') =>
    sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID(), text, refs })
  const sentTagged = async (carouselId: string) => {
    const result = await tagged({ carouselIds: [carouselId] })
    if (!result.ok) throw new Error(result.error)
    return result.turn.id
  }
  const boardChat = async () => {
    const read = await getBoardChat(dana, { boardId: 'bd1' })
    if (!read.ok) throw new Error(read.error)
    return read
  }
  /** A queued edit task on the carousel, saved by a turn on a tagged message, and claimed. */
  const editTask = async (carouselId: string) => {
    const turnId = await sentTagged(carouselId)
    await startAnswer(turnId, 1)
    await addTasks({ turnId, attempt: 1, boardId: 'bd1', brandId: 'b1', userId: 'u1' }, [{ key: 'toolu_e', kind: 'edit', input: { carouselId, brief: 'Punchier.' } }])
    const { start } = await claimTasks(turnId, 1)
    return { turnId, start }
  }

  it('resolves tags against the board when the message is sent: all is every drafted carousel, and an id not on the board is not_found', async () => {
    const a = await drafted()
    harness.current.sqlite.exec(`
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c-other', 'bd2', 'b1', 'u1', 'draft'), ('c-drafting', 'bd1', 'b1', 'u1', 'generating');
    `)
    expect(await tagged({ carouselIds: ['c-other'] })).toEqual({ ok: false, error: 'not_found' })
    expect(await tagged({ slideIds: ['sl_missing00'] })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM chat_message`)).toEqual([{ n: 1 }])
    expect(await tagged({ all: true, slideIds: [a.doc.slides[1].id] })).toMatchObject({ ok: true })
    expect(JSON.parse(String(rows(`SELECT refs FROM chat_message ORDER BY seq DESC LIMIT 1`)[0].refs))).toEqual({ carouselIds: [a.id], slideIds: [a.doc.slides[1].id], sourceIds: [] })
    expect((await boardChat()).messages.at(-1)).toMatchObject({ role: 'user', tags: ['Three things I learned', 'Three things I learned › Slide 2'] })
  })

  it("edits a tagged carousel in an edit task, whose change is one revision the creator undoes like their own, and the chat shows it", async () => {
    const a = await drafted()
    fake.board = (turn) =>
      turn === 1
        ? {
            calls: [
              { name: 'edit_carousel', input: { carouselId: a.id, brief: 'Punchier title.' } },
              { name: 'edit_carousel', input: { carouselId: 'c-nope', brief: 'Punchier title.' } },
            ],
          }
        : { say: 'On it.' }
    fake.edit = (turn) =>
      turn === 1
        ? { say: 'Punching it up.', calls: [{ name: 'apply_ops', input: { ops: [{ op: 'doc.setTitle', title: 'Three things. Go.' }] } }] }
        : { calls: [{ name: 'finish', input: { summary: 'A shorter title.' } }] }
    const turnId = await sentTagged(a.id)
    expect(await runTurn(turnId)).toEqual({ status: 'done' })

    // Glendy read the tag with the carousel's id, before the creator's words.
    const [request] = fake.boardRequests as DraftRequest[]
    expect(request.messages.at(-1)?.content).toMatchObject([{ type: 'text', content: `Tagged: carousel "Three things I learned" (id ${a.id})` }, { type: 'text', content: 'Make the titles punchier' }])
    expect(JSON.stringify(request.messages[0])).toContain(`\\"id\\":\\"${a.id}\\"`)
    // One edit task, for the carousel on the board; the unknown one got a failed result instead.
    const tasks = rows(`SELECT id, kind, status, carousel_id AS carousel FROM glendy_task WHERE kind = 'edit'`) as { id: string }[]
    expect(tasks).toEqual([{ id: expect.any(String), kind: 'edit', status: 'done', carousel: a.id }])
    const [task] = tasks
    // The edit read the carousel as it was, with its ids, and saved its change as the creator's, made by the agent.
    expect(JSON.stringify((fake.editRequests as DraftRequest[])[0].messages)).toContain(a.doc.slides[0].layers[0].id)
    expect(rows(`SELECT revision, actor_via AS via, actor_user_id AS user, task_id AS task, undoes FROM carousel_revision WHERE revision > 1`)).toEqual([
      { revision: 2, via: 'agent', user: 'u1', task: task.id, undoes: null },
    ])
    expect(await getCarousel(dana, { carouselId: a.id })).toMatchObject({ ok: true, carousel: { status: 'draft', revision: 2, title: 'Three things. Go.' } })

    const chat = await boardChat()
    expect(chat.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'step' && p.tool === 'edit_carousel' ? [`${p.label} [${p.status}]`] : [])))).toEqual([
      'Edited "Three things. Go." [done]',
      "Couldn't edit a carousel [failed]",
    ])
    expect(chat.messages.filter((m) => m.role === 'user').at(-1)?.tags).toEqual(['Three things. Go.'])
    // The editor's panel shows the newest task on the carousel: the edit.
    const panel = await carouselTask(a.id)
    expect(panel.task).toMatchObject({ id: task.id, kind: 'edit', status: 'done' })
    expect(panel.messages.flatMap((m) => m.parts.map(said))).toEqual(['Punchier title.', 'Punching it up.', 'Changed the carousel', 'A shorter title.'])

    // A rerun of the step that saved the change, after its results were lost, saves nothing twice.
    harness.current.sqlite.exec(`DELETE FROM glendy_task_message WHERE task_id = '${task.id}' AND seq >= 3; UPDATE glendy_task SET status = 'running' WHERE id = '${task.id}'`)
    const rerun = new CarouselWorkflow({} as never, {} as never).run({ payload: { taskId: task.id, carouselId: a.id, attempt: 1, kind: 'edit' } } as never, steps() as never)
    expect(await rerun).toEqual({ status: 'done' })
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 2 }])

    // The creator's Undo steps back through Glendy's change.
    expect(await undoCarousel(dana, { carouselId: a.id })).toMatchObject({ ok: true, revision: 3, doc: { title: 'Three things I learned' } })
    expect(rows(`SELECT actor_via AS via, undoes FROM carousel_revision WHERE revision = 3`)).toEqual([{ via: 'web', undoes: 2 }])
  })

  it("makes versions of a tagged slide in a vary task, as unselected alternates in its slot, each change one agent revision, and the chat shows it", async () => {
    const a = await drafted()
    const slide = a.doc.slides[1]
    fake.board = (turn) =>
      turn === 1
        ? {
            calls: [
              { name: 'vary_slide', input: { carouselId: a.id, slideId: slide.id, count: 2, brief: 'Bolder.' } },
              { name: 'vary_slide', input: { carouselId: a.id, slideId: 'sl_missing00', count: 2, brief: 'Bolder.' } },
            ],
          }
        : { say: 'On it.' }
    const copy = () => ({ ...slide, id: `sl_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`, layers: slide.layers.map((l) => ({ ...l, id: `ly_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}` })) })
    fake.edit = (turn) =>
      turn === 1
        ? { calls: [{ name: 'apply_ops', input: { ops: [copy(), copy()].map((s) => ({ op: 'slide.addAlternate', slideId: slide.id, slide: s })) } }] }
        : { calls: [{ name: 'finish', input: { summary: 'Two bolder takes.' } }] }
    const result = await tagged({ slideIds: [slide.id] }, 'Give me 2 versions of this')
    if (!result.ok) throw new Error(result.error)
    expect(await runTurn(result.turn.id)).toEqual({ status: 'done' })

    const tasks = rows(`SELECT id, kind, status, carousel_id AS carousel, input FROM glendy_task WHERE kind = 'vary'`) as { id: string }[]
    expect(tasks).toEqual([{ id: expect.any(String), kind: 'vary', status: 'done', carousel: a.id, input: JSON.stringify({ carouselId: a.id, slideId: slide.id, count: 2, brief: 'Bolder.' }) }])
    // The task's brief names the slide by place and id, and asks for exactly that many alternates.
    // The task reads the board's sources first, then the brief.
    const first = (fake.editRequests as DraftRequest[])[0].messages[0].content as { content?: string }[]
    expect(first[0].content).toMatch(/^The board has 1 source\./)
    const brief = first.find((p) => p.content?.startsWith('Make '))
    expect(brief?.content).toMatch(new RegExp(`^Make 2 new versions of slide 2 of "Three things I learned" \\(slide id ${slide.id}\\): Bolder\\.`))
    const [slot] = rows(`SELECT slot_id AS slot FROM carousel_slide WHERE id = '${slide.id}'`) as { slot: string }[]
    expect(rows(`SELECT slot_id AS slot, selected FROM carousel_slide WHERE carousel_id = '${a.id}' AND selected = 0`)).toEqual([
      { slot: slot.slot, selected: 0 },
      { slot: slot.slot, selected: 0 },
    ])
    expect(rows(`SELECT actor_via AS via, task_id AS task FROM carousel_revision WHERE revision > 1`)).toEqual([{ via: 'agent', task: tasks[0].id }])

    const chat = await boardChat()
    expect(chat.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'step' && p.tool === 'vary_slide' ? [`${p.label} [${p.status}]`] : [])))).toEqual([
      'Made 2 versions of slide 2 of "Three things I learned" [done]',
      "Couldn't make 2 versions of a slide [failed]",
    ])
  })

  it('saves an edit task once when the step that saves it runs again, makes no carousel, and runs it under the task, not the carousel', async () => {
    const a = await drafted()
    const turnId = await sentTagged(a.id)
    await startAnswer(turnId, 1)
    const turn = { turnId, attempt: 1, boardId: 'bd1', brandId: 'b1', userId: 'u1' }
    const call = { key: 'toolu_e', kind: 'edit' as const, input: { carouselId: a.id, brief: 'Punchier.' } }
    await addTasks(turn, [call])
    await addTasks(turn, [call])
    expect(rows(`SELECT kind, status, carousel_id AS carousel, input FROM glendy_task WHERE kind = 'edit'`)).toEqual([
      { kind: 'edit', status: 'queued', carousel: a.id, input: JSON.stringify({ carouselId: a.id, brief: 'Punchier.' }) },
    ])
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 1 }])
    const { start } = await claimTasks(turnId, 1)
    expect(start).toEqual([{ taskId: expect.any(String), carouselId: a.id, attempt: 1, kind: 'edit' }])
    await startTasks(start)
    // Not `${a.id}-1`, the carousel's draft.
    expect(runs).toEqual([`${start[0].taskId}-1`])
  })

  it("applies an edit task's ops on top of the creator's edit that landed first, losing neither, and once for a repeated batch", async () => {
    const a = await drafted()
    const { start } = await editTask(a.id)
    const { taskId } = start[0]
    const [slide] = a.doc.slides
    const layer = slide.layers[0]
    // The creator's edit lands while Glendy's is about to: Glendy's write loses the race, reloads and applies again.
    const { db } = harness.current
    const batch = db.batch.bind(db)
    let raced = false
    vi.spyOn(db, 'batch').mockImplementation((async (queries: Parameters<typeof db.batch>[0]) => {
      if (!raced && /insert into "carousel_revision"/.test((queries[0] as unknown as { toSQL: () => { sql: string } }).toSQL().sql)) {
        raced = true
        expect(await applyCarouselOps(dana, { carouselId: a.id, batchId: crypto.randomUUID(), ops: [{ op: 'layer.update', slideId: slide.id, layerId: layer.id, patch: { opacity: 0.5 } }] })).toMatchObject({ ok: true, revision: 2 })
      }
      return batch(queries)
    }) as never)
    const edit = { carouselId: a.id, taskId, batchId: 'edit-batch-1', ops: [{ op: 'doc.setTitle' as const, title: 'Agent title' }] }
    expect(await applyAgentOps(edit)).toMatchObject({ ok: true, revision: 3 })
    expect(raced).toBe(true)
    const now = await getCarousel(dana, { carouselId: a.id })
    expect(now.ok && now.doc).toMatchObject({ title: 'Agent title', slides: [{ layers: [{ id: layer.id, opacity: 0.5 }, expect.anything()] }, expect.anything()] })
    expect(rows(`SELECT revision, actor_via AS via, task_id AS task FROM carousel_revision WHERE revision > 1 ORDER BY revision`)).toEqual([
      { revision: 2, via: 'web', task: null },
      { revision: 3, via: 'agent', task: taskId },
    ])
    expect(await applyAgentOps(edit)).toMatchObject({ ok: true, revision: 3 })
    expect(rows(`SELECT count(*) AS n FROM carousel_revision`)).toEqual([{ n: 3 }])
  })
})

describe('captureFrame', () => {
  it('puts a frame on a slide with no photo as a full-bleed image layer at the back, reusing the stored frame, as one revision', async () => {
    const { id, doc } = await drafted()
    // 7010 ms is in the frame that starts at 7000 ms, which the draft viewed.
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[0].id, timeMs: 7010 })
    if (!result.ok) throw new Error(result.error)
    expect(result.timeMs).toBe(7000)
    expect(result.doc.slides[0].layers.length).toBe(doc.slides[0].layers.length + 1)
    expect(result.doc.slides[0].layers[0]).toMatchObject({ type: 'image', x: 0, y: 0, w: 1, h: 1.25, photoId: result.photoId, crop: { zoom: 1, cx: 0.5, cy: 0.5 } })
    expect(fake.cuts).toEqual([[7000]])
    expect(rows(`SELECT revision, actor_via, json_array_length(ops) AS ops FROM carousel_revision ORDER BY revision`)).toEqual([
      { revision: 1, actor_via: 'system', ops: 0 },
      { revision: 2, actor_via: 'web', ops: 1 },
    ])
  })

  it('cuts a new moment once and serves it only to the owner', async () => {
    const { id, doc } = await drafted()
    const result = await captureFrame(dana, { carouselId: id, slideId: doc.slides[1].id, timeMs: 5000 })
    if (!result.ok) throw new Error(result.error)
    expect(fake.cuts).toEqual([[7000], [5000]])
    expect(result.timeMs).toBe(5000)
    // Another moment on the same slide replaces the photo in its layer rather than adding one.
    const again = await captureFrame(dana, { carouselId: id, slideId: doc.slides[1].id, timeMs: 7010 })
    if (!again.ok) throw new Error(again.error)
    expect(again.doc.slides[1].layers.filter((l) => l.type === 'image')).toEqual([expect.objectContaining({ photoId: again.photoId })])
    expect(again.photoId).not.toBe(result.photoId)
    expect(await boardPhotoKey(dana, { boardId: 'bd1', photoId: result.photoId })).toEqual({
      ok: true,
      key: `brands/b1/boards/bd1/photos/${result.photoId}.jpg`,
      contentType: 'image/jpeg',
    })
    expect(await boardPhotoKey(eve, { boardId: 'bd1', photoId: result.photoId })).toEqual({ ok: false, error: 'not_found' })
  })

  it('refuses a moment outside the video, a missing slide, a carousel still generating and someone else’s', async () => {
    const { id, doc } = await drafted()
    const slideId = doc.slides[0].id
    expect(await captureFrame(dana, { carouselId: id, slideId, timeMs: 10_000 })).toEqual({ ok: false, error: 'out_of_range' })
    expect(await captureFrame(dana, { carouselId: id, slideId, timeMs: -1 })).toEqual({ ok: false, error: 'out_of_range' })
    expect(await captureFrame(dana, { carouselId: id, slideId: 'sl_missing01', timeMs: 0 })).toEqual({ ok: false, error: 'not_found' })
    expect(await captureFrame(eve, { carouselId: id, slideId, timeMs: 0 })).toEqual({ ok: false, error: 'not_found' })
    const generating = await generated()
    expect(await captureFrame(dana, { carouselId: generating, slideId, timeMs: 0 })).toEqual({ ok: false, error: 'not_draft' })
  })

  it('reports frame_failed when the cut fails', async () => {
    const { id, doc } = await drafted()
    fake.failCut = true
    expect(await captureFrame(dana, { carouselId: id, slideId: doc.slides[0].id, timeMs: 5000 })).toEqual({ ok: false, error: 'frame_failed' })
  })
})

describe("a turn's wait for its source", () => {
  // Board bd2's post, p2, was never processed.
  const sentOn2 = async () => {
    const result = await sendMessage(dana, { boardId: 'bd2', messageId: crypto.randomUUID() })
    if (!result.ok) throw new Error('no turn')
    return { turnId: result.turn.id }
  }
  const processedAs = (status: string, mediaType = 'video', errorCode: string | null = null) => () => {
    harness.current.sqlite.exec(`
      UPDATE post SET process_status = '${status}', media_type = '${mediaType}', process_error_code = ${errorCode ? `'${errorCode}'` : 'NULL'} WHERE id = 'p2';
      INSERT OR IGNORE INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, duration_ms, fps, source) VALUES
        ('v2', 'p2', 'video', 0, 'accounts/a1/posts/p2/source/video-0.mp4', 'video/mp4', 2048, 10000, 30, 'apify');`)
  }
  const chat = async () => {
    const read = await getBoardChat(dana, { boardId: 'bd2' })
    if (!read.ok) throw new Error(read.error)
    return read.messages.flatMap((m) => m.parts.map((p) => (p.type === 'step' ? `${p.label} [${p.status}]${p.source ? ` ${p.source.status}${p.source.errorCode ? ` ${p.source.errorCode}` : ''}` : ''}` : p.text)))
  }

  it("has the post processed, shows it as Glendy's first step while it checks on it every 10 seconds, then answers once it is ready", async () => {
    const { turnId } = await sentOn2()
    const during: string[][] = []
    whileWaiting = async () => {
      harness.current.sqlite.exec(`UPDATE post SET process_status = 'transcribing' WHERE id = 'p2'`)
      during.push(await chat())
      whileWaiting = processedAs('ready')
    }
    expect(await runTurn(turnId)).toEqual({ status: 'done' })
    expect(processed).toEqual(['p2-1'])
    expect(during).toEqual([['Turn this video into an Instagram carousel.', "Processing @dana.cooks's video [running] transcribing"]])
    expect(await chat()).toEqual(['Turn this video into an Instagram carousel.', "Processed @dana.cooks's video [done] ready", 'Drafted a carousel [done]', 'On it.'])
    expect(rows(`SELECT status, live FROM glendy_turn`)).toEqual([{ status: 'done', live: null }])
    expect(rows(`SELECT board_id, status FROM carousel`)).toEqual([{ board_id: 'bd2', status: 'draft' }])
    expect(rows(`SELECT board_id, time_ms FROM photo`)).toEqual([{ board_id: 'bd2', time_ms: 7000 }])
  })

  it("fails the turn with the post's error, shown on the step, before Glendy starts a carousel, and Try again processes the post again", async () => {
    const { turnId } = await sentOn2()
    whileWaiting = processedAs('failed', 'video', 'post_unavailable')
    expect(await runTurn(turnId)).toEqual({ status: 'failed', errorCode: 'post_unavailable' })
    expect(rows(`SELECT count(*) AS n FROM carousel`)).toEqual([{ n: 0 }])
    expect(rows(`SELECT status, error_code FROM glendy_turn`)).toEqual([{ status: 'failed', error_code: 'post_unavailable' }])
    expect(await chat()).toEqual(['Turn this video into an Instagram carousel.', "Couldn't process @dana.cooks's video [failed] failed post_unavailable"])
    expect(runs).toEqual([])

    expect(await retryTurn(dana, { boardId: 'bd2', turnId })).toMatchObject({ ok: true, turn: { status: 'queued', attempt: 2 } })
    // The failed attempt's step goes; the new one shows the post's first stage again until it is processed.
    expect(await chat()).toEqual(['Turn this video into an Instagram carousel.'])
    whileWaiting = processedAs('ready')
    expect(await runTurn(turnId, 2)).toEqual({ status: 'done' })
    expect(processed).toEqual(['p2-1', 'p2-2'])
    expect(rows(`SELECT status FROM carousel`)).toEqual([{ status: 'draft' }])
  })

  it('processes every source as its own step, and Glendy and the draft read each under its own header', async () => {
    harness.current.sqlite.exec(`INSERT INTO board_source (id, board_id, kind, post_id, added_by_user_id, created_at)
      SELECT 'bd2-s2', 'bd2', 'post', 'p1', 'u1', created_at + 1 FROM board_source WHERE id = 'bd2-s'`)
    const { turnId } = await sentOn2()
    whileWaiting = processedAs('ready')
    expect(await runTurn(turnId)).toEqual({ status: 'done' })
    expect(processed).toEqual(['p2-1'])
    expect(await chat()).toEqual([
      'Turn these videos into an Instagram carousel.',
      "Processed @dana.cooks's video [done] ready",
      "Processed @dana.cooks's video [done] ready",
      'Drafted a carousel [done]',
      'On it.',
    ])
    const headers = (request: unknown) => JSON.stringify(request).match(/Source \d of \d/g)
    expect(headers((fake.boardRequests as DraftRequest[])[0].messages[0])).toEqual(['Source 1 of 2', 'Source 2 of 2'])
    const [carousel] = rows(`SELECT id FROM carousel`) as { id: string }[]
    await drainDrafts()
    expect(headers((fake.requests as DraftRequest[])[0].messages[0])).toEqual(['Source 1 of 2', 'Source 2 of 2'])
    expect(rows(`SELECT status FROM carousel WHERE id = '${carousel.id}'`)).toEqual([{ status: 'draft' }])
  })

  it('processes a video added to the board after its first turn on the next send, and Glendy reads it from then on', async () => {
    harness.current.sqlite.exec(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0)`)
    const first = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID() })
    if (!first.ok) throw new Error(first.error)
    expect(await runTurn(first.turn.id)).toEqual({ status: 'done' })
    expect(await addSources(dana, { boardId: 'bd1', postIds: ['p2'] })).toMatchObject({ ok: true, board: { sources: [{ status: 'ready' }, { status: 'queued' }] } })
    // Adding only saves it, and the board shows it as waiting for the next message.
    expect(processed).toEqual([])
    const unsent = async () => {
      const [b, c] = await Promise.all([getBoard(dana, { boardId: 'bd1' }), getBoardChat(dana, { boardId: 'bd1' })])
      if (!b.ok || !c.ok) throw new Error('not found')
      return unsentSources(b.board.sources, c.turns).map((s) => s.post.id)
    }
    expect(await unsent()).toEqual(['p2'])

    const next = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID(), text: 'One more, from both videos.' })
    if (!next.ok) throw new Error(next.error)
    expect(await unsent()).toEqual([])
    whileWaiting = processedAs('ready')
    expect(await runTurn(next.turn.id)).toEqual({ status: 'done' })
    expect(processed).toEqual(['p2-1'])
    expect(await unsent()).toEqual([])
    const read = await getBoardChat(dana, { boardId: 'bd1' })
    if (!read.ok) throw new Error(read.error)
    const steps = read.messages.slice(-4).flatMap((m) => m.parts.flatMap((p) => (p.type === 'step' && p.source ? [`${p.label} [${p.status}]`] : [])))
    expect(steps).toEqual(["Processed @dana.cooks's video [done]", "Processed @dana.cooks's video [done]"])
    const headers = (request: unknown) => JSON.stringify(request).match(/Source \d of \d/g)
    expect(headers((fake.boardRequests as DraftRequest[]).at(-1)!.messages[0])).toEqual(['Source 1 of 2', 'Source 2 of 2'])
  })

  it('fails not_a_video when the post turns out to be a slideshow', async () => {
    const { turnId } = await sentOn2()
    whileWaiting = processedAs('ready', 'carousel')
    expect(await runTurn(turnId)).toEqual({ status: 'failed', errorCode: 'not_a_video' })
  })

  it('answers at once for a post another board already had processed', async () => {
    const result = await sendMessage(dana, { boardId: 'bd1', messageId: crypto.randomUUID() })
    if (!result.ok) throw new Error(result.error)
    whileWaiting = () => {
      throw new Error('a ready post needs no wait')
    }
    expect(await runTurn(result.turn.id)).toEqual({ status: 'done' })
    expect(processed).toEqual([])
  })

  it('refuses a second message while a turn is under way, and starts one turn for a repeated send', async () => {
    const messageId = crypto.randomUUID()
    const [a, b] = await Promise.all([sendMessage(dana, { boardId: 'bd2', messageId }), sendMessage(dana, { boardId: 'bd2', messageId })])
    expect(a).toMatchObject({ ok: true, turn: { status: 'queued' } })
    expect(b).toEqual(a)
    expect(turnRuns).toEqual([`${a.ok && a.turn.id}-1`])
    expect(await sendMessage(dana, { boardId: 'bd2', messageId: crypto.randomUUID() })).toEqual({ ok: false, error: 'busy' })
    // A message id of another board's never reaches its turn, and another user's board is not found.
    expect(await sendMessage(dana, { boardId: 'bd1', messageId })).toEqual({ ok: false, error: 'not_found' })
    expect(await sendMessage(eve, { boardId: 'bd1', messageId: crypto.randomUUID() })).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`SELECT count(*) AS n FROM chat_message`)).toEqual([{ n: 1 }])
  })
})

describe('framePhotos', () => {
  const photoKeys = () => [...bucket.keys()].filter((k) => k.includes('/photos/'))

  it('converges on one row and one file when two callers cut the same moment at once', async () => {
    const source = { boardId: 'bd1', brandId: 'b1', sourceId: 'bd1-s', assetId: 'v1', sourceKey: 'accounts/a1/posts/p1/source/video-0.mp4' }
    const [a, b] = await Promise.all([framePhotos(source, [5000]), framePhotos(source, [5000])])
    expect(fake.cuts).toEqual([[5000], [5000]])
    expect(a.get(5000)).toBe(b.get(5000))
    expect(rows(`SELECT count(*) AS n FROM photo`)).toEqual([{ n: 1 }])
    expect(photoKeys()).toEqual([`brands/b1/boards/bd1/photos/${a.get(5000)}.jpg`])
  })

  it('leaves no file behind when the board is deleted while the frame is cut', async () => {
    harness.current.sqlite.exec(`DELETE FROM board`)
    await expect(framePhotos({ boardId: 'bd1', brandId: 'b1', sourceId: 'bd1-s', assetId: 'v1', sourceKey: 'accounts/a1/posts/p1/source/video-0.mp4' }, [5000])).rejects.toThrow()
    expect(photoKeys()).toEqual([])
  })
})
