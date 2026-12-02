// A stand-in for Cloudflare AI Gateway and the two models behind it, for local development and verify:flow, so no
// model call spends money. Anthropic Messages plays Glendy's draft loop as a fixed script of tool calls, one per turn,
// told apart by how many answers the conversation already holds: when the request names a style ("in my style, X."),
// list_styles and then get_style for the listed style titled X; then the outline, slide 0 with markup the sanitizer
// trims, a render of slide 0, a fix of slide 0 and slide 1, slide 2, a render of the whole carousel, then finish. A
// parallel lead (its tools include design_slides) hands slides 0, 1 and 2 to slide designers after the outline, renders
// the whole carousel, sends slide 2 back with feedback, then finishes. A slide designer (its tools include done) writes
// the slide its brief names, renders it, then calls done; slide 0's writes it with the markup to trim and fixes it
// after the render, as the serial script does. It answers with the transcript's lines, and
// reports cache reads the way the API would: a request whose prefix up to a block matches an earlier request's cache
// breakpoint reads that much. OpenAI image edits (Remove captions) answer the input photo with the fixture video's
// burned-in clock blurred away, when ffmpeg is on PATH, and a JPEG comment added.
// Every call is recorded: GET /__fake/requests lists them and POST /__fake/reset clears the list and the controls.
// verify:flow steers it: POST /__fake/fail-next-edit makes the next image edit fail the way a model refusal does,
// POST /__fake/edit-delay?ms=N holds each image edit N ms so the slide panel's working state can be seen and cancelled,
// and POST /__fake/slide-delay?ms=N holds each turn that writes a slide, and each turn of a slide designer, N ms so the
// draft's loading screen can be seen mid-build. POST /__fake/stop-next?reason=R ends the next turn with that stop reason, such as max_tokens.
// Point AI_GATEWAY_BASE_URL in .dev.vars at it. Usage: npm run fake:ai
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'

export const FAKE_AI_PORT = 3104
const origin = `http://localhost:${FAKE_AI_PORT}`

export type FakeAiRequest =
  | {
      provider: 'anthropic'
      model: string
      /** 1 for the first turn of a conversation. */
      turn: number
      /** The slide a slide designer's request is for, null for the lead's. */
      slide: number | null
      /** The tools the fake called in its answer. */
      called: string[]
      /** Every tool has a strict schema. */
      strict: boolean
      /** `style` is the text of get_style's answer; `styleImages` counts the images in it, the style's references. */
      style: string | null
      styleImages: number
      /** Images inside tool results: the style's references, and the renders and frames the model sees this turn. */
      resultImages: number
      cacheRead: number
      maxTokens: number
    }
  | { provider: 'openai'; model: string; prompt: string; imageBytes: number }

type Line = { startMs: number; endMs: number; text: string }
type Block = { type: string; text?: string; content?: Block[]; cache_control?: unknown; name?: string; input?: unknown; id?: string; source?: unknown }
type Message = { role: string; content: string | Block[] }
type Call = { name: string; input: object }

export const PERSON = '<svg viewBox="0 0 100 100" width="100%" height="100%"><circle cx="50" cy="38" r="18" fill="#e2e8f0"></circle></svg>'
const background = (height: number, fill = '#0f172a') => ({ name: 'Background', role: null, left: 0, top: 0, width: 1080, height, html: `<div style="width:100%;height:100%;background:${fill}"></div>` })
const headline = (words: string, top: number) => ({
  name: 'Headline',
  role: null,
  left: 72,
  top,
  width: 936,
  height: 300,
  html: `<p style="margin:0;font-family:'Anton';font-size:84px;line-height:1.05;color:#fff">${words}</p>`,
})

const slideOne = (height: number, words: string) => [
  background(height, '#548cff'),
  headline(words, 120),
  {
    name: 'Badge',
    role: null,
    left: 72,
    top: height - 220,
    width: 120,
    height: 120,
    html: '<svg viewBox="0 0 120 120" width="100%" height="100%"><defs><linearGradient id="badge"><stop offset="0" stop-color="#0f172a"></stop><stop offset="1" stop-color="#3157d0"></stop></linearGradient></defs><circle cx="60" cy="60" r="60" fill="url(#badge)"></circle><text x="60" y="78" text-anchor="middle" font-family="Inter" font-size="52" font-weight="800" fill="#fff">2</text></svg>',
  },
]
const slideTwo = (height: number, words: string) => [background(height), headline(words, 700), { name: 'Person', role: 'person', left: 300, top: 120, width: 480, height: 520, html: PERSON }]
const fixedHook = (height: number, words: string) => [background(height), headline(words, height - 420), { name: 'Person', role: 'person', left: 540, top: 80, width: 480, height: 560, html: PERSON }]
const hook = (height: number, words: string) => [
  background(height),
  // An image, a class and a url() for the sanitizer to take out.
  { ...headline(words, height - 520), html: `<p class="big" style="margin:0;font-family:'Anton';font-size:84px;color:#fff;background:url(https://evil.co/x.png)">${words}<img src="https://evil.co/me.png"></p>` },
  { name: 'Person', role: 'person', left: 540, top: 80, width: 480, height: 560, html: PERSON },
]

