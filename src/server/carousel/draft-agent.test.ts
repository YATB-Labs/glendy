import { describe, expect, it } from 'vitest'
import type { StoredBlock, StoredMessage } from './conversations'
import {
  checkCall,
  contextBlocks,
  draftRequest,
  draftRequestText,
  MAX_DRAFT_SLIDES,
  MAX_FRAME_VIEWS,
  MAX_RENDERS_PER_SLIDE,
  PERSON_SVG,
  replay,
  TOOLS,
  trimHistory,
  type DraftState,
  type ToolCall,
  type Usage,
} from './draft-agent'

const outline = { title: 'Three things', look: { displayFont: 'Anton', bodyFont: 'Inter', colors: ['#000000', 'blue', '#ffffff'], notes: 'Bold.' }, slides: [{ idea: 'Hook', needsPerson: true }, { idea: 'Two', needsPerson: false }, { idea: 'End', needsPerson: false }] }
const layer = (name: string, html: string, box = { left: 0, top: 0, width: 1080, height: 1350 }) => ({ name, role: null, ...box, html })
const fresh = (): Usage => ({ renders: new Map(), frames: 0 })
const check = (state: DraftState, call: ToolCall, usage = fresh()) => checkCall(state, call, '4:5', usage, 10_000)
const planned = (): DraftState => {
  const done = check({ plan: null, slides: [] }, { id: 'toolu_outline', name: 'set_outline', input: outline })
  if (done.kind !== 'edit') throw new Error(done.kind)
  return done.state
}
const written = (state: DraftState, index: number, id = `toolu_write${index}`) => {
  const done = check(state, { id, name: 'write_slide', input: { index, note: null, layers: [layer('Background', '<div style="width:100%;height:100%;background:#000"></div>')] } })
  if (done.kind !== 'edit') throw new Error(done.kind)
  return done.state
}

