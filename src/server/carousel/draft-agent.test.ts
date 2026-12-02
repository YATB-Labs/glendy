import { describe, expect, it } from 'vitest'
import { carouselRequest } from '#/lib/carousel'
import type { StoredMessage, StoredModelMessage, ToolCall } from './conversations'
import {
  checkCall,
  contextParts,
  draftRequest,
  MAX_DRAFT_SLIDES,
  MAX_FRAME_VIEWS,
  MAX_RENDERS_PER_SLIDE,
  MAX_SHEETS,
  PERSON_SVG,
  MAX_ROUNDS,
  MAX_SLIDE_TURNS,
  PARALLEL_SYSTEM_PROMPT,
  replay,
  roleConfig,
  SLIDE_SYSTEM_PROMPT,
  slideBrief,
  SYSTEM_PROMPT,
  TOOLS,
  trimHistory,
  type DraftState,
  type Role,
  type SlideOutcome,
  type Usage,
} from './draft-agent'

const look = {
  displayFont: 'Anton',
  bodyFont: 'Inter',
  sizes: { headline: 120, subhead: 64, body: 40, label: 28 },
  colors: { background: '#000000', text: '#ffffff', muted: '#a1a1aa', accent: '#548cff', highlight: '#facc15' },
  margin: 72,
  background: 'Flat black.',
  decoration: 'A blue underline under the key word.',
}
const idea = (text: string, needsPerson = false) => ({ idea: text, layout: 'big statement', content: [text], needsPerson })
const outline = { title: 'Three things', look, slides: [idea('Hook', true), idea('Two'), idea('End')] }
const empty: DraftState = { plan: null, slides: [], slideStatus: [] }
const layer = (name: string, html: string, box = { left: 0, top: 0, width: 1080, height: 1350 }) => ({ name, role: null, ...box, html })
const fresh = (): Usage => ({ renders: new Map(), frames: 0, sheets: 0, rounds: new Map() })
const SERIAL: Role = { kind: 'lead', parallel: false }
const check = (state: DraftState, call: ToolCall, usage = fresh(), role: Role = SERIAL) => checkCall(state, call, '4:5', usage, 10_000, role)
const planned = (): DraftState => {
  const done = check(empty, { id: 'toolu_outline', name: 'set_outline', input: outline })
  if (done.kind !== 'edit') throw new Error(done.kind)
  return done.state
}
const written = (state: DraftState, index: number, id = `toolu_write${index}`) => {
  const done = check(state, { id, name: 'write_slide', input: { index, note: null, layers: [layer('Background', '<div style="width:100%;height:100%;background:#000"></div>')] } })
  if (done.kind !== 'edit') throw new Error(done.kind)
  return done.state
}

describe('the tools', () => {
  it('close every object, use no schema keyword strict tools refuse, and run nothing themselves', () => {
    expect(TOOLS.map((t) => t.name)).toEqual(['list_styles', 'get_style', 'set_outline', 'write_slide', 'render_slide', 'render_carousel', 'view_frame', 'delete_slide', 'move_slide', 'finish'])
    for (const tool of TOOLS) {
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(JSON.stringify(tool.inputSchema)).not.toMatch(/"\$schema"|"minimum"|"maximum"/)
      expect(tool.execute).toBeUndefined()
    }
  })
})