/** A slide designer's turn `turn` on slide `index`, the same slides the serial script writes, slide 0 fixed after its render. */
export function fakeSlideTurn(turn: number, index: number, lines: Line[], height: number, revising: boolean): { say: string | null; calls: Call[] } {
  const words = lines[index]?.text ?? `Slide ${index + 1}`
  const write = (note: string | null, layers: object[]) => ({ name: 'write_slide', input: { index, note, layers } })
  if (turn === 1) {
    if (revising) return { say: 'Making the quote bigger.', calls: [write('bigger quote', slideTwo(height, words))] }
    return { say: null, calls: [write(null, [hook, slideOne, slideTwo][Math.min(index, 2)](height, words))] }
  }
  if (turn === 2) return { say: null, calls: [{ name: 'render_slide', input: { index } }] }
  if (turn === 3 && index === 0 && !revising) return { say: 'The headline ran long. Fixing it.', calls: [write('headline overflowed', fixedHook(height, words))] }
  return { say: null, calls: [{ name: 'done', input: { summary: `Slide ${index + 1} follows the look.` } }] }
}

/** A parallel lead's turn `turn`: the outline, the handoff of every slide, a look at the whole carousel, a revision, then finish. */
export function fakeLeadTurn(turn: number, lines: Line[], height: number): { say: string | null; calls: Call[] } {
  switch (turn) {
    case 1:
      return fakeTurn(1, lines, height)
    case 2:
      return { say: 'Handing the slides to the designers.', calls: [{ name: 'design_slides', input: { indices: [0, 1, 2] } }] }
    case 3:
      return { say: 'Checking the slides side by side.', calls: [{ name: 'render_carousel', input: {} }] }
    case 4:
      return { say: null, calls: [{ name: 'revise_slide', input: { index: 2, feedback: 'Make the quote bigger.' } }] }
    default:
      return fakeTurn(7, lines, height)
  }
}

/** Glendy's turn `turn` of the script: what it says, and the tools it calls. */
export function fakeTurn(turn: number, lines: Line[], height: number): { say: string | null; calls: Call[] } {
  const line = (i: number) => lines[i]?.text ?? `Slide ${i + 1}`
  switch (turn) {
    case 1:
      return {
        say: 'Big Anton type on dark slides, one idea per slide.',
        calls: [
          {
            name: 'set_outline',
            input: {
              title: lines[0]?.text.slice(0, 60) || 'Fake carousel',
              look: {
                displayFont: 'Anton',
                bodyFont: 'Inter',
                sizes: { headline: 84, subhead: 56, body: 40, label: 28 },
                colors: { background: '#0f172a', text: '#ffffff', muted: '#94a3b8', accent: '#548cff', highlight: '#facc15' },
                margin: 72,
                background: 'Flat navy, blue on the middle slide.',
                decoration: 'One blue badge with the slide number, bottom left.',
              },
              slides: [
                { idea: line(0), layout: 'big statement over the creator', content: [line(0)], needsPerson: true },
                { idea: line(1), layout: 'big number', content: [line(1), '2'], needsPerson: false },
                { idea: line(2), layout: 'quote', content: [line(2)], needsPerson: true },
              ],
            },
          },
        ],
      }
    case 2:
      return {
        say: null,
        calls: [
          {
            name: 'write_slide',
            input: {
              index: 0,
              note: null,
              layers: hook(height, line(0)),
            },
          },
        ],
      }
    case 3:
      return { say: 'Checking the hook.', calls: [{ name: 'render_slide', input: { index: 0 } }] }
    case 4:
      return {
        say: 'The headline ran long. Fixing it, then slide 2.',
        calls: [
          { name: 'write_slide', input: { index: 0, note: 'headline overflowed', layers: fixedHook(height, line(0)) } },
          { name: 'write_slide', input: { index: 1, note: null, layers: slideOne(height, line(1)) } },
        ],
      }
    case 5:
      return { say: null, calls: [{ name: 'write_slide', input: { index: 2, note: null, layers: slideTwo(height, line(2)) } }] }
    case 6:
      return { say: 'Checking the slides side by side.', calls: [{ name: 'render_carousel', input: {} }] }
    default:
      return { say: null, calls: [{ name: 'finish', input: { summary: 'Three slides: a hook with you on it, the point, and a closer. Big Anton type on dark.' } }] }
  }
}

