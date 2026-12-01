import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { StoredMessage, StoredModelMessage } from './conversations'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { appendMessage, conversationMessages, draftConversationId, getCarouselConversation, listCarouselConversations, note, openDraftConversation, openSlideThread, slideThreadId, startDraftConversation } =
  await import('./conversations')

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
  it('opens with the request, appends each message once, and starts over after the request on the next attempt', async () => {
    await open('Turn this video into a carousel.')
    // Opening it again changes nothing.
    await open('Another request.')
    await startDraftConversation('c1', 2)
    for (const message of turns.slice(0, 2)) await appendMessage(conversationId, 'c1', 2, message)
    // A retried step writes the same seq again; the first write stays.
    await appendMessage(conversationId, 'c1', 2, { ...turns[1], content: [{ role: 'user', content: 'a second answer' }] })
    expect(await conversationMessages(conversationId)).toEqual([
      { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: 'Turn this video into a carousel.' }] }] },
      ...turns.slice(0, 2),
    ])
    expect(rows(`SELECT title, created_by_user_id FROM carousel_conversation`)).toEqual([{ title: 'Convert to carousel', created_by_user_id: 'u1' }])

    // A stale attempt writes nothing.
    await appendMessage(conversationId, 'c1', 1, turns[2])
    await startDraftConversation('c1', 1)
    expect(await conversationMessages(conversationId)).toHaveLength(3)

    // A slide thread of attempt 2 goes when attempt 3 starts over.
    await openSlideThread('c1', 2, { index: 1, round: 1 }, [note('Design slide 1.')])
    harness.current.sqlite.exec(`UPDATE carousel SET attempt = 3`)
    await startDraftConversation('c1', 3)
    expect((await conversationMessages(conversationId)).map((m) => [m.seq, JSON.stringify(m.content)])).toEqual([[0, expect.stringContaining('Turn this video into a carousel.')]])
    expect(rows(`SELECT count(*) AS n FROM carousel_conversation`)).toEqual([{ n: 1 }])
  })

  it('opens with the default request when the carousel has no conversation yet', async () => {
    await startDraftConversation('c1', 2)
    expect(await conversationMessages(conversationId)).toEqual([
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
    for (const message of turns) await appendMessage(conversationId, 'c1', 2, message)
  })

  it("lists the carousel's lead conversations for its owner only, each with its slide threads", async () => {
    const view = (id: string, title: string, parentId: string | null = null, slideIndex: number | null = null) => ({
      id,
      carouselId: 'c1',
      title,
      parentId,
      slideIndex,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    })
    await openSlideThread('c1', 2, { index: 2, round: 1 }, [note('Design slide 2.')])
    await openSlideThread('c1', 2, { index: 2, round: 2 }, [note('Make it bigger.')])
    // Opening a thread again changes nothing, and a stale attempt opens none.
    await openSlideThread('c1', 2, { index: 2, round: 1 }, [note('Again.')])
    await openSlideThread('c1', 1, { index: 3, round: 1 }, [note('Stale.')])
    expect(await listCarouselConversations(dana, { carouselId: 'c1' })).toEqual({
      ok: true,
      conversations: [
        {
          ...view(conversationId, 'Convert to carousel'),
          threads: [view(slideThreadId('c1', 2, 2, 1), 'Slide 3', conversationId, 2), view(slideThreadId('c1', 2, 2, 2), 'Slide 3, round 2', conversationId, 2)],
        },
      ],
    })
    expect((await conversationMessages(slideThreadId('c1', 2, 2, 1))).map((m) => JSON.stringify(m.content))).toEqual([expect.stringContaining('Design slide 2.')])
    harness.current.sqlite.exec(`DELETE FROM carousel_conversation WHERE id = '${conversationId}'`)
    expect(rows(`SELECT count(*) AS n FROM carousel_conversation`)).toEqual([{ n: 0 }])
    expect(await listCarouselConversations(eve, { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await getCarouselConversation(eve, { conversationId })).toEqual({ ok: false, error: 'not_found' })
  })

  it("shows the request, Glendy's words, and each tool call that worked as a step with the style it read, and none of Glendy's notes to the model", async () => {
    const result = await getCarouselConversation(dana, { conversationId })
    if (!result.ok) throw new Error(result.error)
    expect(result.messages.map(({ seq, role, parts }) => ({ seq, role, parts }))).toEqual([
      { seq: 0, role: 'user', parts: [{ type: 'text', text: 'Turn this video into a carousel in my style, Bold.' }] },
      {
        seq: 1,
        role: 'assistant',
        parts: [
          { type: 'text', text: 'Bold type on black, like your references.' },
          { type: 'activity', tool: 'list_styles', label: 'Looked at your styles', slideIndex: null },
          { type: 'activity', tool: 'get_style', label: 'Read your style: Bold', slideIndex: null },
          { type: 'activity', tool: 'set_outline', label: 'Wrote the outline: 2 slides', slideIndex: null },
        ],
      },
      {
        seq: 3,
        role: 'assistant',
        parts: [
          { type: 'activity', tool: 'write_slide', label: 'Designed slide 1', slideIndex: 0 },
          { type: 'activity', tool: 'render_slide', label: 'Checked slide 1', slideIndex: 0 },
        ],
      },
      {
        seq: 5,
        role: 'assistant',
        parts: [
          { type: 'activity', tool: 'write_slide', label: 'Fixed slide 1: headline overflowed', slideIndex: 0 },
          { type: 'activity', tool: 'view_frame', label: 'Looked closer at 0:12 in your video', slideIndex: null },
          { type: 'activity', tool: 'move_slide', label: 'Moved slide 2 to 1', slideIndex: 0 },
          { type: 'activity', tool: 'delete_slide', label: 'Removed slide 2', slideIndex: 1 },
          { type: 'text', text: 'Two slides, hook first.' },
        ],
      },
    ])
  })
})