describe('checkCall', () => {
  it('saves an outline of design tokens and gives every planned slide a queued place', () => {
    expect(planned()).toEqual({ plan: outline, slides: [null, null, null], slideStatus: ['queued', 'queued', 'queued'] })
    const outlined = (input: object) => check(empty, { id: 't', name: 'set_outline', input: { ...outline, ...input } })
    expect(outlined({ slides: Array(MAX_DRAFT_SLIDES + 1).fill(outline.slides[0]) })).toMatchObject({ kind: 'error' })
    expect(outlined({ look: { ...look, colors: { ...look.colors, accent: 'blue' } } })).toEqual({ kind: 'error', text: 'Colors are hex, such as #1f2937: accent is "blue".' })
    expect(outlined({ look: { ...look, sizes: { ...look.sizes, body: 30 } } })).toMatchObject({ kind: 'error', text: expect.stringContaining('type sizes') })
    expect(outlined({ look: { ...look, sizes: { ...look.sizes, subhead: 200 } } })).toMatchObject({ kind: 'error', text: expect.stringContaining('type sizes') })
    expect(outlined({ look: { ...look, margin: 20 } })).toEqual({ kind: 'error', text: 'The margin is 60 to 200 px.' })
    expect(outlined({ look: { ...look, displayFont: 'Comic Sans' } })).toMatchObject({ kind: 'error', text: expect.stringContaining('does not fit') })
  })

  it('moves each slide from queued to designing when written, checking when rendered, and done when Glendy turns to another slide or the whole carousel', () => {
    const status = (checked: ReturnType<typeof check>) => {
      if (!('state' in checked)) throw new Error(checked.kind)
      return checked.state
    }
    const first = written(planned(), 0)
    expect(first.slideStatus).toEqual(['designing', 'queued', 'queued'])
    const rendered = status(check(first, { id: 't', name: 'render_slide', input: { index: 0 } }))
    expect(rendered.slideStatus).toEqual(['checking', 'queued', 'queued'])
    const second = written(rendered, 1)
    expect(second.slideStatus).toEqual(['done', 'designing', 'queued'])
    const sheet = { id: 't', name: 'render_carousel', input: {} }
    expect(status(check(second, sheet)).slideStatus).toEqual(['done', 'done', 'queued'])
    expect(check(planned(), sheet)).toEqual({ kind: 'error', text: 'Write a slide first.' })
    expect(check(second, sheet, { ...fresh(), sheets: MAX_SHEETS })).toMatchObject({ kind: 'error' })
    // A slide past the outline gets a place, and so does each one before it.
    expect(written(planned(), 4).slideStatus).toEqual(['queued', 'queued', 'queued', 'queued', 'designing'])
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
    expect(done.state.slideStatus).toEqual(['queued', 'designing', 'queued'])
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
      null,
    ])
    expect(done.text).toBe('Saved slide 1: 2 layers, 1 person placeholder. The sanitizer took out <img>, the class attribute, the src attribute, url(...) in a style. Only the allowed tags, inline styles and no images.')
    // The same call on the same draft comes to the same slide, ids included.
    expect(check(planned(), call)).toEqual(done)
  })

  it('refuses a slide before the outline, past the last slide, or too big for the document', () => {
    const slide = (input: object) => ({ id: 't', name: 'write_slide', input: { index: 0, note: null, layers: [], ...input } })
    expect(check(empty, slide({}))).toEqual({ kind: 'error', text: 'Call set_outline first.' })
    expect(check(planned(), slide({ index: MAX_DRAFT_SLIDES }))).toMatchObject({ kind: 'error' })
    const big = Array.from({ length: 4 }, (_, i) => layer(`L${i}`, `<p>${'x'.repeat(15_000)}</p>`))
    expect(check(planned(), slide({ layers: big }))).toMatchObject({ kind: 'error', text: expect.stringContaining('too big') })
    expect(check(planned(), { id: 't', name: 'write_slide', input: { index: 0 } })).toMatchObject({ kind: 'error', text: expect.stringContaining('does not fit') })
    expect(check(planned(), { id: 't', name: 'paint', input: {} })).toEqual({ kind: 'error', text: 'There is no tool named paint.' })
  })

  it('renders a written slide at most three times, views at most ten frames inside the video, and finishes once a slide exists', () => {
    const state = written(planned(), 0)
    const render = { id: 't', name: 'render_slide', input: { index: 0 } }
    expect(check(state, render)).toMatchObject({ kind: 'render', index: 0 })
    expect(check(state, { ...render, input: { index: 1 } })).toMatchObject({ kind: 'error' })
    expect(check(state, render, { ...fresh(), renders: new Map([[0, MAX_RENDERS_PER_SLIDE]]) })).toMatchObject({ kind: 'error', text: expect.stringContaining('Move on') })
    const frame = { id: 't', name: 'view_frame', input: { ms: 5000 } }
    expect(check(state, frame)).toEqual({ kind: 'frame', ms: 5000 })
    expect(check(state, { ...frame, input: { ms: 10_000 } })).toMatchObject({ kind: 'error' })
    expect(check(state, frame, { ...fresh(), frames: MAX_FRAME_VIEWS })).toMatchObject({ kind: 'error' })
    const finish = { id: 't', name: 'finish', input: { summary: 'Done.' } }
    expect(check(planned(), finish)).toMatchObject({ kind: 'error' })
    expect(check(state, finish)).toEqual({ kind: 'finish', summary: 'Done.' })
  })

  it('leaves reading styles to the Workflow, and needs a style id', () => {
    expect(check(planned(), { id: 't', name: 'list_styles', input: {} })).toEqual({ kind: 'styles' })
    expect(check(planned(), { id: 't', name: 'get_style', input: { styleId: 's1' } })).toEqual({ kind: 'style', styleId: 's1' })
    expect(check(planned(), { id: 't', name: 'get_style', input: {} })).toMatchObject({ kind: 'error' })
  })

  it('moves and deletes a slide with its place in the outline', () => {
    const state = written(written(planned(), 0), 1)
    const ids = state.slides.map((s) => s?.id)
    const move = check(state, { id: 't', name: 'move_slide', input: { from: 0, to: 2 } })
    if (move.kind !== 'edit') throw new Error(move.kind)
    expect(move.state.plan?.slides.map((s) => s.idea)).toEqual(['Two', 'End', 'Hook'])
    expect(move.state.slides.map((s) => s?.id ?? null)).toEqual([ids[1], null, ids[0]])
    expect(move.state.slideStatus).toEqual(['designing', 'queued', 'done'])
    const del = check(move.state, { id: 't', name: 'delete_slide', input: { index: 1 } })
    if (del.kind !== 'edit') throw new Error(del.kind)
    expect(del.state.plan?.slides.map((s) => s.idea)).toEqual(['Two', 'Hook'])
    expect(del.state.slides.map((s) => s?.id)).toEqual([ids[1], ids[0]])
    expect(del.state.slideStatus).toEqual(['designing', 'done'])
    expect(check(state, { id: 't', name: 'delete_slide', input: { index: 5 } })).toMatchObject({ kind: 'error' })
  })
})

