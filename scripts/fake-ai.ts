// A stand-in for Cloudflare AI Gateway and the two models behind it, for local development and verify:flow, so no
// model call spends money. Anthropic Messages plays Glendy on a board, told apart by its create_carousel tool: one call
// per style the creator's message names ("in my style, X." or "one in each of my styles: "X", "Y".", or one with no
// style), then a line saying so; when the message tags carousels or slides (its "Tagged:" line), an edit_carousel call
// per carousel instead, or a vary_slide call per tagged slide when it asks for versions ("2 versions"). It plays an edit
// task, told apart by its apply_ops tool, as one apply_ops that adds " (edited)" to the carousel's title, then finish; a
// vary task, told apart by its brief, as one apply_ops that adds copies of the slide with new ids as its alternates. It plays each carousel's draft loop as a fixed script of tool calls, one per turn,
// told apart by how many answers the conversation already holds: when the brief names a style (`Use my style "X".`),
// list_styles and then get_style for the listed style titled X; then the outline, slide 0 with markup the sanitizer
// trims, a render of slide 0, a fix of slide 0 and slide 1, slide 2, a render of the whole carousel, then finish. It answers with the transcript's lines, and
// reports cache reads the way the API would: a request whose prefix up to a block matches an earlier request's cache
// breakpoint reads that much. OpenAI image edits (Remove captions) answer the input photo with the fixture video's
// burned-in clock blurred away, when ffmpeg is on PATH, and a JPEG comment added.
// Every call is recorded: GET /__fake/requests lists them and POST /__fake/reset clears the list and the controls.
// verify:flow steers it: POST /__fake/fail-next-edit makes the next image edit fail the way a model refusal does,
// POST /__fake/edit-delay?ms=N holds each image edit N ms so the slide panel's working state can be seen and cancelled,
// and POST /__fake/slide-delay?ms=N spreads the write_slide inputs of each turn over N ms, so the draft's loading screen
// shows layers arriving as the model writes them, the model thinks for a quarter of that before it writes, and its
// words arrive 150 ms apart. A write_slide input and Glendy's words always stream in small pieces, as the API sends
// them. POST /__fake/stop-next?reason=R ends the next draft turn with that stop reason, such as max_tokens.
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
      /** Glendy on the board, a carousel's draft, or an edit task. */
      agent: 'board' | 'draft' | 'edit'
      /** 1 for the first turn of a conversation. */
      turn: number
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
      /** The header of every source the request carries ("Source 1 of 2: a video by @x, …"), oldest first. */
      sources: string[]
      /** On a board: the creator's messages the request carries, and its list of the board's carousels. */
      asks?: number
      carousels?: string
    }
  | { provider: 'openai'; model: string; prompt: string; imageBytes: number }

type Line = { startMs: number; endMs: number; text: string }
type Block = { type: string; text?: string; content?: Block[]; cache_control?: unknown; name?: string; input?: unknown; id?: string; source?: unknown }
type Message = { role: string; content: string | Block[] }
type Call = { name: string; input: object }

const PERSON = '<svg viewBox="0 0 100 100" width="100%" height="100%"><circle cx="50" cy="38" r="18" fill="#e2e8f0"></circle></svg>'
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

/** Glendy's turn `turn` of the script: what it says, and the tools it calls. */
function fakeTurn(turn: number, lines: Line[], height: number): { say: string | null; calls: Call[] } {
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
              layers: [
                background(height),
                // An image, a class and a url() for the sanitizer to take out.
                { ...headline(line(0), height - 520), html: `<p class="big" style="margin:0;font-family:'Anton';font-size:84px;color:#fff;background:url(https://evil.co/x.png)">${line(0)}<img src="https://evil.co/me.png"></p>` },
                { name: 'Person', role: 'person', left: 540, top: 80, width: 480, height: 560, html: PERSON },
              ],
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
          { name: 'write_slide', input: { index: 0, note: 'headline overflowed', layers: [background(height), headline(line(0), height - 420), { name: 'Person', role: 'person', left: 540, top: 80, width: 480, height: 560, html: PERSON }] } },
          {
            name: 'write_slide',
            input: {
              index: 1,
              note: null,
              layers: [
                background(height, '#548cff'),
                headline(line(1), 120),
                {
                  name: 'Badge',
                  role: null,
                  left: 72,
                  top: height - 220,
                  width: 120,
                  height: 120,
                  html: '<svg viewBox="0 0 120 120" width="100%" height="100%"><defs><linearGradient id="badge"><stop offset="0" stop-color="#0f172a"></stop><stop offset="1" stop-color="#3157d0"></stop></linearGradient></defs><circle cx="60" cy="60" r="60" fill="url(#badge)"></circle><text x="60" y="78" text-anchor="middle" font-family="Inter" font-size="52" font-weight="800" fill="#fff">2</text></svg>',
                },
              ],
            },
          },
        ],
      }
    case 5:
      return { say: null, calls: [{ name: 'write_slide', input: { index: 2, note: null, layers: [background(height), headline(line(2), 700), { name: 'Person', role: 'person', left: 300, top: 120, width: 480, height: 520, html: PERSON }] } }] }
    case 6:
      return { say: 'Checking the slides side by side.', calls: [{ name: 'render_carousel', input: {} }] }
    default:
      return { say: null, calls: [{ name: 'finish', input: { summary: 'Three slides: a hook with you on it, the point, and a closer. Big Anton type on dark.' } }] }
  }
}

