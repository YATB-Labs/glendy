// A stand-in for Cloudflare AI Gateway and the two models behind it, for local development and verify:flow, so no
// model call spends money. Anthropic Messages plays Glendy's draft loop as a fixed script of tool calls, one per turn,
// told apart by how many answers the conversation already holds: when the request names a style ("in my style, X."),
// list_styles and then get_style for the listed style titled X; then the outline, slide 0 with markup the sanitizer
// trims, a render of slide 0, a fix of slide 0 and slide 1, slide 2, a render of the whole carousel, then finish. It answers with the transcript's lines, and
// reports cache reads the way the API would: a request whose prefix up to a block matches an earlier request's cache
// breakpoint reads that much. OpenAI image edits (Remove captions) answer the input photo with the fixture video's
// burned-in clock blurred away, when ffmpeg is on PATH, and a JPEG comment added. Whisper (an /ai/run with `audio`) answers
// the fixture video's words, so a local conversion never calls the paid remote AI binding. describe_image names a
// library picture "Blue mascot on white".
// A generated image (an /ai/run with `size` or `aspect_ratio`) is a plain gradient of the size and format asked for. GET
// /ai/logs/<cf-aig-log-id> has its cost, as the gateway's log does: the list price of its output, and of the prompt, reference
// and thinking tokens that real calls used (generatedCostUsd).
// Every call is recorded: GET /__fake/requests lists them and POST /__fake/reset clears the list and the controls.
// verify:flow steers it: POST /__fake/fail-next-edit makes the next image edit fail the way a model refusal does,
// POST /__fake/hold-edits holds each image edit until POST /__fake/release-edits, which answers once every held edit
// has been answered, so the slide panel's working state can be seen, reloaded and cancelled without a fixed wait,
// and POST /__fake/slide-delay?ms=N spreads the write_slide inputs of each turn over N ms, so the draft's loading screen
// shows layers arriving as the model writes them, the model thinks for a quarter of that before it writes, and its
// words arrive 150 ms apart. A write_slide input and Glendy's words always stream in small pieces, as the API sends
// them. POST /__fake/stop-next?reason=R ends the next turn with that stop reason, such as max_tokens.
// The editor's chat is a tool loop too, told apart by its make_versions tool: its first turn sends an ask to the
// slides its text numbers ("slide 1", "slides 1 and 3") with make_versions, 1 take each, asks which slide when it
// numbers none, calls add_photo instead when it asks for "the frame at Ns" (that frame full-bleed in front of each
// slide, as a new version), and lists the slide's versions then calls use_version on the newest Glendy made when it
// says "use"; an ask about "styles" calls list_styles and names them, and "my X style" restyles: list_styles, get_style,
// make_versions of every slide with X's instructions as each direction, then use_version with every takeId;
// its last turn answers. Slide takes call a forced tool (tool_choice.name), which the draft never does:
// plan_takes plans as many takes as the ask names, 1 for a refinement of one take, else 3; write_take
// draws a background in a color from the take's name, keeps the parent's first layer and adds the name as a headline;
// check_take finds nothing wrong.
// A forced tool asked to stream answers in 48-character input_json_delta pieces, as the API sends them.
// POST /__fake/draft-questions makes the next draft ask the creator a question with ask_questions first, then write the
// same slides; the question's answer changes nothing.
// POST /__fake/fail-next-take makes the next write_take fail the way a refusal does, and
// POST /__fake/take-delay?ms=N spreads each streamed write_take over N ms (holds an unstreamed one N ms), so takes
// are drawn layer by layer and fill in one at a time.
// Point AI_GATEWAY_BASE_URL in .dev.vars at it. Usage: npm run fake:ai
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { imageSettings, NANO_BANANA, outputCostMicros } from '../src/lib/image-models.ts'

export const FAKE_AI_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 4
const origin = `http://localhost:${FAKE_AI_PORT}`

export type FakeAiRequest =
  | {
      provider: 'anthropic'
      model: string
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
    }
  | { provider: 'openai'; model: string; prompt: string; imageBytes: number }
  | { provider: 'anthropic-tool'; kind: 'ask' | 'plan' | 'take' | 'check' | 'caption' | 'describe'; model: string; failed: boolean }