const toolCall = (id: string, name: string, input: object) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(input) } })
const answer = (seq: number, calls: ReturnType<typeof toolCall>[], thinking = true): StoredMessage => ({
  seq,
  role: 'assistant',
  content: [{ role: 'assistant', content: null, toolCalls: calls, ...(thinking && { thinking: [{ content: '', signature: 'sig' }] }) }],
})
const text = (id: string, words: string, error = false): StoredModelMessage => ({ role: 'tool', toolCallId: id, content: [{ type: 'text', content: words }], ...(error && { error: words }) })
const picture = (id: string, key: string): StoredModelMessage => ({
  role: 'tool',
  toolCallId: id,
  content: [
    { type: 'text', content: 'Rendered:' },
    { type: 'image', source: { type: 'r2', key, mimeType: 'image/jpeg' } },
  ],
})

/** A run's history: outline, slide 0, two renders of it, five frames, a fix of slide 0 that failed, then a pending call. */
const history: StoredMessage[] = [
  { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: carouselRequest(null) }] }] },
  answer(1, [toolCall('a', 'set_outline', outline)]),
  { seq: 2, role: 'user', content: [text('a', 'Saved.')] },
  answer(3, [toolCall('b', 'write_slide', { index: 0, note: null, layers: [layer('Background', '<div></div>')] }), toolCall('c', 'render_slide', { index: 0 })]),
  { seq: 4, role: 'user', content: [text('b', 'Saved.'), picture('c', 'r1')] },
  answer(5, [...[1, 2, 3, 4, 5].map((n) => toolCall(`f${n}`, 'view_frame', { ms: n * 1000 })), toolCall('d', 'render_slide', { index: 0 })]),
  { seq: 6, role: 'user', content: [...[1, 2, 3, 4, 5].map((n) => picture(`f${n}`, `frame${n}`)), picture('d', 'r2')] },
  answer(7, [toolCall('e', 'write_slide', { index: 0, note: 'bigger', layers: [layer('Background', '<div></div>'), layer('Headline', '<p>Hi</p>')] }), toolCall('g', 'render_slide', { index: 0 })]),
  { seq: 8, role: 'user', content: [text('e', 'Saved.'), text('g', 'Could not render.', true)] },
  answer(9, [toolCall('h', 'delete_slide', { index: 0 })], false),
]

describe('replay', () => {
  it('rebuilds the draft from the calls the history answered, and counts the renders and frames that worked', () => {
    const { state, usage } = replay(history, '4:5', 10_000, SERIAL)
    expect(state.plan?.title).toBe('Three things')
    // The delete at seq 9 has no answer yet, so it has not happened.
    expect(state.slides.map((s) => s?.layers.map((l) => (l.type === 'html' ? l.name : l.type)) ?? null)).toEqual([['Background', 'Headline'], null, null])
    // The failed render still left slide 0 being checked.
    expect(state.slideStatus).toEqual(['checking', 'queued', 'queued'])
    expect(usage).toEqual({ renders: new Map([[0, 2]]), frames: 5, sheets: 0, rounds: new Map() })
  })
})