describe('the tools', () => {
  it('are strict, close every object, and use no schema keyword structured outputs refuse', () => {
    expect(TOOLS.map((t) => t.name)).toEqual(['set_outline', 'write_slide', 'render_slide', 'view_frame', 'delete_slide', 'move_slide', 'finish'])
    for (const tool of TOOLS) {
      expect(tool.strict).toBe(true)
      expect(tool.input_schema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(JSON.stringify(tool.input_schema)).not.toMatch(/"\$schema"|"minimum"|"maximum"/)
    }
  })
})

describe('checkCall', () => {
  it('saves an outline, keeping only hex colors', () => {
    expect(planned().plan).toEqual({ ...outline, look: { ...outline.look, colors: ['#000000', '#ffffff'] } })
    expect(check({ plan: null, slides: [] }, { id: 't', name: 'set_outline', input: { ...outline, slides: Array(MAX_DRAFT_SLIDES + 1).fill(outline.slides[0]) } })).toMatchObject({ kind: 'error' })
  })

  it('writes a slide with no photo: sanitized with no images, boxes kept on the canvas, px as fractions, and says what it took out', () => {
    const call = {
      id: 'toolu_01AbCdEfGh',
      name: 'write_slide',
      input: {
        index: 1,
        note: null,
        layers: [
          layer('Background', '<div class="bg" style="width:100%;height:100%;background:url(https://evil.co/x.png);color:#fff">hi<img src="photo:ph_abc12345"></div>'),
          { name: 'Me', role: 'person', left: -100, top: 1200, width: 540, height: 400, html: PERSON_SVG },
        ],
      },
    }
    const done = check(planned(), call)
    if (done.kind !== 'edit') throw new Error(done.kind)
    expect(done.state.slides).toEqual([
      null,
      {
        id: 'sl_lu01AbCdEfGh',
        photo: null,
        layers: [
          { id: 'ly_lu01AbCdEfGh00', type: 'html', name: 'Background', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, html: '<div style="width:100%;height:100%;color:#fff">hi</div>' },
          { id: 'ly_lu01AbCdEfGh01', type: 'html', name: 'Person', role: 'person', x: 0, y: Math.round((950 / 1350) * 1e4) / 1e4, w: 0.5, h: Math.round((400 / 1080) * 1e4) / 1e4, rotation: 0, opacity: 1, html: expect.stringContaining('<svg') },
        ],
      },
    ])
    expect(done.text).toBe('Saved slide 1: 2 layers, 1 person placeholder. The sanitizer took out <img>, the class attribute, the src attribute, url(...) in a style. Only the allowed tags, inline styles and no images.')
    // The same call on the same draft comes to the same slide, ids included.
    expect(check(planned(), call)).toEqual(done)
  })

  it('refuses a slide before the outline, past the last slide, or too big for the document', () => {
    const slide = (input: object) => ({ id: 't', name: 'write_slide', input: { index: 0, note: null, layers: [], ...input } })
    expect(check({ plan: null, slides: [] }, slide({}))).toEqual({ kind: 'error', text: 'Call set_outline first.' })
    expect(check(planned(), slide({ index: MAX_DRAFT_SLIDES }))).toMatchObject({ kind: 'error' })
    const big = Array.from({ length: 4 }, (_, i) => layer(`L${i}`, `<p>${'x'.repeat(15_000)}</p>`))
    expect(check(planned(), slide({ layers: big }))).toMatchObject({ kind: 'error', text: expect.stringContaining('too big') })
    expect(check(planned(), { id: 't', name: 'write_slide', input: { index: 0 } })).toMatchObject({ kind: 'error', text: expect.stringContaining('does not fit') })
    expect(check(planned(), { id: 't', name: 'paint', input: {} })).toEqual({ kind: 'error', text: 'There is no tool named paint.' })
  })

  it('renders a written slide at most three times, views at most ten frames inside the video, and finishes once a slide exists', () => {
    const state = written(planned(), 0)
    const render = { id: 't', name: 'render_slide', input: { index: 0 } }
    expect(check(state, render)).toEqual({ kind: 'render', index: 0 })
    expect(check(state, { ...render, input: { index: 1 } })).toMatchObject({ kind: 'error' })
    expect(check(state, render, { renders: new Map([[0, MAX_RENDERS_PER_SLIDE]]), frames: 0 })).toMatchObject({ kind: 'error', text: expect.stringContaining('Move on') })
    const frame = { id: 't', name: 'view_frame', input: { ms: 5000 } }
    expect(check(state, frame)).toEqual({ kind: 'frame', ms: 5000 })
    expect(check(state, { ...frame, input: { ms: 10_000 } })).toMatchObject({ kind: 'error' })
    expect(check(state, frame, { renders: new Map(), frames: MAX_FRAME_VIEWS })).toMatchObject({ kind: 'error' })
    const finish = { id: 't', name: 'finish', input: { summary: 'Done.' } }
    expect(check(planned(), finish)).toMatchObject({ kind: 'error' })
    expect(check(state, finish)).toEqual({ kind: 'finish', summary: 'Done.' })
  })

  it('moves and deletes a slide with its place in the outline', () => {
    const state = written(written(planned(), 0), 1)
    const ids = state.slides.map((s) => s?.id)
    const move = check(state, { id: 't', name: 'move_slide', input: { from: 0, to: 2 } })
    if (move.kind !== 'edit') throw new Error(move.kind)
    expect(move.state.plan?.slides.map((s) => s.idea)).toEqual(['Two', 'End', 'Hook'])
    expect(move.state.slides.map((s) => s?.id ?? null)).toEqual([ids[1], null, ids[0]])
    const del = check(move.state, { id: 't', name: 'delete_slide', input: { index: 1 } })
    if (del.kind !== 'edit') throw new Error(del.kind)
    expect(del.state.plan?.slides.map((s) => s.idea)).toEqual(['Two', 'Hook'])
    expect(del.state.slides.map((s) => s?.id)).toEqual([ids[1], ids[0]])
    expect(check(state, { id: 't', name: 'delete_slide', input: { index: 5 } })).toMatchObject({ kind: 'error' })
  })
})

const toolUse = (id: string, name: string, input: object): StoredBlock => ({ type: 'tool_use', id, name, input })
const text = (id: string, words: string, is_error = false): StoredBlock => ({ type: 'tool_result', tool_use_id: id, ...(is_error && { is_error }), content: [{ type: 'text', text: words }] })
const picture = (id: string, key: string): StoredBlock => ({ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'Rendered:' }, { type: 'image', source: { type: 'r2', key, media_type: 'image/jpeg' } }] })
const thinking: StoredBlock = { type: 'thinking', thinking: '', signature: 'sig' }

/** A run's history: outline, slide 0, two renders of it, five frames, a fix of slide 0 that failed, then a pending call. */
const history: StoredMessage[] = [
  { seq: 0, role: 'user', content: [{ type: 'text', text: draftRequestText(null) }] },
  { seq: 1, role: 'assistant', content: [thinking, toolUse('a', 'set_outline', outline)] },
  { seq: 2, role: 'user', content: [text('a', 'Saved.')] },
  { seq: 3, role: 'assistant', content: [thinking, toolUse('b', 'write_slide', { index: 0, note: null, layers: [layer('Background', '<div></div>')] }), toolUse('c', 'render_slide', { index: 0 })] },
  { seq: 4, role: 'user', content: [text('b', 'Saved.'), picture('c', 'r1')] },
  { seq: 5, role: 'assistant', content: [thinking, ...[1, 2, 3, 4, 5].map((n) => toolUse(`f${n}`, 'view_frame', { ms: n * 1000 })), toolUse('d', 'render_slide', { index: 0 })] },
  { seq: 6, role: 'user', content: [...[1, 2, 3, 4, 5].map((n) => picture(`f${n}`, `frame${n}`)), picture('d', 'r2')] },
  { seq: 7, role: 'assistant', content: [thinking, toolUse('e', 'write_slide', { index: 0, note: 'bigger', layers: [layer('Background', '<div></div>'), layer('Headline', '<p>Hi</p>')] }), toolUse('g', 'render_slide', { index: 0 })] },
  { seq: 8, role: 'user', content: [text('e', 'Saved.'), text('g', 'Could not render.', true)] },
  { seq: 9, role: 'assistant', content: [toolUse('h', 'delete_slide', { index: 0 })] },
]

