import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StreamChunk } from '@tanstack/ai'
import type { ConversationMessageView } from '#/lib/carousel'
import { migratedDrizzle } from '#/server/db/test-db'
import type { LiveReply, StoredMessage, StoredModelMessage } from './conversations'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const {
  appendDraftMessage,
  conversationMessages,
  draftConversationId,
  getCarouselConversation,
  listCarouselConversations,
  messageViews,
  note,
  openDraftConversation,
  setLiveReply,
  startDraftConversation,
} = await import('./conversations')
const { watchAnswer } = await import('./draft-agent')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const open = (request: string) => harness.current.db.batch([...openDraftConversation('c1', 'u1', request)])
const conversationId = draftConversationId('c1')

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
          call('toolu_ul', 'list_uploads', { type: 'photo', cursor: null, limit: 20 }),
          call('toolu_ug', 'get_upload', { uploadId: 'as_1' }),
          call('toolu_ux', 'get_upload', { uploadId: 'gone' }),
          call('toolu_1', 'set_outline', { title: 'T', look: {}, slides: [{ idea: 'Hook' }, { idea: 'End' }] }),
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
      result('toolu_ul', 'The creator\'s uploads, newest first: […]'),
      { ...result('toolu_ug', 'Upload "Latte": …'), metadata: { uploadName: 'Latte' } },
      result('toolu_ux', 'There is no upload with the id gone.', true),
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
          call('toolu_6', 'view_frame', { ms: 12_500 }),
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
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating', 2);
  `)
})

describe('the draft conversation', () => {
  const stored = async () => (await conversationMessages(conversationId)).map(({ createdAt: _createdAt, ...m }) => m)
  it('opens with the request, appends each message once, and starts over after the request on the next attempt', async () => {
    await open('Turn this video into a carousel.')
    // Opening it again changes nothing.
    await open('Another request.')
    await startDraftConversation('c1', 2)
    for (const message of turns.slice(0, 2)) await appendDraftMessage('c1', 2, message)
    // A retried step writes the same seq again; the first write stays.
    await appendDraftMessage('c1', 2, { ...turns[1], content: [{ role: 'user', content: 'a second answer' }] })
    expect(await stored()).toEqual([
      { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: 'Turn this video into a carousel.' }] }] },
      ...turns.slice(0, 2),
    ])
    expect(rows(`SELECT title, created_by_user_id FROM carousel_conversation`)).toEqual([{ title: 'Convert to carousel', created_by_user_id: 'u1' }])

    // A stale attempt writes nothing.
    await appendDraftMessage('c1', 1, turns[2])
    await startDraftConversation('c1', 1)
    expect(await conversationMessages(conversationId)).toHaveLength(3)

    harness.current.sqlite.exec(`UPDATE carousel SET attempt = 3`)
    await startDraftConversation('c1', 3)
    expect((await conversationMessages(conversationId)).map((m) => [m.seq, JSON.stringify(m.content)])).toEqual([[0, expect.stringContaining('Turn this video into a carousel.')]])
    expect(rows(`SELECT count(*) AS n FROM carousel_conversation`)).toEqual([{ n: 1 }])
  })

  it('opens with the default request when the carousel has no conversation yet', async () => {
    await startDraftConversation('c1', 2)
    expect(await stored()).toEqual([
      { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: 'Turn this video into an Instagram carousel.' }] }] },
    ])
  })

  it('goes with its carousel', async () => {
    await open('Go.')
    harness.current.sqlite.exec(`DELETE FROM carousel`)
    expect(rows(`SELECT count(*) AS n FROM carousel_message`)).toEqual([{ n: 0 }])
  })
})

describe('reading conversations', () => {
  beforeEach(async () => {
    await open('Turn this video into a carousel in my style, Bold.')
    for (const message of turns) await appendDraftMessage('c1', 2, message)
  })

  it("lists the carousel's conversations for its owner only", async () => {
    expect(await listCarouselConversations(dana, { carouselId: 'c1' })).toEqual({
      ok: true,
      conversations: [{ id: conversationId, carouselId: 'c1', title: 'Convert to carousel', createdAt: expect.any(Date), updatedAt: expect.any(Date) }],
    })
    expect(await listCarouselConversations(eve, { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await getCarouselConversation(eve, { conversationId })).toEqual({ ok: false, error: 'not_found' })
  })

  it("shows the request, then Glendy's words and every tool call as a step in order, with the style it read and none of Glendy's notes to the model", async () => {
    const result = await getCarouselConversation(dana, { conversationId })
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
          step('toolu_ul', 'list_uploads', 'Looked at your uploads'),
          step('toolu_ug', 'get_upload', 'Looked at your upload: Latte'),
          step('toolu_ux', 'get_upload', "Couldn't find that upload", 'failed'),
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

  describe('saved on the conversation', () => {
    const liveNow = () => JSON.parse(String(rows(`SELECT live FROM carousel_conversation`)[0].live)) as LiveReply | null
    const lines = (messages: ConversationMessageView[]) =>
      messages.flatMap((m) => [...m.parts.map((p) => `${m.seq} ${p.type === 'text' ? p.text : `${p.label} [${p.status}]`}`), ...(m.thinking ? [`${m.seq} thinking`] : [])])
    const read = async () => {
      const result = await getCarouselConversation(dana, { conversationId })
      if (!result.ok) throw new Error(result.error)
      return lines(result.messages)
    }
    const answer: StoredMessage = { seq: 1, role: 'assistant', content: [{ role: 'assistant', content: 'On it.', toolCalls: [call('a', 'render_slide', { index: 0 }), call('b', 'render_carousel', {})] }] }

    beforeEach(() => open('Make it.'))

    it('shows last while it streams, then as the saved answer with each call as the Workflow runs it, and goes when the results are saved', async () => {
      await setLiveReply('c1', 2, { seq: 1, thinking: true, parts: [], status: {} })
      expect(await read()).toEqual(['0 Make it.', '1 thinking'])
      const streaming: LiveReply = { seq: 1, thinking: false, parts: [{ type: 'text', text: 'On it.' }, { type: 'call', id: 'a', name: 'render_slide', facts: { index: 0 } }], status: { a: 'writing' } }
      await setLiveReply('c1', 2, streaming)
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checking slide 1 [writing]'])

      // Saving the answer clears the live reply: its calls wait their turn, once each.
      await appendDraftMessage('c1', 2, answer)
      expect(liveNow()).toBeNull()
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checking slide 1 [queued]', '1 Looking at the whole carousel [queued]'])
      // The Workflow marks each call as it runs it; a stale live reply with parts never shows them again.
      await setLiveReply('c1', 2, { ...streaming, status: { a: 'done', b: 'running' } })
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checked slide 1 [done]', '1 Looking at the whole carousel [running]'])

      await appendDraftMessage('c1', 2, { seq: 2, role: 'user', content: [{ role: 'tool', toolCallId: 'a', content: 'Slide 0.' }, { role: 'tool', toolCallId: 'b', content: 'Failed.', error: 'Failed.' }] })
      expect(liveNow()).toBeNull()
      expect(await read()).toEqual(['0 Make it.', '1 On it.', '1 Checked slide 1 [done]', "1 Couldn't look at the whole carousel [failed]"])
    })

    it('is written only while its attempt runs, and a new attempt starts without it', async () => {
      await setLiveReply('c1', 1, { seq: 1, thinking: true, parts: [], status: {} })
      expect(liveNow()).toBeNull()
      await setLiveReply('c1', 2, { seq: 1, thinking: true, parts: [], status: {} })
      harness.current.sqlite.exec(`UPDATE carousel SET attempt = 3`)
      await setLiveReply('c1', 2, null)
      expect(liveNow()).toMatchObject({ thinking: true })
      await startDraftConversation('c1', 3)
      expect(liveNow()).toBeNull()
    })
  })
})