type Line = { startMs: number; endMs: number; text: string }
type Block = { type: string; text?: string; content?: Block[]; cache_control?: unknown; name?: string; input?: unknown; id?: string; source?: unknown }
type Message = { role: string; content: string | Block[] }
type Call = { name: string; input: object }

const STICKER = '<svg viewBox="0 0 100 100" width="100%" height="100%"><polygon points="50,4 62,38 98,38 69,60 80,96 50,74 20,96 31,60 2,38 38,38" fill="#facc15"></polygon></svg>'
const background = (height: number, fill = '#0f172a') => ({ name: 'Background', left: 0, top: 0, width: 1080, height, html: `<div style="width:100%;height:100%;background:${fill}"></div>` })
const headline = (words: string, top: number) => ({
  name: 'Headline',
  left: 72,
  top,
  width: 936,
  height: 300,
  html: `<p style="margin:0;font-family:'Anton';font-size:84px;line-height:1.05;color:#fff">${words}</p>`,
})

// Whisper's answer for every audio chunk: the words of scripts/fixtures/talking.mp4 (17 s, one chunk), in its shape.
const said = (start: number, end: number, text: string) => {
  const words = text.split(' ')
  const step = (end - start) / words.length
  return { start, end, text: ` ${text}`, words: words.map((word, i) => ({ word: ` ${word}`, start: start + i * step, end: start + (i + 1) * step })) }
}
const FIXTURE_SEGMENTS = [said(0.2, 4, 'This was my week in the Bay.'), said(4.2, 9, 'I met three founders building tools for creators.'), said(9.2, 13, 'Here is what I learned.'), said(13.2, 16.5, 'Ship small and ship often.')]
const FIXTURE_TRANSCRIPT = { text: FIXTURE_SEGMENTS.map((s) => s.text).join(''), transcription_info: { language: 'en' }, segments: FIXTURE_SEGMENTS }

const TAKE_NAMES = ['Big number', 'Myth vs fact', 'Checklist', 'Bold quote', 'Quiet list', 'Split screen']
const TAKE_KIND = { plan_takes: 'plan', write_take: 'take', check_take: 'check', write_caption: 'caption', describe_image: 'describe' } as const

