import { describe, expect, it, vi } from 'vitest'
import type { StoredMessage, StoredModelMessage } from './conversations'

vi.mock('#/server/db/client', () => ({ db: {} }))

const { messageViews } = await import('./conversations')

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
      { role: 'user', content: '5 turns left. Finish the slides you have and call finish.', metadata: { note: true } },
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

const saved = (messages: StoredMessage[]) => messages.map((m) => ({ ...m, createdAt: new Date(0) }))

describe('messageViews', () => {
  it("shows the request, then Glendy's words and every tool call as a step in order, with the style it read and none of Glendy's notes to the model", () => {
    const request: StoredMessage = { seq: 0, role: 'user', content: [{ role: 'user', content: 'Turn this video into a carousel in my style, Bold.' }] }
    const step = (id: string, tool: string, label: string, status = 'done', detail: string | null = null) => ({ type: 'step', id, tool, label, status, detail })
    expect(messageViews(saved([request, ...turns])).map(({ seq, role, parts }) => ({ seq, role, parts }))).toEqual([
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

  it('shows every call as under way when told so', () => {
    const [first] = messageViews(saved(turns.slice(0, 1)), 'running')
    expect(first.parts.flatMap((p) => (p.type === 'step' ? [p.status] : []))).toEqual(Array(7).fill('running'))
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
