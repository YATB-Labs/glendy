// Follows the hand-off prompt's steps as an agent would, over the local MCP endpoint, on one blank board.
// Usage: node agent-run.mjs <base> <tokenFile> <carouselId>
import { readFileSync } from 'node:fs'
const [base, tokenFile, carouselId] = process.argv.slice(2)
const token = readFileSync(tokenFile, 'utf8').trim()
let n = 0
async function call(name, args) {
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }),
  })
  const body = await res.text()
  const msg = JSON.parse(body.match(/\{[\s\S]*\}/)[0])
  if (msg.error) throw new Error(`${name}: ${JSON.stringify(msg.error)}`)
  const text = msg.result.content.find((c) => c.type === 'text')?.text
  const out = text ? JSON.parse(text) : msg.result
  if (msg.result.isError || out.ok === false) throw new Error(`${name}: ${text}`)
  return { out, images: msg.result.content.filter((c) => c.type === 'image').length }
}
const step = (s) => console.log(`ok   ${s}`)
const text = (t, y, size, weight = 800) => ({ type: 'text', x: 0.08, y, w: 0.84, opacity: 1, text: t, font: 'Archivo Black', size, weight, color: '#ffffff', align: 'left', outline: null, background: null })

// The prompt: "If videoStatus isn't "ready", wait 10 seconds and read it again."
let board = (await call('get_carousel', { carouselId })).out
const seen = [board.videoStatus]
while (board.videoStatus !== 'ready') {
  if (board.videoStatus === 'failed') throw new Error(`videoStatus failed: ${board.videoErrorCode}`)
  await new Promise((r) => setTimeout(r, 10000))
  board = (await call('get_carousel', { carouselId })).out
  if (seen.at(-1) !== board.videoStatus) seen.push(board.videoStatus)
}
step(`1. get_carousel: videoStatus ${seen.join(' → ')}, videoId ${board.videoId}, url ${board.url}, ${board.slides.length} slide(s)`)
const empty = board.slides[0].id
const { out: transcript } = await call('get_transcript', { videoId: board.videoId })
step(`2. get_transcript: ${transcript.lines.length} lines, first “${transcript.lines[0]?.text ?? ''}”`)
const { out: frame } = await call('cut_frame', { carouselId, timeMs: 1000 })
const { out: made } = await call('create_frame', {
  carouselId,
  batchId: crypto.randomUUID(),
  frames: [
    { background: '#18181b', layers: [text('3 things I’d tell new founders', 0.55, 0.09)] },
    { background: '#548cff', layers: [{ type: 'photo', photoId: frame.photoId, x: 0, y: 0, w: 1, h: 1, opacity: 1, crop: { zoom: 1, cx: 0.5, cy: 0.5, rotation: 0 } }, text('1. Talk to users before you write code.', 0.7, 0.07)] },
    { background: '#18181b', layers: [text('Follow for part 2', 0.45, 0.09)] },
  ],
})
step(`3. cut_frame ${frame.photoId} at ${frame.timeMs}ms, create_frame: ${made.frameIds.join(', ')}`)
await call('update_carousel', {
  carouselId,
  batchId: crypto.randomUUID(),
  ops: [...made.frameIds.map((slideId, toIndex) => ({ op: 'slide.link', slideId, toIndex, swap: false })), { op: 'slide.remove', slideId: empty }],
})
const { out: after } = await call('get_carousel', { carouselId })
step(`4. update_carousel: Final Carousel is ${after.slides.map((s) => s.id).join(', ')} (revision ${after.revision})`)
for (const s of after.slides) {
  const { images } = await call('get_frame', { carouselId, frameId: s.id })
  if (!images) throw new Error(`get_frame ${s.id} returned no image`)
}
step(`5. get_frame on each of the ${after.slides.length} slides returned an image`)
console.log(`url: ${after.url}`)