/** A library picture's description: named "Blue mascot on white", and its file name kept when it already says something. */
function fakeDescribe(said: string) {
  const fileName = said.match(/The file name is "(.*)"\./)?.[1] ?? ''
  const nameIsDescriptive = !/^(img|image|screenshot|dsc|photo)[\s_(-]|^[0-9a-f-]{16,}\./i.test(fileName)
  return { title: 'Blue mascot on white', nameIsDescriptive, description: 'A blue bean mascot with two dark eyes and a tilted smile on a white background.', tags: ['mascot', 'blue', 'logo'], colors: ['#548cff', '#ffffff'], visibleText: '' }
}

function fakeCaption(said: string): { caption: string } {
  const firstSlide = said.match(/^1\.\s*(.+)$/m)?.[1]?.trim()
  const platform = said.match(/^Target platform:\s*(.+)$/m)?.[1]?.trim()
  const maxMatch = said.match(/^Maximum length:\s*(\d+)\s*characters$/m)
  const maxLength = maxMatch ? Number(maxMatch[1]) : 2200
  const topic = firstSlide && firstSlide !== '(no words)' ? firstSlide : 'this carousel'
  const base = platform ? `${topic} — tailored for ${platform}. Swipe through the full breakdown.` : `${topic}. Swipe through the full breakdown.`
  return { caption: base.slice(0, Math.max(1, maxLength)) }
}

/** The tool results a request carries, oldest first, as text. */
const toolResults = (messages: Message[]) =>
  messages.flatMap((m) => (typeof m.content === 'string' ? [] : m.content.filter((b) => b.type === 'tool_result'))).map((b) => (Array.isArray(b.content) ? b.content.map((c) => c.text ?? '').join('') : String(b.content ?? '')))

/**
 * A turn of the editor's chat loop. No slide number asks which slide with ask_questions, then goes on with the slide the
 * creator picked, or changes nothing when they skip. "Use the new version" lists the slide's versions,
 * then uses the newest one Glendy made. "The frame at Ns" adds that frame to each slide named, full-bleed, zoomed in and
 * faded, in front, as a new version. "Styles" lists the creator's styles, and "my X style" restyles every slide in X with the generic tools.
 * Anything else makes 1 Light mode version of each. The last turn answers.
 */
function fakeAskTurn(messages: Message[], isBoard = false): { say: string | null; calls: Call[] } {
  const first = messages[0]?.content
  const blocks = (typeof first === 'string' ? [{ type: 'text', text: first }] : (first ?? [])).flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []))
  const ask = blocks.at(-1) ?? ''
  const context = blocks.slice(0, -1).join('\n\n')
  let turn = messages.filter((m) => m.role === 'assistant').length + 1
  if (/\bstyles\b/i.test(ask)) {
    if (turn === 1) return { say: null, calls: [{ name: 'list_styles', input: {} }] }
    const listed = JSON.parse(toolResults(messages)[0]?.split('\n')[1] ?? '[]') as { title: string }[]
    return { say: `you have ${new Intl.ListFormat('en').format(listed.map((s) => s.title))}.`, calls: [] }
  }
  // The board chat's scheduling tools: "schedule ..." lists the accounts and schedules to the first, 40 days out;
  // "cancel the scheduled post" lists the posts and cancels the newest.
  if (isBoard && /\bschedule\b/i.test(ask)) {
    if (turn === 1) return { say: null, calls: [{ name: 'list_post_targets', input: {} }] }
    if (turn === 2) {
      const [target] = (JSON.parse(toolResults(messages)[0] ?? '{}') as { targets?: { accountId: string }[] }).targets ?? []
      const at = new Date(Date.now() + 40 * 86_400_000).toISOString()
      return { say: null, calls: [{ name: 'schedule_post', input: { scheduledAt: at, caption: 'Three tips for better salt', targets: [{ accountId: target?.accountId ?? 'none' }] } }] }
    }
    return { say: 'Scheduled it for 40 days from now.', calls: [] }
  }
  if (isBoard && /\bcancel\b/i.test(ask)) {
    if (turn === 1) return { say: null, calls: [{ name: 'list_posts', input: {} }] }
    if (turn === 2) {
      const [post] = (JSON.parse(toolResults(messages)[0] ?? '{}') as { posts?: { id: string }[] }).posts ?? []
      return { say: null, calls: [{ name: 'cancel_scheduled_post', input: { postId: post?.id ?? 'none' } }] }
    }
    return { say: 'Canceled the scheduled post.', calls: [] }
  }
  if (isBoard) {
    if (turn > 1) return { say: 'Added a new slide to the board — drag it into the Final Carousel whenever you like it.', calls: [] }
    const label = ask.replace(/^(create|make|add)\s+(a\s+)?(new\s+)?(slide|frame)\s*(about|for|with)?\s*/i, '').trim() || 'New slide idea'
    const idSeed = createHash('sha256').update(`${ask}-${messages.length}`).digest('hex')
    return {
      say: null,
      calls: [
        {
          name: 'create_frame',
          input: {
            frames: [
              {
                layers: [
                  { id: `ly_${idSeed.slice(0, 10)}`, type: 'shape', shape: 'rect', x: 0, y: 0, w: 1, h: 1.25, rotation: 0, opacity: 1, fill: '#18181b' },
                  {
                    id: `ly_${idSeed.slice(10, 20)}`,
                    type: 'text',
                    x: 0.08,
                    y: 0.35,
                    w: 0.84,
                    rotation: 0,
                    opacity: 1,
                    text: label.slice(0, 120),
                    font: 'TikTok Sans',
                    size: 0.075,
                    weight: 800,
                    color: '#ffffff',
                    align: 'center',
                    outline: null,
                    background: null,
                  },
                ],
              },
            ],
          },
        },
      ],
    }
  }
  const name = ask.match(/\bmy\s+(.+?)\s+style\b/i)?.[1]
  if (name) {
    if (turn === 1) return { say: null, calls: [{ name: 'list_styles', input: {} }] }
    const [listed, read, made, used] = toolResults(messages)
    const styles = JSON.parse(listed?.split('\n')[1] ?? '[]') as { id: string; title: string }[]
    const style = styles.find((s) => s.title.toLowerCase() === name.toLowerCase())
    if (!style) return { say: `Which style do you mean: ${styles.map((s) => s.title).join(' or ')}?`, calls: [] }
    if (turn === 2) return { say: null, calls: [{ name: 'get_style', input: { styleId: style.id } }] }
    if (turn === 3) {
      const count = Number(context.match(/The carousel's (\d+) slides/)?.[1] ?? 0)
      const instructions = read?.match(/<style_instructions>\n([\s\S]*?)\n<\/style_instructions>/)?.[1] ?? ''
      const direction = `${instructions} Keep the slide's words and photos.`.trim()
      return { say: null, calls: [{ name: 'make_versions', input: { slides: Array.from({ length: count }, (_, i) => ({ slide: i + 1, takes: [{ name: style.title, direction }] })) } }] }
    }
    const versions = (JSON.parse(made ?? '{}') as { slides?: { versions: { takeId: string }[] }[] }).slides?.flatMap((s) => s.versions) ?? []
    if (turn === 4) return { say: null, calls: [{ name: 'use_version', input: { takeIds: versions.map((v) => v.takeId) } }] }
    return { say: (JSON.parse(used ?? '{}') as { ok?: boolean }).ok ? `restyled all ${versions.length} slides in ${style.title}.` : `I could not restyle the slides in ${style.title}.`, calls: [] }
  }
  let numbers = [...(ask.match(/\bslides?\s+\d+(?:\s*(?:,|and|&)\s*\d+)*/i)?.[0].matchAll(/\d+/g) ?? [])].map(Number)
  if (!numbers.length) {
    const count = context.match(/The carousel's (\d+) slides/)?.[1] ?? '3'
    const options = Array.from({ length: Number(count) }, (_, i) => `Slide ${i + 1}`)
    if (turn === 1) return { say: null, calls: [{ name: 'ask_questions', input: { intro: 'Quick check before I change anything:', questions: [{ header: 'Slide', prompt: 'Which slide do you mean?', kind: 'single', options }] } }] }
    numbers = [...(toolResults(messages)[0]?.match(/Slide (\d+)/)?.slice(1) ?? [])].map(Number)
    if (!numbers.length) return { say: 'Okay, I left the slides as they are.', calls: [] }
    turn--
  }
  const list = new Intl.ListFormat('en').format(numbers.map(String))
  const plural = numbers.length > 1 ? 's' : ''
  const slides = JSON.parse(context.split('canvas:\n')[1]?.split('\n\n')[0] ?? '[]') as { id: string; number: number }[]
  const ids = numbers.flatMap((n) => slides.find((s) => s.number === n)?.id ?? [])
  if (/\buse\b/i.test(ask)) {
    if (turn === 1) return { say: null, calls: ids.map((slideId) => ({ name: 'list_versions', input: { slideId } })) }
    const newest = toolResults(messages).map((r) => (JSON.parse(r) as { versions?: { takeId: string; name: string; origin: string }[] }).versions?.filter((v) => v.origin === 'generated').at(-1))
    if (turn === 2) return { say: null, calls: newest.flatMap((v) => (v ? [{ name: 'use_version', input: { takeIds: [v.takeId] } }] : [])) }
    return { say: `Slide${plural} ${list} now use${plural ? '' : 's'} ${newest.find(Boolean)?.name ?? 'it'}.`, calls: [] }
  }
  const at = ask.match(/frame at (\d+(?:\.\d+)?)\s*s\b/i)
  if (turn > 1) return { say: at ? `Made a version of slide${plural} ${list} with the frame at ${at[1]}s.` : `One version of slide${plural} ${list}.`, calls: [] }
  if (!at) return { say: null, calls: [{ name: 'make_versions', input: { slides: numbers.map((slide) => ({ slide, takes: [{ name: 'Light mode', direction: 'A fake take.' }] })) } }] }
  const height = Number(context.match(/on a 1080 × ([\d.]+) canvas/)?.[1] ?? 1350)
  const source = `frame:${Math.round(Number(at[1]) * 1000)}`
  const box = { left: 0, top: 0, width: 1080, height }
  return {
    say: null,
    calls: ids.map((slideId) => ({ name: 'add_photo', input: { slideId, source, box, crop: { zoom: 1.5, cx: 0.5, cy: 0.4, rotation: 0 }, opacity: 0.85, index: null, fromTakeId: null, name: `Frame at ${at[1]}s` } })),
  }
}

const DRAFT_QUESTIONS = {
  intro: 'Two quick things before I write your slides:',
  questions: [
    { header: 'Goal', prompt: 'What should the carousel do?', kind: 'single', options: ['Teach the steps', 'Tell the story', 'Sell the product'] },
    { header: 'Extras', prompt: 'Anything to add at the end?', kind: 'multi', options: ['Follow for more', 'Save this', 'Link in bio'] },
  ],
}

function fakePlan(text: string) {
  const ask = text.split('The creator says: ')[1] ?? ''
  const parents = (text.split('The versions to start from:\n')[1]?.split('\n\n')[0] ?? '1.').split('\n').length
  if (/thank/i.test(ask)) return { reply: 'Glad it helps.', groups: [] }
  const count = Number(ask.match(/\b([1-9])\b/)?.[1] ?? (parents === 1 && /smaller|bigger|make (it|the)/i.test(ask) ? 1 : 3))
  let n = 0
  const groups = Array.from({ length: parents }, (_, p) => ({ parent: p + 1, takes: Array.from({ length: count }, () => ({ name: `${TAKE_NAMES[n % TAKE_NAMES.length]}${n++ >= TAKE_NAMES.length ? ` ${n}` : ''}`, direction: 'A fake take.' })) }))
  return { reply: `${count * parents} ${count * parents === 1 ? 'take' : 'takes'} coming up.`, groups }
}

function fakeTakeSlide(text: string) {
  const name = text.match(/Write the version "([^"]+)"/)?.[1] ?? 'Take'
  const height = Number(text.match(/([\d.]+) px tall/)?.[1] ?? 1350)
  const keep = text.match(/"id":"(ly_[A-Za-z0-9]+)"/)?.[1] ?? null
  const fill = `#${createHash('sha256').update(name).digest('hex').slice(0, 6)}`
  return {
    layers: [
      { ...background(height, fill), keep: null },
      ...(keep ? [{ name: 'Kept', keep, left: 72, top: 72, width: 936, height: 200, html: '' }] : []),
      { ...headline(name, height - 420), keep: null },
    ],
  }
}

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
                { idea: line(0), layout: 'big statement', content: [line(0)] },
                { idea: line(1), layout: 'big number', content: [line(1), '2'] },
                { idea: line(2), layout: 'quote', content: [line(2)] },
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
                { name: 'Sticker', left: 540, top: 80, width: 480, height: 560, html: STICKER },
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
          { name: 'write_slide', input: { index: 0, note: 'headline overflowed', layers: [background(height), headline(line(0), height - 420), { name: 'Sticker', left: 540, top: 80, width: 480, height: 560, html: STICKER }] } },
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
      return { say: null, calls: [{ name: 'write_slide', input: { index: 2, note: null, layers: [background(height), headline(line(2), 700), { name: 'Sticker', left: 300, top: 120, width: 480, height: 520, html: STICKER }] } }] }
    case 6:
      return { say: 'Checking the slides side by side.', calls: [{ name: 'render_carousel', input: {} }] }
    default:
      return { say: null, calls: [{ name: 'finish', input: { summary: 'Three slides: a hook, the point, and a closer. Big Anton type on dark.' } }] }
  }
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