describe('trimHistory', () => {
  const trimmed = trimHistory(history)
  const images = (r: StoredMessage) => r.content.flatMap((m) => (Array.isArray(m.content) ? m.content.flatMap((p) => (p.type === 'image' ? [p.source.key] : [])) : []))

  it("keeps the latest render of a slide and the last three frames, and puts a line of text in each other image's place", () => {
    expect(trimmed.flatMap(images)).toEqual(['frame3', 'frame4', 'frame5', 'r2'])
    expect(trimmed[4].content[1]).toEqual({
      role: 'tool',
      toolCallId: 'c',
      content: [
        { type: 'text', content: 'Rendered:' },
        { type: 'text', content: expect.stringContaining('slide 0 was removed') },
      ],
    })
    expect(JSON.stringify(trimmed[6].content[0])).toContain('The frame at 0:01 was removed')
  })

  it('keeps every tool call paired with its result, in place', () => {
    const results = trimmed.flatMap((r) => r.content.flatMap((m) => (m.role === 'tool' ? [m.toolCallId] : [])))
    const calls = trimmed.flatMap((r) => r.content.flatMap((m) => (m.toolCalls ?? []).map((c) => c.id)))
    expect(results).toEqual(calls.slice(0, -1))
    expect(trimmed.map((m) => m.seq)).toEqual(history.map((m) => m.seq))
  })

  it('drops the thinking after the first message it changed, and keeps the thinking before it', () => {
    expect(trimmed.map((r) => r.content.some((m) => m.thinking))).toEqual([false, true, false, true, false, false, false, false, false, false])
  })

  it("never takes out a style's reference images", () => {
    const read: StoredMessage[] = [
      history[0],
      answer(1, [toolCall('s', 'get_style', { styleId: 's1' })]),
      { seq: 2, role: 'user', content: [picture('s', 'style-ref')] },
      ...history.slice(1).map((r) => ({ ...r, seq: r.seq + 2 })),
    ]
    expect(trimHistory(read).flatMap(images)).toEqual(['style-ref', 'frame3', 'frame4', 'frame5', 'r2'])
  })

  it('keeps only the newest render of the whole carousel', () => {
    const sheets: StoredMessage[] = [
      ...history.slice(0, 5),
      answer(5, [toolCall('s1', 'render_carousel', {})]),
      { seq: 6, role: 'user', content: [picture('s1', 'sheet1')] },
      answer(7, [toolCall('s2', 'render_carousel', {})]),
      { seq: 8, role: 'user', content: [picture('s2', 'sheet2')] },
    ]
    const trimmedSheets = trimHistory(sheets)
    expect(trimmedSheets.flatMap(images)).toEqual(['r1', 'sheet2'])
    expect(JSON.stringify(trimmedSheets[6].content)).toContain('this render of the whole carousel was removed')
  })

  it('changes nothing while no image is stale', () => {
    expect(trimHistory(history.slice(0, 5))).toEqual(history.slice(0, 5))
  })
})

