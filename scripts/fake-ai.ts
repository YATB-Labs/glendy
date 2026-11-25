// A stand-in for Cloudflare AI Gateway and the two models behind it, for local development and verify:flow, so no
// model call spends money. Anthropic Messages (the carousel draft) answers a deterministic structured draft built from
// the transcript in the request. OpenAI image edits (Remove captions) answer the input photo with the fixture video's burned-in clock blurred away, when ffmpeg is on PATH, and a JPEG comment added.
// Every call is recorded: GET /__fake/requests lists them and POST /__fake/reset clears the list and the controls.
// verify:flow steers image edits: POST /__fake/fail-next-edit makes the next one fail the way a model refusal does, and
// POST /__fake/edit-delay?ms=N holds each answer N ms so the slide panel's working state can be seen and cancelled.
// Point AI_GATEWAY_BASE_URL in .dev.vars at it. Usage: npm run fake:ai
import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'

export const FAKE_AI_PORT = 3104
const origin = `http://localhost:${FAKE_AI_PORT}`

export type FakeAiRequest =
  /** `style` is the style text part; `styleImages` counts the images after it, the style's references. */
  | { provider: 'anthropic'; model: string; prompt: string; images: number; structured: boolean; style: string | null; styleImages: number }
  | { provider: 'openai'; model: string; prompt: string; imageBytes: number }

type Line = { startMs: number; endMs: number; text: string }
type Block = { type: string; text?: string }

/** One slide per three transcript lines, at the first line's start; a video without speech gets three slides. */
export function fakeDraft(lines: Line[], durationMs: number) {
  const inside = (ms: number) => Math.max(0, Math.min(ms, durationMs - 1))
  const moments = lines.length
    ? Array.from({ length: Math.min(20, Math.ceil(lines.length / 3)) }, (_, i) => ({ timeMs: inside(lines[i * 3].startMs), words: lines[i * 3].text }))
    : [0, 1, 2].map((i) => ({ timeMs: inside(Math.floor((durationMs * i) / 3)), words: '' }))
  return {
    title: lines[0]?.text.slice(0, 60) || 'Fake carousel',
    slides: moments.map(({ timeMs, words }, i) => ({
      timeMs,
      texts:
        i === 0
          ? [
              { text: words || 'Fake slide', x: 0.08, y: 0.12, size: 0.08 },
              { text: 'Written by the fake AI', x: 0.08, y: 0.8, size: 0.05 },
            ]
          : [{ text: words || `Slide ${i + 1}`, x: 0.08, y: 0.7, size: 0.06 }],
    })),
  }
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
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    void (async () => {
      if (req.method === 'GET' && url.pathname === '/__fake/requests') return json(200, requests)
      if (req.method === 'POST' && url.pathname === '/__fake/reset') {
        requests = []
        failNextEdit = false
        editDelayMs = 0
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/fail-next-edit') {
        failNextEdit = true
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/edit-delay') {
        editDelayMs = Number(url.searchParams.get('ms') ?? 0)
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/anthropic/v1/messages') {
        const body = JSON.parse(await text(req)) as { model: string; messages: { content: string | Block[] }[]; output_config?: { format?: { type: string } } }
        const content = body.messages.flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content))
        const texts = content.filter((b) => b.type === 'text').map((b) => b.text ?? '')
        const prompt = texts[0] ?? ''
        const info = texts.find((t) => t.startsWith('The video is '))
        const transcript = info?.split('\n\nTranscript:\n')[1] ?? ''
        const durationMs = Number(info?.match(/^The video is (\d+) ms/)?.[1] ?? 1000)
        const styleAt = content.findIndex((b) => b.type === 'text' && b.text?.startsWith("The creator's style"))
        const style = styleAt < 0 ? null : (content[styleAt].text ?? '')
        const styleImages = styleAt < 0 ? 0 : content.slice(styleAt).filter((b) => b.type === 'image').length
        const images = content.filter((b) => b.type === 'image').length
        requests.push({ provider: 'anthropic', model: body.model, prompt, images, structured: body.output_config?.format?.type === 'json_schema', style, styleImages })
        const lines: Line[] = transcript.startsWith('[') ? JSON.parse(transcript) : []
        // TanStack AI asks for the draft as a streamed message whose text is the JSON.
        const id = `msg_fake_${requests.length}`
        const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        return void res.end(
          event('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }) +
            event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
            event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: JSON.stringify(fakeDraft(lines, durationMs)) } }) +
            event('content_block_stop', { index: 0 }) +
            event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }) +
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
