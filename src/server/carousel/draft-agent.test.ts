import { parsePartialJSON } from '@tanstack/ai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { carouselRequest, type BuildingSlide } from '#/lib/carousel'
import type { StoredMessage, StoredModelMessage, ToolCall } from './chat'
import {
  checkCall,
  contextParts,
  draftRequest,
  FACTS_RULE,
  MAX_DRAFT_SLIDES,
  MAX_FRAME_VIEWS,
  MAX_RENDERS_PER_SLIDE,
  MAX_SHEETS,
  PERSON_SVG,
  previewSlide,
  replay,
  SYSTEM_PROMPT,
  TOOLS,
  trimHistory,
  watchAnswer,
  type Built,
  type DraftState,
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
const fresh = (): Usage => ({ renders: new Map(), frames: 0, sheets: 0 })
const check = (state: DraftState, call: ToolCall, usage = fresh()) => checkCall(state, call, '4:5', usage, [10_000])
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

describe('the system prompt', () => {
  it('has Glendy build the first slide or two one at a time, then write and render several slides a turn once the look holds', () => {
    expect(SYSTEM_PROMPT).toContain('4. Build the first slide or two one at a time, from its outline entry and the look: write_slide, then render_slide, then look hard at the picture.')
    expect(SYSTEM_PROMPT).toContain(
      'Once you are confident in how the slides look, work on as many as you can in parallel: in one turn, write several slides with write_slide and render each with render_slide, then check every picture the same way.\n5. ',
    )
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
    const frame = { id: 't', name: 'view_frame', input: { source: 1, ms: 5000 } }
    expect(check(state, frame)).toEqual({ kind: 'frame', source: 0, ms: 5000 })
    expect(check(state, { ...frame, input: { source: 1, ms: 10_000 } })).toMatchObject({ kind: 'error' })
    expect(check(state, { ...frame, input: { source: 2, ms: 5000 } })).toMatchObject({ kind: 'error', text: 'Sources are numbered 1 to 1.' })
    expect(checkCall(state, frame, '4:5', fresh(), [10_000, 20_000])).toEqual({ kind: 'frame', source: 0, ms: 5000 })
    expect(checkCall(state, { ...frame, input: { source: 2, ms: 15_000 } }, '4:5', fresh(), [10_000, 20_000])).toEqual({ kind: 'frame', source: 1, ms: 15_000 })
    expect(checkCall(state, frame, '4:5', fresh(), [])).toEqual({ kind: 'error', text: 'The board has no source videos.' })
    expect(check(state, frame, { ...fresh(), frames: MAX_FRAME_VIEWS })).toMatchObject({ kind: 'error' })
    const finish = { id: 't', name: 'finish', input: { summary: 'Done.' } }
    expect(check(planned(), finish)).toMatchObject({ kind: 'error' })
    expect(check(state, finish)).toEqual({ kind: 'finish' })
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
  { seq: 0, role: 'user', content: [{ role: 'user', content: [{ type: 'text', content: carouselRequest([]) }] }] },
  answer(1, [toolCall('a', 'set_outline', outline)]),
  { seq: 2, role: 'user', content: [text('a', 'Saved.')] },
  answer(3, [toolCall('b', 'write_slide', { index: 0, note: null, layers: [layer('Background', '<div></div>')] }), toolCall('c', 'render_slide', { index: 0 })]),
  { seq: 4, role: 'user', content: [text('b', 'Saved.'), picture('c', 'r1')] },
  answer(5, [...[1, 2, 3, 4, 5].map((n) => toolCall(`f${n}`, 'view_frame', { source: 1, ms: n * 1000 })), toolCall('d', 'render_slide', { index: 0 })]),
  { seq: 6, role: 'user', content: [...[1, 2, 3, 4, 5].map((n) => picture(`f${n}`, `frame${n}`)), picture('d', 'r2')] },
  answer(7, [toolCall('e', 'write_slide', { index: 0, note: 'bigger', layers: [layer('Background', '<div></div>'), layer('Headline', '<p>Hi</p>')] }), toolCall('g', 'render_slide', { index: 0 })]),
  { seq: 8, role: 'user', content: [text('e', 'Saved.'), text('g', 'Could not render.', true)] },
  answer(9, [toolCall('h', 'delete_slide', { index: 0 })], false),
]

describe('previewSlide', () => {
  const input = {
    index: 1,
    note: null,
    layers: [
      layer('Background', '<div style="width:100%;height:100%;background:#000"><img src="https://evil.co/x.png"></div>'),
      { name: 'Broken', role: null, left: 0, top: 0, width: 'wide', height: 10, html: '<p>?</p>' },
      layer('Headline', '<p style="color:#fff">Ship it</p>', { left: 72, top: 900, width: 936, height: 200 }),
    ],
  }
  const json = JSON.stringify(input)
  const names = (b: BuildingSlide | null) => b && `${b.index}: ${b.slide.layers.map((l) => (l.type === 'html' ? l.name : l.type)).join(', ')}`
  const preview = (args: string, ended: boolean, built?: Built) => previewSlide('toolu_01AbCdEfGh', parsePartialJSON(args), ended, '4:5', built)

  it("holds back the layer still streaming, and drops a layer that breaks the schema, until the input ends", () => {
    expect(preview(json.slice(0, json.indexOf('Ship')), false)).toMatchObject({ index: 1, slide: { layers: [{ name: 'Background' }] } })
    expect(names(preview(json.slice(0, json.indexOf('"layers"')), false))).toBe('1: ')
    expect(names(preview(json, true))).toBe('1: Background, Headline')
    expect(preview('{"ind', false)).toBeNull()
    expect(preview(JSON.stringify({ ...input, index: MAX_DRAFT_SLIDES }), true)).toBeNull()
  })

  it('builds the same slide read by read as from the whole input', () => {
    const built: Built = { read: 0, valid: 0, layers: [] }
    for (const at of [json.indexOf('Broken'), json.indexOf('Ship'), json.length - 2]) preview(json.slice(0, at), false, built)
    expect(preview(json, true, built)).toEqual(preview(json, true))
  })

  it('builds the slide the write saves: markup sanitized, the same ids', () => {
    const valid = { ...input, layers: [input.layers[0], input.layers[2]] }
    const done = check(planned(), { id: 'toolu_01AbCdEfGh', name: 'write_slide', input: valid })
    if (done.kind !== 'edit') throw new Error(done.kind)
    const built = preview(JSON.stringify(valid), true)
    expect(built?.slide).toEqual(done.state.slides[1])
    expect(built?.slide.layers[0]).toMatchObject({ html: '<div style="width:100%;height:100%;background:#000"></div>' })
  })
})

describe('watchAnswer', () => {
  afterEach(() => vi.useRealTimers())
  const slide = (index: number, count: number) => JSON.stringify({ index, note: null, layers: Array.from({ length: count }, (_, i) => layer(`L${i}`, '<p>x</p>')) })
  const shape = (building: BuildingSlide[]) => building.map((b) => `${b.index}:${b.slide.layers.length}`).join(' ')
  const start = (id: string, name = 'write_slide') => ({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name }) as never
  const args = (id: string, delta: string) => ({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta }) as never
  const end = (id: string) => ({ type: 'TOOL_CALL_END', toolCallId: id }) as never

  it('saves when a slide starts or gains a layer, at most every 300 ms while it streams, and at once when its call ends', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const saves: string[] = []
    const watch = watchAnswer(0, '4:5', { live: async () => {}, building: async (building) => void saves.push(shape(building)) })
    const full = slide(0, 3)
    const cut = full.indexOf('"L2"')
    watch.onChunk(start('a'))
    watch.onChunk(start('other', 'render_slide'))
    watch.onChunk(args('other', '{"index":0'))
    watch.onChunk(args('a', full.slice(0, 20)))
    await watch.done()
    // Two complete layers, but within 300 ms of the last save.
    watch.onChunk(args('a', full.slice(20, cut)))
    await watch.done()
    vi.advanceTimersByTime(300)
    watch.onChunk(args('a', full.slice(cut, cut + 5)))
    await watch.done()
    // 300 ms on, but no new layer.
    vi.advanceTimersByTime(300)
    watch.onChunk(args('a', full.slice(cut + 5, -2)))
    await watch.done()
    watch.onChunk(end('a'))
    await watch.done()
    watch.onChunk(start('b'))
    watch.onChunk(args('b', slide(1, 1)))
    watch.onChunk(end('b'))
    await watch.done()
    expect(saves).toEqual(['0:0', '0:2', '0:3', '0:3 1:1'])
    expect(shape(watch.building)).toBe('0:3 1:1')
  })

  it('saves one at a time, and a save that waits is skipped for a newer one', async () => {
    const saves: string[] = []
    let release = () => {}
    const watch = watchAnswer(0, '4:5', {
      live: async () => {},
      building: (building) => {
        saves.push(shape(building))
        return new Promise<void>((resolve) => (release = resolve))
      },
    })
    for (const [id, index] of [['a', 0], ['b', 1], ['c', 2]] as const) {
      watch.onChunk(start(id))
      watch.onChunk(args(id, slide(index, 1)))
      watch.onChunk(end(id))
    }
    expect(saves).toEqual(['0:0'])
    release()
    await vi.waitFor(() => expect(saves).toHaveLength(2))
    release()
    await watch.done()
    expect(saves).toEqual(['0:0', '0:1 1:1 2:1'])
  })
})

describe('replay', () => {
  it('rebuilds the draft from the calls the history answered, and counts the renders and frames that worked', () => {
    const { state, usage } = replay(history, '4:5', [10_000])
    expect(state.plan?.title).toBe('Three things')
    // The delete at seq 9 has no answer yet, so it has not happened.
    expect(state.slides.map((s) => s?.layers.map((l) => (l.type === 'html' ? l.name : l.type)) ?? null)).toEqual([['Background', 'Headline'], null, null])
    // The failed render still left slide 0 being checked.
    expect(state.slideStatus).toEqual(['checking', 'queued', 'queued'])
    expect(usage).toEqual({ renders: new Map([[0, 2]]), frames: 5, sheets: 0 })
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

describe('contextParts', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  const source = (n: number) => ({
    sourceId: `s${n}`,
    account: '@dana.cooks',
    caption: `Video ${n}`,
    segments: [{ startMs: 0, endMs: 900, text: `Said in ${n}`, words: [] }],
    sheets: [{ jpeg, startMs: 0, intervalMs: 1000, columns: 4, rows: 4 }],
    durationMs: n * 1000,
  })
  const texts = (parts: ReturnType<typeof contextParts>) => parts.flatMap((p) => (p.type === 'text' ? [p.content] : []))

  it('puts each source under its own header, its transcript and then its sheets, oldest first, before the canvas', () => {
    const parts = contextParts({ sources: [source(1), source(2)] }, '4:5')
    expect(parts.map((p) => p.type)).toEqual(['text', 'text', 'text', 'image', 'text', 'text', 'image', 'text'])
    const [intro, first, firstSheet, , second, secondSheet, , canvas] = parts.map((p) => (p.type === 'text' ? p.content : ''))
    expect(intro).toMatch(/^The board has 2 sources\. Each transcript/)
    expect(first).toBe('Source 1 of 2: a video by @dana.cooks, captioned "Video 1", 1000 ms long.\n\nTranscript:\n[{"startMs":0,"endMs":900,"text":"Said in 1"}]')
    expect(firstSheet).toMatch(/^Source 1, storyboard sheet 1/)
    expect(second).toMatch(/^Source 2 of 2: a video by @dana.cooks, captioned "Video 2", 2000 ms long\.\n\nTranscript:\n.*Said in 2/)
    expect(secondSheet).toMatch(/^Source 2, storyboard sheet 1/)
    expect(canvas).toMatch(/^The canvas is 1080 px wide/)
  })

  it('says the creator\'s words are all there is on a board with no sources, and never invents', () => {
    expect(texts(contextParts({ sources: [] }, '4:5'))).toEqual([`The board has no sources. ${FACTS_RULE}`, expect.stringMatching(/^The canvas is/)])
    expect(FACTS_RULE).toBe("Every fact comes from the sources; with no sources, from the creator's messages; ask rather than invent.")
    expect(SYSTEM_PROMPT).toContain(FACTS_RULE)
  })
})

describe('draftRequest', () => {
  const video = { sources: [{ sourceId: 's1', account: '@dana.cooks', caption: null, segments: [{ startMs: 0, endMs: 900, text: 'Hi', words: [] }], sheets: [], durationMs: 10_000 }] }
  const context = contextParts(video, '1:1')
  const request = (h: StoredMessage[]) => draftRequest('draft-c1', context, h, (key) => `base64:${key}`)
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
    const body = draftRequest('draft-c1', context, history.slice(0, 5), () => undefined)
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