describe('replay', () => {
  it('rebuilds the draft from the calls the history answered, and counts the renders and frames that worked', () => {
    const { state, usage } = replay(history, '4:5', 10_000)
    expect(state.plan?.title).toBe('Three things')
    expect(state.slides.map((s) => s?.layers.map((l) => (l.type === 'html' ? l.name : l.type)))).toEqual([['Background', 'Headline']])
    // The delete at seq 9 has no answer yet, so it has not happened.
    expect(state.slides).toHaveLength(1)
    expect(usage).toEqual({ renders: new Map([[0, 2]]), frames: 5 })
  })
})

describe('trimHistory', () => {
  const trimmed = trimHistory(history)
  const images = (m: StoredMessage) => m.content.flatMap((b) => (b.type === 'tool_result' ? b.content.flatMap((c) => (c.type === 'image' ? [c.source.key] : [])) : []))

  it("keeps the latest render of a slide and the last three frames, and puts a line of text in each other image's place", () => {
    expect(trimmed.flatMap(images)).toEqual(['frame3', 'frame4', 'frame5', 'r2'])
    const stubbed = trimmed[4].content[1]
    expect(stubbed).toEqual({ type: 'tool_result', tool_use_id: 'c', content: [{ type: 'text', text: 'Rendered:' }, { type: 'text', text: expect.stringContaining('slide 0 was removed') }] })
    expect(JSON.stringify(trimmed[6].content[0])).toContain('The frame at 0:01 was removed')
  })

  it('keeps every tool call paired with its result, in place', () => {
    const ids = (role: string, type: string, key: 'id' | 'tool_use_id') =>
      trimmed.filter((m) => m.role === role).flatMap((m) => m.content.flatMap((b) => (b.type === type ? [(b as unknown as Record<string, string>)[key]] : [])))
    expect(ids('user', 'tool_result', 'tool_use_id')).toEqual(ids('assistant', 'tool_use', 'id').slice(0, -1))
    expect(trimmed.map((m) => m.seq)).toEqual(history.map((m) => m.seq))
  })

  it('drops the thinking after the first message it changed, and keeps the thinking before it', () => {
    expect(trimmed.map((m) => m.content.some((b) => b.type === 'thinking'))).toEqual([false, true, false, true, false, false, false, false, false, false])
  })

  it('changes nothing while no image is stale', () => {
    expect(trimHistory(history.slice(0, 5))).toEqual(history.slice(0, 5))
  })
})

describe('draftRequest', () => {
  const video = { segments: [{ startMs: 0, endMs: 900, text: 'Hi', words: [] }], sheets: [], durationMs: 10_000, style: null }
  const context = contextBlocks(video, '1:1')
  const request = (h: StoredMessage[]) => draftRequest(context, h, (key) => `base64:${key}`)

  it('sends the context and the request first, then the history with images from R2, with breakpoints after the first message and at the end', () => {
    const body = request(history.slice(0, 5))
    expect(body.system).toEqual([expect.objectContaining({ type: 'text', text: expect.stringContaining('You are Glendy') })])
    expect(body.tools).toBe(TOOLS)
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user'])
    const first = body.messages[0].content as { type: string; text?: string; cache_control?: unknown }[]
    expect(first.at(-2)?.text).toBe('The canvas is 1080 px wide and 1080 px tall (1:1). Write at most 8 slides.')
    expect(first.at(-1)).toEqual({ type: 'text', text: 'Turn this video into an Instagram carousel.', cache_control: { type: 'ephemeral' } })
    const last = body.messages.at(-1)?.content as { type: string; content?: unknown; cache_control?: unknown }[]
    expect(last.at(-1)).toMatchObject({ type: 'tool_result', cache_control: { type: 'ephemeral' }, content: [{ type: 'text' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'base64:r1' } }] })
    expect(JSON.stringify(body).match(/cache_control/g)).toHaveLength(2)
  })

  it('only appends from one turn to the next while no image goes stale, so the cache holds', () => {
    const strip = (body: unknown) => JSON.parse(JSON.stringify(body, (k, v: unknown) => (k === 'cache_control' ? undefined : v))) as { messages: unknown[] }
    const before = strip(request(history.slice(0, 3)))
    const after = strip(request(history.slice(0, 5)))
    expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages)
  })
})
