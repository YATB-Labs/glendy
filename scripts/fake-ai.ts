// A stand-in for Cloudflare AI Gateway and the models behind it, for local development and the verify scripts, so no
// model call spends money. Anthropic Messages answers the two tools the app forces: write_caption with a caption from
// the first slide's words, and describe_image, which names a library picture "Blue mascot on white". OpenAI image edits
// (Remove captions) answer the input photo with the fixture video's burned-in clock blurred away, when ffmpeg is on PATH,
// and a JPEG comment added. Whisper (an /ai/run with `audio`) answers the fixture video's words, so a local conversion
// never calls the paid remote AI binding.
// A generated image (an /ai/run with `size` or `aspect_ratio`) is a plain gradient of the size and format asked for. GET
// /ai/logs/<cf-aig-log-id> has its cost, as the gateway's log does: the list price of its output, and of the prompt, reference
// and thinking tokens that real calls used (generatedCostUsd).
// Every call is recorded: GET /__fake/requests lists them and POST /__fake/reset clears the list and the controls.
// POST /__fake/fail-next-edit makes the next image edit fail the way a model refusal does, and POST /__fake/hold-edits
// holds each image edit until POST /__fake/release-edits, which answers once every held edit has been answered, so the
// slide panel's working state can be seen, reloaded and cancelled without a fixed wait.
// Point AI_GATEWAY_BASE_URL in .dev.vars at it. Usage: npm run fake:ai
import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { imageSettings, NANO_BANANA, outputCostMicros } from '../src/lib/image-models.ts'

export const FAKE_AI_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 4
const origin = `http://localhost:${FAKE_AI_PORT}`

export type FakeAiRequest =
  | { provider: 'openai'; model: string; prompt: string; imageBytes: number }
  | { provider: 'anthropic-tool'; kind: 'caption' | 'describe'; model: string }

type Message = { content: string | { type: string; text?: string }[] }

// Whisper's answer for every audio chunk: the words of scripts/fixtures/talking.mp4 (17 s, one chunk), in its shape.
const said = (start: number, end: number, text: string) => {
  const words = text.split(' ')
  const step = (end - start) / words.length
  return { start, end, text: ` ${text}`, words: words.map((word, i) => ({ word: ` ${word}`, start: start + i * step, end: start + (i + 1) * step })) }
}
const FIXTURE_SEGMENTS = [said(0.2, 4, 'This was my week in the Bay.'), said(4.2, 9, 'I met three founders building tools for creators.'), said(9.2, 13, 'Here is what I learned.'), said(13.2, 16.5, 'Ship small and ship often.')]
const FIXTURE_TRANSCRIPT = { text: FIXTURE_SEGMENTS.map((s) => s.text).join(''), transcription_info: { language: 'en' }, segments: FIXTURE_SEGMENTS }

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
  const costs: number[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const json = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    void (async () => {
      if (req.method === 'GET' && url.pathname === '/__fake/requests') return json(200, requests)
      if (req.method === 'POST' && url.pathname === '/__fake/reset') {
        requests = []
        failNextEdit = false
        holdEdits = false
        return json(200, {})
      }
      if (req.method === 'POST' && url.pathname === '/__fake/fail-next-edit') {
        failNextEdit = true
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
        const body = JSON.parse(await text(req)) as { model: string; tool_choice?: { name?: string }; messages: Message[] }
        const name = body.tool_choice?.name
        const kind = name === 'write_caption' ? 'caption' : name === 'describe_image' ? 'describe' : null
        if (!kind) return json(400, { type: 'error', error: { type: 'invalid_request_error', message: `fake AI has no tool ${name}` } })
        const content = body.messages[0]?.content ?? ''
        const said = typeof content === 'string' ? content : content.map((b) => b.text ?? '').join('\n')
        requests.push({ provider: 'anthropic-tool', kind, model: body.model })
        return json(200, {
          id: `msg_fake_${requests.length}`,
          type: 'message',
          role: 'assistant',
          model: body.model,
          content: [{ type: 'tool_use', id: `toolu_fake${requests.length}`, name, input: kind === 'caption' ? fakeCaption(said) : fakeDescribe(said) }],
          stop_reason: 'tool_use',
          usage: { input_tokens: Math.max(120, Math.ceil(said.length / 4)), output_tokens: 40 },
        })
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