describe('draftRequest', () => {
  const video = { segments: [{ startMs: 0, endMs: 900, text: 'Hi', words: [] }], sheets: [], durationMs: 10_000 }
  const context = contextParts(video, '1:1')
  const request = (h: StoredMessage[]) => draftRequest('draft-c1', context, h, (key) => `base64:${key}`, roleConfig(SERIAL))
  const BREAKPOINT = { cache_control: { type: 'ephemeral' } }

  it('sends the context and the request first, then the history with images from R2, with breakpoints after the first message and at the end', () => {
    const body = request(history.slice(0, 5))
    expect(body).toMatchObject({ threadId: 'draft-c1', systemPrompts: [SYSTEM_PROMPT], tools: TOOLS })
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool', 'tool'])
    const first = body.messages[0].content as { type: string; content?: string }[]
    expect(first.at(-2)?.content).toBe('The canvas is 1080 px wide and 1080 px tall (1:1). Write at most 8 slides.')
    expect(first.at(-1)).toEqual({ type: 'text', content: 'Turn this video into an Instagram carousel.', metadata: BREAKPOINT })
    expect(body.messages.at(-1)).toEqual({
      role: 'tool',
      toolCallId: 'c',
      content: [
        { type: 'text', content: 'Rendered:' },
        { type: 'image', source: { type: 'data', value: 'base64:r1', mimeType: 'image/jpeg' }, metadata: BREAKPOINT },
      ],
    })
    expect(JSON.stringify(body.messages).match(/cache_control/g)).toHaveLength(2)
  })

  it('sends a line of text in place of an image that is gone from R2', () => {
    const body = draftRequest('draft-c1', context, history.slice(0, 5), () => undefined, roleConfig(SERIAL))
    expect(body.messages.at(-1)?.content).toEqual([
      { type: 'text', content: 'Rendered:' },
      { type: 'text', content: '[This reference image is no longer available.]', metadata: BREAKPOINT },
    ])
  })

  it('only appends from one turn to the next while no image goes stale, so the cache holds', () => {
    const strip = (body: unknown) => JSON.parse(JSON.stringify(body, (k, v: unknown) => (k === 'metadata' ? undefined : v))) as { messages: unknown[] }
    const before = strip(request(history.slice(0, 3)))
    const after = strip(request(history.slice(0, 5)))
    expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages)
  })
})