/** The lead's script with the style steps first when the request names a style: list_styles, then get_style for the listed style of that title. */
function scriptedTurn(turn: number, lines: Line[], height: number, styleTitle: string | null, listed: string | null, parallel: boolean): { say: string | null; calls: Call[] } {
  const script = parallel ? fakeLeadTurn : fakeTurn
  if (!styleTitle) return script(turn, lines, height)
  if (turn === 1) return { say: `Looking for your style, ${styleTitle}.`, calls: [{ name: 'list_styles', input: {} }] }
  if (turn === 2) {
    const styles = JSON.parse(listed?.split('\n')[1] ?? '[]') as { id: string; title: string }[]
    return { say: null, calls: [{ name: 'get_style', input: { styleId: styles.find((s) => s.title === styleTitle)?.id ?? 'missing' } }] }
  }
  return script(turn - 2, lines, height)
}

const strip = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(strip) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'cache_control').map(([k, v]) => [k, strip(v)])) : value

/**
 * The request as a list of pieces in the order the API reads them (tools, system, then every block of every message),
 * each with whether a cache breakpoint ends at it.
 */
function pieces(body: { tools?: unknown[]; system?: unknown; messages: Message[] }) {
  const out: { json: string; breakpoint: boolean }[] = [{ json: JSON.stringify(strip([body.tools, body.system])), breakpoint: false }]
  for (const m of body.messages) {
    const blocks: Block[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content
    // A breakpoint can end a tool result's last block.
    for (const b of blocks) out.push({ json: `${m.role}:${JSON.stringify(strip(b))}`, breakpoint: Boolean(b.cache_control ?? b.content?.at(-1)?.cache_control) })
  }
  return out
}

/** The input JPEG with a COM segment after SOI: still the same picture, but its bytes show the fake edited it. */
export function markJpeg(jpeg: Uint8Array) {
  const comment = Buffer.from('fake-ai: captions removed')
  const segment = Buffer.concat([Buffer.from([0xff, 0xfe, 0, comment.length + 2]), comment])
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)])
}

// The band of the fixture video's frames (scripts/fixtures/make-talking-video.swift) where its clock is drawn, standing
// in for burned-in captions: blurred across the full width so Remove captions shows in a screen recording.
const CAPTION_BAND = '[0]split[a][b];[b]crop=iw:ih*0.26:0:ih*0.40,boxblur=18:8[c];[a][c]overlay=0:H*0.40'

/** The photo with its caption band blurred and marked as edited; marked only when ffmpeg is missing or fails. */
export function editJpeg(jpeg: Uint8Array) {
  const run = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', 'pipe:0', '-filter_complex', CAPTION_BAND, '-frames:v', '1', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'], { input: jpeg, maxBuffer: 64 * 1024 ** 2 })
  return markJpeg(run.status === 0 && run.stdout.length ? run.stdout : jpeg)
}

