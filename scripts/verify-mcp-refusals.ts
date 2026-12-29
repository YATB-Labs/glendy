// Replays the tool calls agents got wrong in production (GE-80) over JSON-RPC against a fresh local Worker, and counts
// the errors PostHog would record, through a local receiver. Needs no paid API.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { startMcpWorker } from './verify-mcp-worker.ts'

const PORT = process.env.VERIFY_PORT ?? '3155'
const events: { event: string; properties: Record<string, unknown> }[] = []
const receiver = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const raw = body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body
    events.push(...((JSON.parse(raw.toString() || '{}') as { batch?: typeof events }).batch ?? []))
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"results":{}}')
  })
})
await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve))
Object.assign(process.env, {
  BILLING_ENABLED: 'true',
  VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_receiver_only',
  VITE_PUBLIC_POSTHOG_HOST: `http://127.0.0.1:${(receiver.address() as { port: number }).port}`,
})

let failed = false
const check = (label: string, ok: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
  failed ||= !ok
}

const worker = await startMcpWorker(PORT, 'ref')
try {
  const setup = async (name: string, args: object) => (await worker.rpc(1, 'tools/call', { name, arguments: args })).result?.structuredContent as { carousel: { id: string }; conversionId: string; frameIds: string[] }
  const created = await setup('create_carousel', {})
  const carouselId = created.carousel.id
  const conversionId = created.conversionId
  const text = { type: 'text', text: 'Salt', x: 0.1, y: 0.1, w: 0.8, size: 0.08, opacity: 1, font: 'Inter', weight: 700, align: 'left', color: '#ffffff', outline: null, background: null }
  const { frameIds } = await setup('create_frame', { carouselId, frames: [{ layers: [text] }] })
  await setup('update_carousel', { carouselId, ops: [{ op: 'slide.link', slideId: frameIds[0], toIndex: 0, swap: false }] })

  const board = { carouselId, frameId: 'bd_board000' }
  type Replay = { shape: string; productionCalls: number; name: string; args: object; user?: 1 | 2; want: 'ok' | RegExp }
  const replays: Replay[] = [
    { shape: 'list_uploads with no brand', productionCalls: 5, name: 'list_uploads', args: { query: null }, want: 'ok' },
    { shape: 'list_posts with no brand', productionCalls: 1, name: 'list_posts', args: {}, want: 'ok' },
    { shape: 'slot.remove on the blank starter slide', productionCalls: 7, name: 'update_carousel', args: { carouselId, ops: [{ op: 'slot.remove', index: 1 }] }, want: 'ok' },
    { shape: 'uppercase hex color', productionCalls: 3, name: 'create_frame', args: { carouselId, frames: [{ background: '#F5EFE6', layers: [{ ...text, color: '#1E3A8A' }] }] }, want: 'ok' },
    { shape: 'loose layers replaced, sized in px', productionCalls: 1, name: 'update_frame', args: { ...board, layers: [{ ...text, w: 180 }] }, want: /"layers\.0\.w".*1080/ },
    { shape: 'loose layers replaced, sized as told', productionCalls: 0, name: 'update_frame', args: { ...board, layers: [text] }, want: 'ok' },
    { shape: 'aspect 3:4', productionCalls: 1, name: 'update_carousel', args: { carouselId, ops: [{ op: 'doc.setAspect', aspect: '3:4' }] }, want: 'ok' },
    { shape: 'a ratio past 1:3', productionCalls: 0, name: 'update_carousel', args: { carouselId, ops: [{ op: 'doc.setAspect', aspect: '1:4' }] }, want: /WIDTHxHEIGHT.*3 times the other/ },
    { shape: 'op named in `type`', productionCalls: 1, name: 'update_carousel', args: { carouselId, ops: [{ type: 'doc.setAspect', aspect: '4:5' }] }, want: 'ok' },
    { shape: 'replacement layers with no opacity', productionCalls: 1, name: 'update_frame', args: { carouselId, frameId: frameIds[0], layers: [{ type: 'html', name: 'Card', html: '<div>Hi</div>', w: 1, h: 0.2, x: 0, y: 0 }] }, want: 'ok' },
    { shape: 'unknown op named in `type`', productionCalls: 0, name: 'update_carousel', args: { carouselId, ops: [{ type: 'not.an.op', aspect: '4:5' }] }, want: /Name it in \\"op\\"/ },
    { shape: 'upload_media from an Unsplash page', productionCalls: 3, name: 'upload_media', args: { sourceUrl: 'https://unsplash.com/photos/abc/download' }, want: /fetch_failed.*images\.unsplash\.com/ },
    { shape: 'get_photo with an id it can not read', productionCalls: 3, name: 'get_photo', args: { photoId: crypto.randomUUID() }, want: /bad_format.*list_uploads.*get_style/ },
    { shape: 'get_transcript with a carouselId', productionCalls: 1, name: 'get_transcript', args: { videoId: carouselId }, want: /not_found.*not a carouselId/ },
    { shape: 'get_carousel with an unknown id', productionCalls: 2, name: 'get_carousel', args: { carouselId: crypto.randomUUID() }, want: /not_found.*list_carousels/ },
    { shape: 'get_carousel with a conversionId that has one carousel', productionCalls: 3, name: 'get_carousel', args: { carouselId: conversionId }, want: 'ok' },
    { shape: 'create_frame with an unfinished upload', productionCalls: 1, name: 'create_frame', args: { carouselId, frames: [{ layers: [{ type: 'photo', photoId: 'as_pending', x: 0, y: 0, w: 1, h: 1, opacity: 1, crop: { zoom: 1, cx: 0.5, cy: 0.5 } }] }] }, want: /not_ready.*finalize_media_upload/ },
    { shape: 'any tool past the weekly limit', productionCalls: 10, name: 'list_styles', args: {}, user: 2, want: /weekly_free_limit_reached/ },
  ]
  const day = new Date()
  const monday = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', worker.stateDir, '--command', `INSERT INTO agent_call_free_weekly_usage (user_id, week_start_ms, call_count) VALUES ('ref_u2', ${monday}, 100000);
INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key) VALUES ('as_pending', 'ref_b1', 'ref_u1', 'photo', 'upload', 'uploading', 'pending.jpg', 'image/jpeg', 1, 'pending');`], { stdio: 'ignore' })

  let answeredErrors = 0
  let countedErrors = 0
  for (const { shape, productionCalls, name, args, user = 1, want } of replays) {
    events.length = 0
    console.log(`\n${shape} (${productionCalls} in production)\n  -> ${name} ${JSON.stringify(args)}`)
    const { result } = await worker.rpc(user, 'tools/call', { name, arguments: args })
    const answer = JSON.stringify(result?.structuredContent)
    console.log(`  <- ${answer.slice(0, 700)}`)
    for (let i = 0; i < 50 && !events.some((e) => e.event === '$mcp_tool_call'); i++) await new Promise((r) => setTimeout(r, 100))
    const counted = events.find((e) => e.event === '$mcp_tool_call')?.properties
    if (result?.isError) answeredErrors += productionCalls
    if (counted?.$mcp_is_error) countedErrors += productionCalls
    check(want === 'ok' ? 'works' : `says ${String(want)}`, want === 'ok' ? result?.isError === false : result?.isError && want.test(answer))
    if (user === 2) check('is an error to the agent, and limit_reached instead of an error in PostHog', result?.isError && counted?.$mcp_is_error === false && counted.limit_reached === 'weekly_free_limit_reached')
    else check('PostHog agrees with the answer', counted?.$mcp_is_error === result?.isError)
  }
  const total = replays.reduce((n, r) => n + r.productionCalls, 0)
  console.log(`\nOf ${total} replayed production errors, ${answeredErrors} still answer an error and ${countedErrors} still count as one in PostHog.`)
} finally {
  worker.stop()
  receiver.close()
}
console.log(failed ? 'FAIL: verify-mcp-refusals' : 'PASS: verify-mcp-refusals')
process.exit(failed ? 1 : 0)