const fakeImage = (size: string, png: boolean) =>
  spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `gradients=s=${size}:c0=0x548CFF:c1=0xFFD166:x0=0:y0=0:n=2`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', png ? 'png' : 'mjpeg', 'pipe:1'], { maxBuffer: 64 * 1024 ** 2 }).stdout

type ImageInput = { prompt: string; images?: string[]; image_input?: string[]; audio?: string; size?: string; quality?: string; aspect_ratio?: string; resolution?: string; output_format?: string }

function generatedCostUsd(model: string, { size, quality, resolution, images = [], image_input = [] }: ImageInput) {
  const [settings, extra] =
    model === NANO_BANANA ? [{ model, resolution }, 8 * 1.5 + image_input.length * 1120 * 1.5 + 256 * 7.5] : [{ model, size, quality }, 14 * 5 + images.length * 1521 * 8]
  return (outputCostMicros(imageSettings.parse(settings)) + extra) / 1_000_000
}

export function startFakeAi(port = FAKE_AI_PORT): Promise<Server> {
  let requests: FakeAiRequest[] = []
  let failNextEdit = false
  let holdEdits = false
  let held: { release: () => void; answered: Promise<void> }[] = []
  let slideDelayMs = 0
  let stopNext: string | null = null
  let failNextTake = false
  let takeDelayMs = 0
  let draftQuestions = false
  const cached = new Set<string>()
  const costs: number[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const json = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    void (async () => {
      if (req.method === 'GET' && url.pathname === '/__fake/requests') return json(200, requests)
      if (req.method === 'POST' && url.pathname === '/__fake/reset') {
        requests = []
        cached.clear()
        failNextEdit = false
        holdEdits = false
        slideDelayMs = 0
        stopNext = null
        failNextTake = false
        takeDelayMs = 0
        draftQuestions = false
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
      if (req.method === 'POST' && url.pathname === '/__fake/draft-questions') {
        draftQuestions = true
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/fail-next-take') {
        failNextTake = true
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/take-delay') {
        takeDelayMs = Number(url.searchParams.get('ms') ?? 0)
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/hold-edits') {
        holdEdits = true
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/release-edits') {
        const released = held
        held = []
        holdEdits = false
        for (const edit of released) edit.release()
        await Promise.all(released.map((edit) => edit.answered))
        return json(200, { released: released.length })
      }
      if (req.method === 'POST' && url.pathname === '/anthropic/v1/messages') {
        const body = JSON.parse(await text(req)) as { model: string; max_tokens: number; stream?: boolean; tools?: { name?: string; strict?: boolean }[]; tool_choice?: { name?: string }; system?: unknown; messages: Message[] }
        const forced = body.tool_choice?.name
        if (forced === 'plan_takes' || forced === 'write_take' || forced === 'check_take' || forced === 'write_caption' || forced === 'describe_image') {
          const kind = TAKE_KIND[forced]
          const said = (typeof body.messages[0]?.content === 'string' ? [{ type: 'text', text: body.messages[0].content }] : (body.messages[0]?.content ?? [])).map((b) => b.text ?? '').join('\n')
          const failed = kind === 'take' && failNextTake
          if (failed) failNextTake = false
          requests.push({ provider: 'anthropic-tool', kind, model: body.model, failed })
          if (failed) return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'fake AI: the model refused this take' } })
          const input = kind === 'plan' ? fakePlan(said) : kind === 'take' ? fakeTakeSlide(said) : kind === 'caption' ? fakeCaption(said) : kind === 'describe' ? fakeDescribe(said) : { problem: null, layers: null }
          const id = `msg_fake_${requests.length}`
          const toolUse = { type: 'tool_use', id: `toolu_fake${requests.length}`, name: forced }
          const inputTokens = Math.max(120, Math.ceil(said.length / 4))
          const outputTokens = Math.max(40, Math.ceil(JSON.stringify(input).length / 4))
          if (!body.stream) {
            if (kind === 'take') await new Promise((resolve) => setTimeout(resolve, takeDelayMs))
            return json(200, {
              id,
              type: 'message',
              role: 'assistant',
              model: body.model,
              content: [{ ...toolUse, input }],
              stop_reason: 'tool_use',
              usage: { input_tokens: inputTokens, output_tokens: outputTokens },
            })
          }
          const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
          const pieces = JSON.stringify(input).match(/[\s\S]{1,48}/g) ?? []
          const wait = kind === 'take' ? takeDelayMs / pieces.length : 0
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(event('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: inputTokens, output_tokens: 1 } } }))
          res.write(event('content_block_start', { index: 0, content_block: { ...toolUse, input: {} } }))
          for (const partial_json of pieces) {
            if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
            res.write(event('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json } }))
          }
          res.write(event('content_block_stop', { index: 0 }))
          return void res.end(event('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: outputTokens } }) + event('message_stop', {}))
        }
        const first = body.messages[0]?.content
        const context: Block[] = typeof first === 'string' ? [{ type: 'text', text: first }] : (first ?? [])
        const info = context.find((b) => b.type === 'text' && b.text?.startsWith('The video is '))?.text ?? ''
        const transcript = info.split('\n\nTranscript:\n')[1]?.split('\n\n')[0] ?? ''
        const lines: Line[] = transcript.startsWith('[') ? JSON.parse(transcript) : []
        const height = Number(context.find((b) => b.text?.startsWith('The canvas is '))?.text?.match(/([\d.]+) px tall/)?.[1] ?? 1350)
        const styleTitle = context.filter((b) => b.type === 'text').at(-1)?.text?.match(/in my style, (.+)\.$/)?.[1] ?? null
        const results = body.messages.flatMap((m) => (typeof m.content === 'string' ? [] : m.content.filter((b) => b.type === 'tool_result')))
        const resultImages = results.reduce((n, r) => n + (Array.isArray(r.content) ? r.content : []).filter((c) => c.type === 'image').length, 0)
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
        const isBoard = (body.tools ?? []).some((t) => t.name === 'create_frame')
        const chat = isBoard || (body.tools ?? []).some((t) => t.name === 'make_versions')
        // A draft that asked writes on as if the question's turn had not been.
        const askedFirst = body.messages.some((m) => typeof m.content !== 'string' && m.content.some((b) => b.type === 'tool_use' && b.name === 'ask_questions'))
        const asking = !chat && turn === 1 && draftQuestions
        if (asking) draftQuestions = false
        const { say, calls } = chat
          ? fakeAskTurn(body.messages, isBoard)
          : asking
            ? { say: 'Before I start:', calls: [{ name: 'ask_questions', input: DRAFT_QUESTIONS }] }
            : scriptedTurn(askedFirst ? turn - 1 : turn, lines, height, styleTitle, listed)
        if (chat) requests.push({ provider: 'anthropic-tool', kind: 'ask', model: body.model, failed: false })
        else requests.push({
          provider: 'anthropic',
          model: body.model,
          turn,
          called: calls.map((c) => c.name),
          strict: Boolean(body.tools?.length) && (body.tools ?? []).every((t) => t.strict === true),
          style,
          styleImages,
          resultImages,
          cacheRead,
          maxTokens: body.max_tokens,
        })
        const id = `msg_fake_${requests.length}`
        const stop = stopNext ?? 'tool_use'
        stopNext = null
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
        const outChars = (say?.length ?? 0) + calls.reduce((n, c) => n + JSON.stringify(c.input).length, 0)
        const outTokens = Math.max(25, Math.ceil(outChars / 4))
        const uncachedIn = sizes.at(-1)! - cacheRead
        const usage = { input_tokens: uncachedIn, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(event('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage } }))
        for (const [text, ms] of blocks) {
          if (ms) await new Promise((resolve) => setTimeout(resolve, ms))
          res.write(text)
        }
        return void res.end(event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: outTokens } }) + event('message_stop', {}))
      }
      if (req.method === 'POST' && url.pathname === '/ai/run') {
        const { model, input } = JSON.parse(await text(req)) as { model: string; input: ImageInput }
        if (input.audio !== undefined) return input.audio ? json(200, FIXTURE_TRANSCRIPT) : json(400, { error: { message: 'audio is required' } })
        const generated = input.size !== undefined || input.aspect_ratio !== undefined
        const image = (input.images ?? input.image_input)?.[0] ?? ''
        if (!image && !generated) return json(400, { error: { message: 'images is required' } })
        const bytes = new Uint8Array(Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64'))
        requests.push({ provider: 'openai', model, prompt: input.prompt, imageBytes: bytes.length })
        let answer = () => {}
        if (holdEdits) {
          const released = new Promise<void>((release) => held.push({ release, answered: new Promise((done) => (answer = done)) }))
          await released
        }
        if (failNextEdit) {
          failNextEdit = false
          json(400, { error: { message: 'fake AI: the image model did not finish' } })
        } else {
          if (generated) res.setHeader('cf-aig-log-id', costs.push(generatedCostUsd(model, input)) - 1)
          json(200, generated ? { state: 'Completed', result: { image: fakeImage(input.size ?? '1024x1024', input.output_format === 'png').toString('base64') } } : { image: editJpeg(bytes).toString('base64') })
        }
        return answer()
      }
      if (req.method === 'GET' && url.pathname.startsWith('/ai/logs/')) return json(200, { cost: costs[Number(url.pathname.slice(9))] })
      json(404, { error: { message: `fake AI has no ${req.method} ${url.pathname}` } })
    })().catch((error: unknown) => res.writeHead(500).end(String(error)))
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeAi()
  console.log(`Fake AI on ${origin}`)
}
