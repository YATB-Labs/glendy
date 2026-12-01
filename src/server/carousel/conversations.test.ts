import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import type { StoredMessage } from './conversations'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { appendDraftMessage, conversationMessages, draftConversationId, getCarouselConversation, listCarouselConversations, startDraftConversation } = await import('./conversations')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const conversationId = draftConversationId('c1')

const outline = { type: 'tool_use', id: 'toolu_1', name: 'set_outline', input: { title: 'T', look: {}, slides: [{ idea: 'Hook', needsPerson: true }, { idea: 'End', needsPerson: false }] } } as const
const turns: StoredMessage[] = [
  { seq: 1, role: 'assistant', content: [{ type: 'text', text: 'Bold type on black, like your references.' }, outline] },
  { seq: 2, role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'Saved.' }] }] },
  {
    seq: 3,
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 'toolu_2', name: 'write_slide', input: { index: 0, layers: [] } },
      { type: 'tool_use', id: 'toolu_3', name: 'render_slide', input: { index: 0 } },
      { type: 'tool_use', id: 'toolu_4', name: 'render_slide', input: { index: 7 } },
    ],
  },
  {
    seq: 4,
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 'toolu_2', content: [{ type: 'text', text: 'Saved slide 1.' }] },
      { type: 'tool_result', tool_use_id: 'toolu_3', content: [{ type: 'image', source: { type: 'r2', key: 'k', media_type: 'image/jpeg' } }] },
      { type: 'tool_result', tool_use_id: 'toolu_4', is_error: true, content: [{ type: 'text', text: 'There is no slide 8.' }] },
    ],
  },
  {
    seq: 5,
    role: 'assistant',
    content: [
      { type: 'tool_use', id: 'toolu_5', name: 'write_slide', input: { index: 0, note: 'headline overflowed', layers: [] } },
      { type: 'tool_use', id: 'toolu_6', name: 'view_frame', input: { ms: 12_500 } },
      { type: 'tool_use', id: 'toolu_7', name: 'move_slide', input: { from: 1, to: 0 } },
      { type: 'tool_use', id: 'toolu_8', name: 'delete_slide', input: { index: 1 } },
      { type: 'tool_use', id: 'toolu_9', name: 'finish', input: { summary: 'Two slides, hook first.' } },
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
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt, style) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating', 2, '{"title":"Bold"}');
  `)
})

describe('the draft conversation', () => {
  it('starts with the request, appends each message once, and starts over on the next attempt', async () => {
    await startDraftConversation('c1', 2, 'Turn this video into a carousel.')
    for (const message of turns.slice(0, 2)) await appendDraftMessage('c1', 2, message)
    // A retried step writes the same seq again; the first write stays.
    await appendDraftMessage('c1', 2, { ...turns[1], content: [{ type: 'text', text: 'a second answer' }] })
    expect((await conversationMessages(conversationId)).map((m) => [m.seq, m.role, m.content[0].type])).toEqual([
      [0, 'user', 'text'],
      [1, 'assistant', 'text'],
      [2, 'user', 'tool_result'],
    ])
    expect(rows(`SELECT title, created_by_user_id FROM carousel_conversation`)).toEqual([{ title: 'Convert to carousel', created_by_user_id: 'u1' }])

    // A stale attempt writes nothing.
    await appendDraftMessage('c1', 1, turns[2])
    await startDraftConversation('c1', 1, 'stale')
    expect(await conversationMessages(conversationId)).toHaveLength(3)

    harness.current.sqlite.exec(`UPDATE carousel SET attempt = 3`)
    await startDraftConversation('c1', 3, 'Turn this video into a carousel.')
    expect((await conversationMessages(conversationId)).map((m) => m.seq)).toEqual([0])
    expect(rows(`SELECT count(*) AS n FROM carousel_conversation`)).toEqual([{ n: 1 }])
  })

  it('goes with its carousel', async () => {
    await startDraftConversation('c1', 2, 'Go.')
    harness.current.sqlite.exec(`DELETE FROM carousel`)
    expect(rows(`SELECT count(*) AS n FROM carousel_message`)).toEqual([{ n: 0 }])
  })
})

describe('reading conversations', () => {
  beforeEach(async () => {
    await startDraftConversation('c1', 2, 'Turn this video into a carousel in Bold.')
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

  it("shows the request, Glendy's words, and each tool call that worked as a step", async () => {
    const result = await getCarouselConversation(dana, { conversationId })
    if (!result.ok) throw new Error(result.error)
    expect(result.messages.map(({ seq, role, parts }) => ({ seq, role, parts }))).toEqual([
      { seq: 0, role: 'user', parts: [{ type: 'text', text: 'Turn this video into a carousel in Bold.' }] },
      {
        seq: 1,
        role: 'assistant',
        parts: [
          { type: 'text', text: 'Bold type on black, like your references.' },
          { type: 'activity', tool: 'set_outline', label: 'Studied your style', slideIndex: null },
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