/**
 * Glendy's answer on a board to the creator's newest message: a carousel per style it names (in Convert's words, or in
 * quotes), then a line once they started. A message that asks for no carousel gets a line back.
 */
function boardTurn(turn: number, request: string, tagged: string | null): { say: string | null; calls: Call[] } {
  if (turn > 1) return { say: 'On it. Each carousel shows on the board as it starts.', calls: [] }
  const versions = request.match(/(\d+)?\s*(?:versions|variants|alternatives)/i)
  if (tagged && versions) {
    const slides = [...tagged.matchAll(/slide id ([^,]+), carousel id ([^)]+)\)/g)].map((m) => ({ slideId: m[1], carouselId: m[2] }))
    return { say: null, calls: slides.map((s) => ({ name: 'vary_slide', input: { ...s, count: Number(versions[1] ?? 2), brief: request } })) }
  }
  if (tagged) {
    const ids = [...new Set([...tagged.matchAll(/(?:\(id |carousel id )([^,)]+)/g)].map((m) => m[1]))]
    return { say: null, calls: ids.map((carouselId) => ({ name: 'edit_carousel', input: { carouselId, brief: request } })) }
  }
  if (!/carousel/i.test(request)) return { say: 'Happy to help! Ask me for a carousel and I will start one on the board.', calls: [] }
  const many = request.match(/each of my styles: (.+)\.$/)?.[1]
  const titles = many ? [...many.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [request.match(/in my style, (.+)\.$/)?.[1] ?? request.match(/"([^"]+)"/)?.[1] ?? null]
  return { say: null, calls: titles.map((style) => ({ name: 'create_carousel', input: { brief: 'Turn this video into an Instagram carousel.', style, aspect: null } })) }
}

/**
 * The creator's newest message on a board, the last user message with words, with its Tagged line if it has one, and
 * how many model turns Glendy took since.
 */
function newestAsk(messages: Message[]): { request: string; tagged: string | null; turn: number } {
  const at = messages.map((m) => m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type === 'text'))).lastIndexOf(true)
  const content = messages[at]?.content ?? ''
  const texts = typeof content === 'string' ? [content] : content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []))
  return { request: texts.at(-1) ?? '', tagged: texts.find((t) => t.startsWith('Tagged: ')) ?? null, turn: messages.slice(at + 1).filter((m) => m.role === 'assistant').length + 1 }
}

