import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlideActivity } from '#/lib/carousel'
import { migratedDrizzle } from '#/server/db/test-db'
import type { StoredMessage, StoredModelMessage } from './conversations'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { appendMessage, conversationMessages, draftConversationId, getCarouselConversation, listCarouselConversations, messageViews, note, openDraftConversation, openSlideThread, slideThreadId, startDraftConversation } =
  await import('./conversations')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const open = (request: string) => harness.current.db.batch([...openDraftConversation('c1', 'u1', request)])
const conversationId = draftConversationId('c1')

const slideRow = (key: string, slideIndex: number | null, idea: string, trail: string[], threads: SlideActivity['threads'] = [], failed = false): SlideActivity => ({
  type: 'slide',
  key,
  slideIndex,
  idea,
  trail,
  failed,
  threads,
})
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
      // The hook's row, written where it was first designed, ends removed; the end's moved to the front.
      { seq: 3, role: 'assistant', parts: [slideRow('slide-0', null, 'Hook', ['designed', 'checked', 'fixed: headline overflowed', 'removed'])] },
      {
        seq: 5,
        role: 'assistant',
        parts: [
          { type: 'activity', tool: 'view_frame', label: 'Looked closer at 0:12 in your video', slideIndex: null },
          slideRow('slide-1', 0, 'End', ['moved']),
          { type: 'text', text: 'Two slides, hook first.' },
        ],
      },
    ])
  })
})

describe('slide rows', () => {
  const at = new Date(0)
  const outline = (ideas: string[]) => call('o', 'set_outline', { slides: ideas.map((idea) => ({ idea, layout: 'list' })) })
  const turn = (seq: number, ...calls: ReturnType<typeof call>[]) => ({ seq, role: 'assistant' as const, createdAt: at, content: [{ role: 'assistant' as const, content: null, toolCalls: calls }] })
  const answers = (seq: number, ...results: StoredModelMessage[]) => ({ seq, role: 'user' as const, createdAt: at, content: results })
  const write = (id: string, index: number, note?: string) => call(id, 'write_slide', { index, layers: [], ...(note && { note }) })
  const render = (id: string, index: number) => call(id, 'render_slide', { index })
  const rowsOf = (views: { parts: unknown[] }[]) => views.flatMap((v) => v.parts)

  it('fold each slide into one row that keeps its slide through a delete in the middle, with repeats once and only the latest fix note', () => {
    const views = messageViews(
      [
        turn(1, outline(['Hook', 'Middle', 'End'])),
        turn(2, write('a', 0), render('b', 0), render('c', 0), write('d', 1), write('e', 2), render('f', 2)),
        turn(3, call('g', 'delete_slide', { index: 1 }), call('h', 'render_carousel', {})),
        turn(4, write('i', 1, 'too dark'), render('j', 1), write('k', 1), write('l', 1, 'callout overflowed'), render('m', 1), render('n', 1)),
      ],
      { threadId: () => '', threads: new Map() },
    )
    expect(rowsOf(views)).toEqual([
      { type: 'activity', tool: 'set_outline', label: 'Wrote the outline: 3 slides', slideIndex: null },
      slideRow('slide-0', 0, 'Hook', ['designed', 'checked']),
      slideRow('slide-1', null, 'Middle', ['designed', 'removed']),
      // The end is slide 2 once the middle is gone, and its later steps land on its row.
      slideRow('slide-2', 1, 'End', ['designed', 'checked', 'fixed', 'checked', 'fixed: callout overflowed', 'checked']),
      { type: 'activity', tool: 'render_carousel', label: 'Looked at the whole carousel', slideIndex: null },
    ])
  })

  it("take in each designer's steps, round by round, with the feedback that sent a slide back and the round that gave up", async () => {
    await open('Make it.')
    const outcome = (index: number, round: number, status: 'done' | 'failed') => ({ index, round, status, summary: 'ok', slide: null })
    const lead = [
      turn(1, outline(['Hook', 'Quote', 'List']), write('w0', 0), render('r0', 0)),
      answers(2, result('o', 'Saved.'), result('w0', 'Saved.'), result('r0', 'Rendered.')),
      turn(3, call('d', 'design_slides', { indices: [2, 1] })),
      { ...answers(4, result('d', 'Finished.')), content: [{ ...result('d', 'Finished.'), metadata: { outcomes: [outcome(1, 1, 'done'), outcome(2, 1, 'failed')] } }] },
      turn(5, call('v', 'revise_slide', { index: 2, feedback: 'Headline smaller.' })),
    ]
    for (const { createdAt: _, ...message } of lead) await appendMessage(conversationId, 'c1', 2, message)
    // A later round's brief carries the slide as it stands.
    const brief = (round: number): StoredModelMessage => ({ ...note('Your slide.'), metadata: { note: true, brief: { plan: null, slide: round > 1 ? { id: 'x' } : null } } })
    const designer = (index: number, round: number, calls: ReturnType<typeof call>[]) =>
      openSlideThread('c1', 2, { index, round }, [brief(round)]).then(() =>
        appendMessage(slideThreadId('c1', 2, index, round), 'c1', 2, { seq: 1, role: 'assistant', content: [{ role: 'assistant', content: null, toolCalls: calls }] }),
      )
    await designer(1, 1, [write('q1', 1), render('q2', 1), call('q3', 'done', { summary: 'A quote.' })])
    await designer(2, 1, [call('l0', 'done', { summary: 'Nothing.' })])
    // Round 2 is still going: no outcome yet.
    await designer(2, 2, [write('l1', 2, 'smaller'), render('l2', 2)])

    const read = await getCarouselConversation(dana, { conversationId })
    if (!read.ok) throw new Error(read.error)
    const thread = (index: number, round: number, feedback: string | null = null) => ({ id: slideThreadId('c1', 2, index, round), round, feedback })
    expect(rowsOf(read.messages.slice(1))).toEqual([
      { type: 'activity', tool: 'set_outline', label: 'Wrote the outline: 3 slides', slideIndex: null },
      slideRow('slide-0', 0, 'Hook', ['designed', 'checked']),
      { type: 'activity', tool: 'design_slides', label: 'Handed 2 slides to designers', slideIndex: null },
      slideRow('slide-1', 1, 'Quote', ['designed', 'checked'], [thread(1, 1)]),
      slideRow('slide-2', 2, 'List', ['gave up', 'sent back', 'designed', 'checked'], [thread(2, 1), thread(2, 2, 'Headline smaller.')]),
    ])
    // A designer's thread lists its own steps one by one; a later round starts from the written slide.
    const round2 = await getCarouselConversation(dana, { conversationId: slideThreadId('c1', 2, 2, 2) })
    if (!round2.ok) throw new Error(round2.error)
    expect(rowsOf(round2.messages)).toEqual([
      { type: 'activity', tool: 'write_slide', label: 'Fixed the slide: smaller', slideIndex: 2 },
      { type: 'activity', tool: 'render_slide', label: 'Checked the slide', slideIndex: 2 },
    ])
  })
})
