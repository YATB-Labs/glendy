import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StreamChunk } from '@tanstack/ai'
import type { ConversationMessageView } from '#/lib/carousel'
import { boardSql, migratedDrizzle } from '#/server/db/test-db'
import type { LiveReply, StoredMessage, StoredModelMessage } from './chat'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { appendTurnMessage, forModel, messageViews, nextSeq, note, serverMessage, setTurnLive, turnMessages } = await import('./chat')
const { attemptRunning } = await import('./carousels')
const { getBoardChat } = await import('./turns')
const { watchAnswer } = await import('./draft-agent')
const { carousel } = await import('#/server/db/schema')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
/** Turn t1's creator message, at seq 0. */
const open = (request: string) =>
  harness.current.sqlite.exec(`
    INSERT INTO chat_message (id, board_id, seq, role, content, turn_id) VALUES ('m0', 'bd1', 0, 'user', '${JSON.stringify([{ role: 'user', content: [{ type: 'text', content: request }] }])}', 't1');
    INSERT INTO glendy_turn (id, board_id, trigger_message_id, status) VALUES ('t1', 'bd1', 'm0', 'running');`)
/** The draft's writes to its turn, as draft attempt `attempt` of c1 makes them. */
const running = (attempt: number) => harness.current.db.select({ id: carousel.id }).from(carousel).where(attemptRunning('c1', attempt))
const append = (attempt: number, message: StoredMessage) => appendTurnMessage({ boardId: 'bd1', turnId: 't1' }, running(attempt), message)
const setLive = (attempt: number, live: LiveReply | null) => setTurnLive('t1', running(attempt), live)