const fakeId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`

/**
 * An edit task's turn: one apply_ops that marks the carousel's title as edited, then finish. A vary task's brief
 * ("Make N new versions of slide … (slide id X)") gets N copies of slide X with new ids, added as its alternates.
 */
function editTurn(turn: number, messages: Message[]): { say: string | null; calls: Call[] } {
  const said = messages.flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.flatMap((b) => (b.text ? [b.text] : []))))
  const vary = said.map((t) => t.match(/^Make (\d+) new versions of slide .*\(slide id ([^)]+)\)/)).find(Boolean)
  if (turn > 1) return { say: null, calls: [{ name: 'finish', input: { summary: vary ? `Made ${vary[1]} versions.` : 'Marked the title as edited.' } }] }
  const shown = said.find((t) => t.startsWith('The carousel is '))
  const { title, slides = [] } = JSON.parse(shown?.slice(shown.indexOf('\n') + 1) ?? '{}') as { title?: string; slides?: { id: string; layers: { id: string }[] }[] }
  if (vary) {
    const slide = slides.find((sl) => sl.id === vary[2])
    const copy = () => ({ id: fakeId('sl'), layers: (slide?.layers ?? []).map((l) => ({ ...l, id: fakeId('ly') })) })
    const ops = Array.from({ length: Number(vary[1]) }, () => ({ op: 'slide.addAlternate', slideId: vary[2], slide: copy() }))
    return { say: 'Trying a few takes on that slide.', calls: [{ name: 'apply_ops', input: { ops } }] }
  }
  return { say: 'Punching up the title.', calls: [{ name: 'apply_ops', input: { ops: [{ op: 'doc.setTitle', title: `${title ?? 'Carousel'} (edited)`.slice(0, 120) }] } }] }
}

/** The script with the style steps first when the request names a style: list_styles, then get_style for the listed style of that title. */
function scriptedTurn(turn: number, lines: Line[], height: number, styleTitle: string | null, listed: string | null): { say: string | null; calls: Call[] } {
  if (!styleTitle) return fakeTurn(turn, lines, height)
  if (turn === 1) return { say: `Looking for your style, ${styleTitle}.`, calls: [{ name: 'list_styles', input: {} }] }
  if (turn === 2) {
    const styles = JSON.parse(listed?.split('\n')[1] ?? '[]') as { id: string; title: string }[]
    return { say: null, calls: [{ name: 'get_style', input: { styleId: styles.find((s) => s.title === styleTitle)?.id ?? 'missing' } }] }
  }
  return fakeTurn(turn - 2, lines, height)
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
        const agent = body.tools?.some((t) => t.name === 'create_carousel') ? 'board' : body.tools?.some((t) => t.name === 'apply_ops') ? 'edit' : 'draft'
        const first = body.messages[0]?.content
        const context: Block[] = typeof first === 'string' ? [{ type: 'text', text: first }] : (first ?? [])
        const sources = context.flatMap((b) => (b.type === 'text' && /^Source \d+ of \d+:/.test(b.text ?? '') ? [b.text ?? ''] : []))
        const info = sources[0] ?? ''
        const transcript = info.split('\n\nTranscript:\n')[1]?.split('\n\n')[0] ?? ''
        const lines: Line[] = transcript.startsWith('[') ? JSON.parse(transcript) : []
        const height = Number(context.find((b) => b.text?.startsWith('The canvas is '))?.text?.match(/(\d+) px tall/)?.[1] ?? 1350)
        const request = context.filter((b) => b.type === 'text').at(-1)?.text ?? ''
        const styleTitle = request.match(/my style "(.+)"\.$/)?.[1] ?? request.match(/in my style, (.+)\.$/)?.[1] ?? null
        // A tool result's content is a string or blocks; read it as blocks.
        const results = body.messages
          .flatMap((m) => (typeof m.content === 'string' ? [] : m.content.filter((b) => b.type === 'tool_result')))
          .map((r): Block => {
            const content: unknown = r.content
            return typeof content === 'string' ? { ...r, content: [{ type: 'text', text: content }] } : r
          })
        const resultImages = results.reduce((n, r) => n + (r.content ?? []).filter((c) => c.type === 'image').length, 0)
        const listed = results.flatMap((r) => r.content ?? []).find((c) => c.text?.startsWith("The creator's styles"))?.text ?? null
        const read = results.find((r) => r.content?.[0]?.text?.startsWith('The style "'))
        const style = read?.content?.[0].text ?? null
        const styleImages = (read?.content ?? []).filter((c) => c.type === 'image').length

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
        const asked = newestAsk(body.messages)
        const { say, calls } =
          agent === 'board' ? boardTurn(asked.turn, asked.request, asked.tagged) : agent === 'edit' ? editTurn(turn, body.messages) : scriptedTurn(turn, lines, height, styleTitle, listed)
        requests.push({
          provider: 'anthropic',
          model: body.model,
          agent,
          turn: agent === 'board' ? asked.turn : turn,
          sources: sources.map((s) => s.split('\n')[0]),
          ...(agent === 'board' && {
            asks: body.messages.filter((m) => m.role === 'user' && (typeof m.content === 'string' || m.content.some((b) => b.type === 'text'))).length,
            carousels: context.find((b) => /^The (carousels on the board|board has no carousels)/.test(b.text ?? ''))?.text,
          }),
          called: calls.map((c) => c.name),
          strict: Boolean(body.tools?.length) && (body.tools ?? []).every((t) => t.strict === true),
          style,
          styleImages,
          resultImages,
          cacheRead,
          maxTokens: body.max_tokens,
        })
        const id = `msg_fake_${requests.length}`
        const stop = (agent === 'draft' && stopNext) || (calls.length ? 'tool_use' : 'end_turn')
        if (agent === 'draft') stopNext = null
        const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
        const deltas = (call: Call) => (call.name === 'write_slide' ? (JSON.stringify(call.input).match(/[\s\S]{1,48}/g) ?? []) : [JSON.stringify(call.input)])
        const wait = slideDelayMs / Math.max(1, calls.filter((c) => c.name === 'write_slide').reduce((n, c) => n + deltas(c).length, 0))
        // Each event with how long to wait before sending it.
        // With slide-delay, the model thinks a moment before it writes, and its words arrive a few at a time.
        const think = slideDelayMs / 4
        const words = say?.match(/\S+\s*/g) ?? []
        const blocks: [string, number][] = [
          ...(say
            ? ([
                [event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }), think],
                ...words.map((text): [string, number] => [event('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }), slideDelayMs ? 150 : 0]),
                [event('content_block_stop', { index: 0 }), 0],
              ] as [string, number][])
            : []),
          ...calls.flatMap((call, i): [string, number][] => {
            const index = i + (say ? 1 : 0)
            return [
              [event('content_block_start', { index, content_block: { type: 'tool_use', id: `toolu_fake${requests.length}x${i}`, name: call.name, input: {} } }), i === 0 && !say ? think : 0],
              ...deltas(call).map((partial_json): [string, number] => [event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json } }), call.name === 'write_slide' ? wait : 0]),
              [event('content_block_stop', { index }), 0],
            ]
          }),
        ]
        const usage = { input_tokens: sizes.at(-1)! - cacheRead, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(event('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage } }))
        for (const [text, ms] of blocks) {
          if (ms) await new Promise((resolve) => setTimeout(resolve, ms))
          res.write(text)
        }
        return void res.end(event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } }) + event('message_stop', {}))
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