describe('roles', () => {
  const PARALLEL: Role = { kind: 'lead', parallel: true }
  const designer: Role = { kind: 'slide', index: 1 }
  const names = (role: Role) => roleConfig(role).tools.map((t) => t.name)

  it('give the serial lead its tools, the parallel lead two more to hand slides out, and a slide designer four, each with its own prompt and turns', () => {
    expect(names(SERIAL)).toEqual(TOOLS.map((t) => t.name))
    expect(names(PARALLEL)).toEqual([...TOOLS.map((t) => t.name), 'design_slides', 'revise_slide'])
    expect(names(designer)).toEqual(['write_slide', 'render_slide', 'view_frame', 'done'])
    expect([roleConfig(SERIAL).system, roleConfig(PARALLEL).system, roleConfig(designer).system]).toEqual([SYSTEM_PROMPT, PARALLEL_SYSTEM_PROMPT, SLIDE_SYSTEM_PROMPT])
    expect(PARALLEL_SYSTEM_PROMPT).toContain('call design_slides with the index of every slide, 0 included')
    expect(`${PARALLEL_SYSTEM_PROMPT}${SLIDE_SYSTEM_PROMPT}`).not.toMatch(/slide 0 (yourself|first)|matching slide 0|slide 0's/)
    expect(roleConfig(designer).maxTurns).toBe(MAX_SLIDE_TURNS)
    // A tool outside the role is not there at all.
    expect(check(planned(), { id: 't', name: 'design_slides', input: { indices: [1] } })).toEqual({ kind: 'error', text: 'There is no tool named design_slides.' })
    expect(check(planned(), { id: 't', name: 'set_outline', input: outline }, fresh(), designer)).toEqual({ kind: 'error', text: 'There is no tool named set_outline.' })
  })

  it('let a slide designer write and render its own slide only, and call done once it is written, within its renders', () => {
    const state = planned()
    const write = (index: number) => ({ id: `w${index}`, name: 'write_slide', input: { index, note: null, layers: [layer('Background', '<div></div>')] } })
    expect(check(state, write(2), fresh(), designer)).toEqual({ kind: 'error', text: 'You design slide 1 only.' })
    expect(check(state, { id: 'd', name: 'done', input: { summary: 'Done.' } }, fresh(), designer)).toEqual({ kind: 'error', text: 'Write slide 1 first.' })
    const mine = check(state, write(1), fresh(), designer)
    if (mine.kind !== 'edit') throw new Error(mine.kind)
    expect(check(mine.state, { id: 'r', name: 'render_slide', input: { index: 0 } }, fresh(), designer)).toEqual({ kind: 'error', text: 'You design slide 1 only.' })
    const usage = { ...fresh(), renders: new Map([[1, MAX_RENDERS_PER_SLIDE]]) }
    expect(check(mine.state, { id: 'r', name: 'render_slide', input: { index: 1 } }, usage, designer)).toEqual({ kind: 'error', text: `Slide 1 was rendered ${MAX_RENDERS_PER_SLIDE} times already. Move on.` })
    expect(check(mine.state, { id: 'd', name: 'done', input: { summary: 'A quote.' } }, fresh(), designer)).toEqual({ kind: 'finish', summary: 'A quote.' })
  })

  it('hand out the outline\'s slides once it is set, slide 0 included, each slide once a call, numbering its rounds up to the limit', () => {
    const state = planned()
    const handoff = (input: object, usage = fresh()) => check(state, { id: 'h', name: 'design_slides', input }, usage, PARALLEL)
    expect(check(empty, { id: 'h', name: 'design_slides', input: { indices: [0] } }, fresh(), PARALLEL)).toEqual({ kind: 'error', text: 'Call set_outline first.' })
    expect(handoff({ indices: [0, 3] })).toEqual({ kind: 'error', text: 'Pick from slides 0 to 2.' })
    expect(handoff({ indices: [] })).toEqual({ kind: 'error', text: 'Pick from slides 0 to 2.' })
    expect(handoff({ indices: [2, 0, 1, 2] })).toMatchObject({ kind: 'spawn', slides: [{ index: 0, round: 1 }, { index: 1, round: 1 }, { index: 2, round: 1 }], feedback: null })
    expect(handoff({ indices: [2] }, { ...fresh(), rounds: new Map([[2, MAX_ROUNDS]]) })).toMatchObject({ kind: 'error', text: expect.stringContaining(`${MAX_ROUNDS} times already`) })
    const revise = (input: object) => check(written(state, 1), { id: 'v', name: 'revise_slide', input }, { ...fresh(), rounds: new Map([[1, 1]]) }, PARALLEL)
    expect(revise({ index: 1, feedback: '  Bigger.  ' })).toMatchObject({ kind: 'spawn', slides: [{ index: 1, round: 2 }], feedback: 'Bigger.' })
    expect(revise({ index: 2, feedback: 'Bigger.' })).toEqual({ kind: 'error', text: 'Slide 2 is not written yet.' })
  })

  it("replay brings a handoff's slides in where the lead got them, so the lead's later write wins, and a designer starts from its brief", () => {
    const state = written(planned(), 0)
    const slide = (name: string) => ({ id: `sl_${name}`, photo: null, layers: [] })
    const outcomes: SlideOutcome[] = [
      { index: 1, round: 1, status: 'done', summary: 'A quote.', slide: slide('worker1') },
      { index: 2, round: 1, status: 'failed', summary: 'It failed.', slide: null },
    ]
    const lead: StoredMessage[] = [
      history[0],
      answer(1, [toolCall('a', 'set_outline', outline)]),
      { seq: 2, role: 'user', content: [text('a', 'Saved.')] },
      answer(3, [toolCall('b', 'write_slide', { index: 0, note: null, layers: [layer('Background', '<div></div>')] }), toolCall('h', 'design_slides', { indices: [1, 2] })]),
      { seq: 4, role: 'user', content: [text('b', 'Saved.'), { ...text('h', 'Finished.'), metadata: { outcomes } }] },
    ]
    const handed = replay(lead, '4:5', 10_000, { kind: 'lead', parallel: true })
    expect(handed.state.slides.map((s) => s?.id ?? null)).toEqual(['sl_0000000b', 'sl_worker1', null])
    expect(handed.state.slideStatus).toEqual(['done', 'done', 'failed'])
    expect(handed.usage.rounds).toEqual(new Map([[1, 1], [2, 1]]))
    const fixed = replay([...lead, answer(5, [toolCall('f', 'write_slide', { index: 1, note: 'tighter', layers: [layer('Fix', '<p>x</p>')] })]), { seq: 6, role: 'user', content: [text('f', 'Saved.')] }], '4:5', 10_000, { kind: 'lead', parallel: true })
    expect(fixed.state.slides[1]?.layers.map((l) => (l.type === 'html' ? l.name : l.type))).toEqual(['Fix'])

    // A designer's thread starts from the outline and its slide as it was handed over.
    const brief = slideBrief({ plan: state.plan!, aspect: '4:5', index: 1, style: null, current: slide('before'), feedback: 'Bigger.' })
    expect(JSON.stringify(brief[1].content)).toContain("Glendy's feedback: Bigger.")
    const thread = replay([{ seq: 0, role: 'user', content: brief }], '4:5', 10_000, designer)
    expect(thread.state.plan).toEqual(state.plan)
    expect(thread.state.slides.map((s) => s?.id ?? null)).toEqual([null, 'sl_before', null])
  })
})