const call = (id: string, name: string, input: object) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(input) } })
const result = (id: string, text: string, error = false): StoredModelMessage => ({ role: 'tool', toolCallId: id, content: [{ type: 'text', content: text }], ...(error && { error: text }) })
const turns: StoredMessage[] = [
  {
    seq: 1,
    role: 'assistant',
    content: [
      {
        role: 'assistant',
        content: 'Bold type on black, like your references.',
        toolCalls: [
          call('toolu_s', 'list_styles', {}),
          call('toolu_g', 'get_style', { styleId: 's1' }),
          call('toolu_x', 'get_style', { styleId: 'gone' }),
          call('toolu_1', 'set_outline', { title: 'T', look: {}, slides: [{ idea: 'Hook', needsPerson: true }, { idea: 'End', needsPerson: false }] }),
        ],
      },
    ],
  },
  {
    seq: 2,
    role: 'user',
    content: [
      result('toolu_s', 'The creator\'s styles, newest first: […]'),
      { ...result('toolu_g', 'The style "Bold".'), metadata: { styleTitle: 'Bold' } },
      result('toolu_x', 'There is no style with the id gone.', true),
      result('toolu_1', 'Saved.'),
    ],
  },
  {
    seq: 3,
    role: 'assistant',
    content: [
      {
        role: 'assistant',
        content: null,
        thinking: [{ content: '', signature: 'sig' }],
        toolCalls: [call('toolu_2', 'write_slide', { index: 0, layers: [] }), call('toolu_3', 'render_slide', { index: 0 }), call('toolu_4', 'render_slide', { index: 7 })],
      },
    ],
  },
  {
    seq: 4,
    role: 'user',
    content: [
      result('toolu_2', 'Saved slide 1.'),
      { role: 'tool', toolCallId: 'toolu_3', content: [{ type: 'image', source: { type: 'r2', key: 'k', mimeType: 'image/jpeg' } }] },
      result('toolu_4', 'There is no slide 8.', true),
      note('5 turns left. Finish the slides you have and call finish.'),
    ],
  },
  {
    seq: 5,
    role: 'assistant',
    content: [
      {
        role: 'assistant',
        content: null,
        toolCalls: [
          call('toolu_5', 'write_slide', { index: 0, note: 'headline overflowed', layers: [] }),
          call('toolu_6', 'view_frame', { source: 1, ms: 12_500 }),
          call('toolu_7', 'move_slide', { from: 1, to: 0 }),
          call('toolu_8', 'delete_slide', { index: 1 }),
          call('toolu_9', 'finish', { summary: 'Two slides, hook first.' }),
        ],
      },
    ],
  },
]

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks');
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 3000);
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status, attempt) VALUES ('c1', 'bd1', 'b1', 'u1', 'generating', 2);
  `)
})

describe("a turn's messages", () => {
  const stored = async () => (await turnMessages('t1')).map(({ createdAt: _createdAt, refs: _refs, ...m }) => m)
  it('start with the creator\'s message and append each message once, only while the draft attempt runs', async () => {
    open('Turn this video into a carousel.')
    for (const message of turns.slice(0, 2)) await append(2, message)
    // A write at a seq another write holds keeps the first, and says it kept nothing.
    expect(await append(2, { ...turns[1], content: [{ role: 'user', content: 'a second answer' }] })).toBe(false)
    expect(await stored()).toEqual([
      { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: 'Turn this video into a carousel.' }] }] },
      ...turns.slice(0, 2),
    ])
    // A stale attempt writes nothing.
    expect(await append(1, turns[2])).toBe(false)
    expect(await stored()).toHaveLength(3)
    expect(await nextSeq('bd1')).toBe(3)
  })

  it("keeps the server's steps from the model, which reads the creator's message first", async () => {
    open('Go.')
    await append(2, { seq: 1, role: 'assistant', content: [serverMessage({ role: 'assistant', content: null, toolCalls: [call('process-1', 'process_source', { sourceId: 'bd1-s' })] })] })
    await append(2, { seq: 2, role: 'user', content: [serverMessage(result('process-1', 'Ready.'))] })
    await append(2, { ...turns[0], seq: 3 })
    expect(forModel(await stored()).map((m) => m.seq)).toEqual([0, 3])
  })

  it('go with the board', async () => {
    open('Go.')
    expect(rows(`SELECT count(*) AS n FROM chat_message`)).toEqual([{ n: 1 }])
    harness.current.sqlite.exec(`DELETE FROM board`)
    expect(rows(`SELECT (SELECT count(*) FROM chat_message) + (SELECT count(*) FROM glendy_turn) AS n`)).toEqual([{ n: 0 }])
  })
})

describe('reading the board chat', () => {
  beforeEach(async () => {
    open('Turn this video into a carousel in my style, Bold.')
    for (const message of turns) await append(2, message)
  })

  it('shows no live reply of a turn that ended, and a call of it with no result as failed', async () => {
    await append(2, { seq: turns.length + 1, role: 'assistant', content: [{ role: 'assistant', content: '', toolCalls: [call('cut', 'write_slide', { index: 1 })] }] })
    const live: LiveReply = { seq: 99, thinking: true, parts: [], status: {} }
    await setLive(2, live)
    const steps = async () => {
      const chat = await getBoardChat(dana, { boardId: 'bd1' })
      if (!chat.ok) throw new Error(chat.error)
      return [chat.messages.at(-1)?.thinking, chat.messages.flatMap((m) => m.parts).at(-1)]
    }
    expect(await steps()).toEqual([true, expect.objectContaining({ id: 'cut', status: 'queued' })])
    harness.current.sqlite.exec(`UPDATE glendy_turn SET status = 'failed'`)
    expect(await steps()).toEqual([undefined, expect.objectContaining({ id: 'cut', status: 'failed' })])
  })

  it("shows the board's chat and turns to its owner only", async () => {
    expect(await getBoardChat(dana, { boardId: 'bd1' })).toMatchObject({
      ok: true,
      turns: [{ id: 't1', status: 'running', attempt: 1, errorCode: null, createdAt: expect.any(Date), finishedAt: null }],
      tasks: [],
    })
    expect(await getBoardChat(eve, { boardId: 'bd1' })).toEqual({ ok: false, error: 'not_found' })
  })

  it("shows the request, then Glendy's words and every tool call as a step in order, with the style it read and none of Glendy's notes to the model", async () => {
    const result = await getBoardChat(dana, { boardId: 'bd1' })
    if (!result.ok) throw new Error(result.error)
    const step = (id: string, tool: string, label: string, status = 'done', detail: string | null = null) => ({ type: 'step', id, tool, label, status, detail })
    expect(result.messages.map(({ seq, role, parts }) => ({ seq, role, parts }))).toEqual([
      { seq: 0, role: 'user', parts: [{ type: 'text', text: 'Turn this video into a carousel in my style, Bold.' }] },
      {
        seq: 1,
        role: 'assistant',
        parts: [
          { type: 'text', text: 'Bold type on black, like your references.' },
          step('toolu_s', 'list_styles', 'Looked at your styles'),
          step('toolu_g', 'get_style', 'Read your style: Bold'),
          step('toolu_x', 'get_style', "Couldn't find that style", 'failed'),
          step('toolu_1', 'set_outline', 'Wrote the outline: 2 slides'),
        ],
      },
      {
        seq: 3,
        role: 'assistant',
        parts: [step('toolu_2', 'write_slide', 'Wrote slide 1'), step('toolu_3', 'render_slide', 'Checked slide 1'), step('toolu_4', 'render_slide', "Couldn't check slide 8", 'failed')],
      },
      {
        seq: 5,
        role: 'assistant',
        parts: [
          // No results yet: each call waits its turn.
          step('toolu_5', 'write_slide', 'Fixing slide 1', 'queued', 'headline overflowed'),
          step('toolu_6', 'view_frame', 'Looking closer at 0:13 in your video', 'queued'),
          step('toolu_7', 'move_slide', 'Moving slide 2 to 1', 'queued'),
          step('toolu_8', 'delete_slide', 'Removing slide 2', 'queued'),
          { type: 'text', text: 'Two slides, hook first.' },
        ],
      },
    ])
  })

  it('shows text and calls in the order the model wrote them', () => {
    const at = new Date(0)
    const views = messageViews([
      {
        seq: 1,
        role: 'assistant',
        createdAt: at,
        content: [
          {
            role: 'assistant',
            content: 'Outline first.Now the hook.',
            toolCalls: [call('o', 'set_outline', { slides: [{}] }), call('w', 'write_slide', { index: 0, note: null })],
            blockOrder: [{ type: 'text', length: 14 }, { type: 'tool-call', id: 'o' }, { type: 'text', length: 13 }, { type: 'tool-call', id: 'w' }],
          } as StoredModelMessage,
        ],
      },
    ])
    expect(views.flatMap((v) => v.parts.map((p) => (p.type === 'text' ? p.text : p.label)))).toEqual(['Outline first.', 'Writing the outline', 'Now the hook.', 'Writing slide 1'])
  })

  it("revises an outline only within its turn: the board's next turn writes its own", () => {
    const at = new Date(0)
    const outline = (seq: number, turnId: string, id: string) => ({
      seq,
      role: 'assistant' as const,
      createdAt: at,
      turnId,
      content: [{ role: 'assistant', content: '', toolCalls: [call(id, 'set_outline', { slides: [{}] })] } as StoredModelMessage],
    })
    const views = messageViews([outline(1, 't1', 'a'), outline(2, 't1', 'b'), outline(3, 't2', 'c')])
    expect(views.flatMap((v) => v.parts.map((p) => (p.type === 'text' ? p.text : p.label)))).toEqual(['Writing the outline', 'Revising the outline', 'Writing the outline'])
  })
})

describe("Glendy's live reply", () => {
  const chunk = (c: object) => c as StreamChunk
  /** Feeds `chunks` to a watcher and returns every reply it saved. */
  const watched = async (chunks: object[]) => {
    const saved: LiveReply[] = []
    const watcher = watchAnswer(3, '4:5', { live: async (live) => void saved.push(live), building: async () => {} }, 0)
    for (const c of chunks) {
      watcher.onChunk(chunk(c))
      // Lets each save land, so none is replaced by a newer one while it waits.
      await watcher.done()
    }
    return saved
  }
  const args = JSON.stringify({ index: 2, note: 'headline overflowed', layers: [{ name: 'Background' }] })

  it('grows from the stream: thinking, then the text, each call as its input streams and once written, and thinking again', async () => {
    const saved = await watched([
      { type: 'RUN_STARTED' },
      { type: 'REASONING_START', messageId: 'r' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'Fixing ' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'the hook.' },
      { type: 'TOOL_CALL_START', toolCallId: 'w', toolCallName: 'write_slide' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'w', delta: args.slice(0, 12) },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'w', delta: args.slice(12, 40) },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'w', delta: args.slice(40) },
      { type: 'TOOL_CALL_END', toolCallId: 'w' },
      { type: 'REASONING_START', messageId: 'r2' },
    ])
    const shown = (live: LiveReply) => messageViews([], live).flatMap((v) => [...v.parts.map((p) => (p.type === 'text' ? p.text : `${p.label} [${p.status}]${p.detail ? ` ${p.detail}` : ''}`)), ...(v.thinking ? ['thinking'] : [])])
    expect(saved.map(shown)).toEqual([
      ['thinking'],
      ['Fixing'],
      ['Fixing the hook.'],
      ['Fixing the hook.', 'Writing a slide [writing]'],
      ['Fixing the hook.', 'Writing slide 3 [writing]'],
      ['Fixing the hook.', 'Fixing slide 3 [writing] headline overflowed'],
      ['Fixing the hook.', 'Fixing slide 3 [queued] headline overflowed'],
      ['Fixing the hook.', 'Fixing slide 3 [queued] headline overflowed', 'thinking'],
    ])
    expect(saved.every((live) => live.seq === 3)).toBe(true)
  })

  it('takes the whole input from the end of a call that streamed none', async () => {
    const [last] = (await watched([{ type: 'TOOL_CALL_START', toolCallId: 'r', toolCallName: 'render_slide' }, { type: 'TOOL_CALL_END', toolCallId: 'r', input: { index: 0 } }])).slice(-1)
    expect(last.parts).toEqual([{ type: 'call', id: 'r', name: 'render_slide', facts: { index: 0 } }])
  })

  describe('saved on the turn', () => {
    const liveNow = () => JSON.parse(String(rows(`SELECT live FROM glendy_turn`)[0].live)) as LiveReply | null
    const lines = (messages: ConversationMessageView[]) =>
      messages.flatMap((m) => [...m.parts.map((p) => `${m.seq} ${p.type === 'text' ? p.text : `${p.label} [${p.status}]`}`), ...(m.thinking ? [`${m.seq} thinking`] : [])])
    const read = async () => {
      const result = await getBoardChat(dana, { boardId: 'bd1' })
      if (!result.ok) throw new Error(result.error)
      return lines(result.messages)
    }
    const answer: StoredMessage = { seq: 1, role: 'assistant', content: [{ role: 'assistant', content: 'On it.', toolCalls: [call('a', 'render_slide', { index: 0 }), call('b', 'render_carousel', {})] }] }

    beforeEach(() => open('Make it.'))

    it('shows last while it streams, then as the saved answer with each call as the Workflow runs it, and goes when the results are saved', async () => {
      await setLive(2, { seq: 1, thinking: true, parts: [], status: {} })
      expect(await read()).toEqual(['0 Make it.', '1 thinking'])
      const streaming: LiveReply = { seq: 1, thinking: false, parts: [{ type: 'text', text: 'On it.' }, { type: 'call', id: 'a', name: 'render_slide', facts: { index: 0 } }], status: { a: 'writing' } }
      await setLive(2, streaming)
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checking slide 1 [writing]'])

      // Saving the answer clears the live reply: its calls wait their turn, once each.
      await append(2, answer)
      expect(liveNow()).toBeNull()
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checking slide 1 [queued]', '1 Looking at the whole carousel [queued]'])
      // The Workflow marks each call as it runs it; a stale live reply with parts never shows them again.
      await setLive(2, { ...streaming, status: { a: 'done', b: 'running' } })
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checked slide 1 [done]', '1 Looking at the whole carousel [running]'])

      await append(2, { seq: 2, role: 'user', content: [{ role: 'tool', toolCallId: 'a', content: 'Slide 0.' }, { role: 'tool', toolCallId: 'b', content: 'Failed.', error: 'Failed.' }] })
      expect(liveNow()).toBeNull()
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checked slide 1 [done]', "1 Couldn't look at the whole carousel [failed]"])
    })

    it('is written only while its draft attempt runs', async () => {
      await setLive(1, { seq: 1, thinking: true, parts: [], status: {} })
      expect(liveNow()).toBeNull()
      await setLive(2, { seq: 1, thinking: true, parts: [], status: {} })
      harness.current.sqlite.exec(`UPDATE carousel SET attempt = 3`)
      await setLive(2, null)
      expect(liveNow()).toMatchObject({ thinking: true })
    })
  })
})

describe('a create_carousel step', () => {
  const created = (id: string, style: string | null) => call(id, 'create_carousel', { brief: 'A carousel.', style, aspect: null })
  const answer: StoredMessage & { createdAt: Date; turnId: string } = {
    seq: 1,
    role: 'assistant',
    turnId: 't1',
    createdAt: new Date(0),
    content: [{ role: 'assistant', content: null, toolCalls: [created('toolu_a', 'Bold'), created('toolu_b', 'Cozy'), created('toolu_c', null), created('toolu_d', 'Clean')] }],
  }
  const results: StoredMessage & { createdAt: Date; turnId: string } = {
    seq: 2,
    role: 'user',
    turnId: 't1',
    createdAt: new Date(0),
    content: [result('toolu_a', 'Started.'), result('toolu_b', 'Started.'), result('toolu_c', 'Started.'), result('toolu_d', 'The input needs a brief.', true)],
  }

  it("shows its task's status and carousel, by turn and call, and fails a call that started no task", () => {
    const tasks = new Map([
      ['t1/toolu_a', { status: 'running' as const, carouselId: 'c1' }],
      ['t1/toolu_b', { status: 'queued' as const, carouselId: 'c2' }],
      ['t1/toolu_c', { status: 'done' as const, carouselId: null }],
      // Another turn's call with the same id is not this one.
      ['t2/toolu_d', { status: 'done' as const, carouselId: 'c4' }],
    ])
    const [view] = messageViews([answer, results], null, [], new Set(['t1']), tasks)
    expect(view.parts.map((p) => (p.type === 'step' ? [p.label, p.status, p.carouselId] : p.text))).toEqual([
      ['Drafting a carousel in Bold', 'running', 'c1'],
      ['Drafting a carousel in Cozy', 'queued', 'c2'],
      // A carousel since deleted keeps its step.
      ['Drafted a carousel', 'done', undefined],
      ["Couldn't draft a carousel in Clean", 'failed', undefined],
    ])
  })

  it("reads each turn's own result when a call id repeats across turns", () => {
    const later = (seq: number, m: StoredMessage) => ({ ...m, seq, turnId: 't2', createdAt: new Date(0) })
    const tasks = new Map([['t1/toolu_a', { status: 'done' as const, carouselId: 'c1' }]])
    const views = messageViews(
      [answer, results, later(3, { seq: 0, role: 'assistant', content: [{ role: 'assistant', content: null, toolCalls: [created('toolu_a', 'Cozy')] }] }), later(4, { seq: 0, role: 'user', content: [result('toolu_a', 'The input needs a brief.', true)] })],
      null,
      [],
      new Set(),
      tasks,
    )
    expect(views.map((v) => (v.parts[0]?.type === 'step' ? `${v.parts[0].label} [${v.parts[0].status}]` : null))).toEqual([
      'Drafted a carousel in Bold [done]',
      "Couldn't draft a carousel in Cozy [failed]",
    ])
  })
})