export function startFakeAi(port = FAKE_AI_PORT): Promise<Server> {
  let requests: FakeAiRequest[] = []
  let failNextEdit = false
  let editDelayMs = 0
  let slideDelayMs = 0
  let stopNext: string | null = null
  const cached = new Set<string>()
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    void (async () => {
      if (req.method === 'GET' && url.pathname === '/__fake/requests') return json(200, requests)
      if (req.method === 'POST' && url.pathname === '/__fake/reset') {
        requests = []
        cached.clear()
        failNextEdit = false
        editDelayMs = 0
        slideDelayMs = 0
        stopNext = null
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/stop-next') {
        stopNext = url.searchParams.get('reason')
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/fail-next-edit') {
        failNextEdit = true
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/slide-delay') {
        slideDelayMs = Number(url.searchParams.get('ms') ?? 0)
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/edit-delay') {
        editDelayMs = Number(url.searchParams.get('ms') ?? 0)
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/anthropic/v1/messages') {
        const body = JSON.parse(await text(req)) as { model: string; max_tokens: number; tools?: { name?: string; strict?: boolean }[]; system?: unknown; messages: Message[] }
        const first = body.messages[0]?.content
        const context: Block[] = typeof first === 'string' ? [{ type: 'text', text: first }] : (first ?? [])
        const info = context.find((b) => b.type === 'text' && b.text?.startsWith('The video is '))?.text ?? ''
        const transcript = info.split('\n\nTranscript:\n')[1]?.split('\n\n')[0] ?? ''
        const lines: Line[] = transcript.startsWith('[') ? JSON.parse(transcript) : []
        const height = Number(context.find((b) => b.text?.startsWith('The canvas is '))?.text?.match(/(\d+) px tall/)?.[1] ?? 1350)
        const styleTitle = context.filter((b) => b.type === 'text').at(-1)?.text?.match(/in my style, (.+)\.$/)?.[1] ?? null
        const results = body.messages.flatMap((m) => (typeof m.content === 'string' ? [] : m.content.filter((b) => b.type === 'tool_result')))
        const resultImages = results.reduce((n, r) => n + (r.content ?? []).filter((c) => c.type === 'image').length, 0)
        const listed = results.flatMap((r) => r.content ?? []).find((c) => c.text?.startsWith("The creator's styles"))?.text ?? null
        // The lead reads the style in get_style's answer; a slide designer, in its handoff, before the outline.
        const handoff = context.findIndex((b) => b.text?.startsWith('The style "'))
        const read = results.find((r) => r.content?.[0]?.text?.startsWith('The style "'))?.content ?? (handoff >= 0 ? context.slice(handoff, context.findIndex((b) => b.text?.startsWith("The carousel's outline"))) : [])
        const style = read[0]?.text ?? null
        const styleImages = read.filter((c) => c.type === 'image').length

        // The longest prefix an earlier request cached, then this request's breakpoints for the next one.
        const parts = pieces(body)
        const hashes: string[] = []
        const sizes: number[] = []
        for (const [i, p] of parts.entries()) {
          hashes.push(createHash('sha256').update(`${hashes[i - 1] ?? ''}${p.json}`).digest('hex'))
          sizes.push((sizes[i - 1] ?? 0) + Math.ceil(p.json.length / 4))
        }
        let hit = hashes.length - 1
        while (hit >= 0 && !cached.has(hashes[hit])) hit--
        const cacheRead = hit < 0 ? 0 : sizes[hit]
        parts.forEach((p, i) => p.breakpoint && cached.add(hashes[i]))

        const turn = body.messages.filter((m) => m.role === 'assistant').length + 1
        const toolNames = new Set((body.tools ?? []).map((t) => t.name))
        // A slide designer's brief opens its second message.
        const brief = body.messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : [])))).find((t) => t.startsWith('You are designing slide '))
        const slide = toolNames.has('done') && brief ? Number(brief.match(/^You are designing slide (\d+)/)?.[1]) : null
        const { say, calls } =
          slide === null ? scriptedTurn(turn, lines, height, styleTitle, listed, toolNames.has('design_slides')) : fakeSlideTurn(turn, slide, lines, height, brief?.includes("Glendy's feedback") ?? false)
        requests.push({
          provider: 'anthropic',
          model: body.model,
          turn,
          slide,
          called: calls.map((c) => c.name),
          strict: Boolean(body.tools?.length) && (body.tools ?? []).every((t) => t.strict === true),
          style,
          styleImages,
          resultImages,
          cacheRead,
          maxTokens: body.max_tokens,
        })
        // Numbered before the delay, so requests in flight together never share an id.
        const n = requests.length
        if (slide !== null || calls.some((c) => c.name === 'write_slide')) await new Promise((resolve) => setTimeout(resolve, slideDelayMs))
        const id = `msg_fake_${n}`
        const stop = stopNext ?? 'tool_use'
        stopNext = null
        const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
        const blocks = [
          ...(say ? [event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }), event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: say } }), event('content_block_stop', { index: 0 })] : []),
          ...calls.flatMap((call, i) => {
            const index = i + (say ? 1 : 0)
            return [
              event('content_block_start', { index, content_block: { type: 'tool_use', id: `toolu_fake${n}x${i}`, name: call.name, input: {} } }),
              event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } }),
              event('content_block_stop', { index }),
            ]
          }),
        ]
        const usage = { input_tokens: sizes.at(-1)! - cacheRead, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        return void res.end(
          event('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage } }) +
            blocks.join('') +
            event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }) +
            event('message_stop', {}),
        )
      }
      if (req.method === 'POST' && url.pathname === '/ai/run') {
        const { model, input } = JSON.parse(await text(req)) as { model: string; input: { prompt: string; images?: string[] } }
        const image = input.images?.[0]
        if (!image) return json(400, { error: { message: 'images is required' } })
        const bytes = new Uint8Array(Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64'))
        requests.push({ provider: 'openai', model, prompt: input.prompt, imageBytes: bytes.length })
        await new Promise((resolve) => setTimeout(resolve, editDelayMs))
        if (failNextEdit) {
          failNextEdit = false
          return json(400, { error: { message: 'fake AI: the image model did not finish' } })
        }
        return json(200, { image: editJpeg(bytes).toString('base64') })
      }
      json(404, { error: { message: `fake AI has no ${req.method} ${url.pathname}` } })
    })().catch((error: unknown) => res.writeHead(500).end(String(error)))
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeAi()
  console.log(`Fake AI on ${origin}`)
}
