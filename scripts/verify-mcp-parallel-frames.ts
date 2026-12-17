// Repro for the get_frame outage of 2026-12-17: parallel create_frame calls fill a board with more than 100 photo
// layers (D1 caps a query at 100 bound parameters), then parallel get_frame and a get_carousel must all answer
// HTTP 200 with a result, over real JSON-RPC against a fresh local Worker (`vite dev`, port 3143).
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freshState } from './verify-state.ts'

const PORT = process.env.VERIFY_PORT ?? '3143'
const BASE = `http://localhost:${PORT}`
const MCP_URL = `${BASE}/api/mcp`
const createdDevVars = !existsSync('.dev.vars')
if (createdDevVars) {
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${randomBytes(32).toString('base64')}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`)
  writeFileSync('.dev.vars', content, { mode: 0o600 })
}
const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))
// Two grants, one a board, so neither passes MCP_LIMITER's 120 calls a minute.
const tokens = [1, 2].map(() => `glendy_at_${randomBytes(24).toString('hex')}`)
const hash = (t: string) => createHash('sha256').update(t).digest('hex')
const future = Date.now() + 3600_000
const seed = `
INSERT INTO user (id, name, email, email_verified) VALUES ('pf_u1', 'Ada', 'ada-pf@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('pf_b1', 'pf_u1', 'Ada Studio');
INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('pf_u1', 'Ada', 'creator', ${Date.now()});
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('pf_client', 'Verify', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
${tokens.map((t, i) => `  ('pf_g${i}', 'pf_u1', 'pf_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash(t)}', ${future}, '${hash(t)}r', ${future})`).join(',\n')};`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seed], { stdio: 'ignore' })
let serverLog = ''
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })
for (const out of [server.stdout, server.stderr]) out.on('data', (d: Buffer) => (serverLog += d.toString()))

type Block = { type: string; data?: string; mimeType?: string }
type Called = { status: number; isError?: boolean; result?: Record<string, unknown>; content?: Block[] }
const call = async (name: string, args: Record<string, unknown>, token = tokens[0]): Promise<Called> => {
  const res = await fetch(MCP_URL, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  if (!res.ok) return { status: res.status }
  const { result } = (await res.json()) as { result: { structuredContent: Record<string, unknown>; content: Block[]; isError: boolean } }
  return { status: res.status, isError: result.isError, result: result.structuredContent, content: result.content }
}
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`PASS ${what}`)
}
// A 64×80 white PNG.
const png = execFileSync('node', ['-e', `const z=require('zlib');const w=64,h=80;const raw=Buffer.alloc((w*3+1)*h,255);for(let y=0;y<h;y++)raw[y*(w*3+1)]=0;const c=(t,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]);const crc=Buffer.alloc(4);crc.writeUInt32BE(z.crc32(td));return Buffer.concat([l,td,crc])};const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=2;process.stdout.write(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),c('IHDR',ih),c('IDAT',z.deflateSync(raw)),c('IEND',Buffer.alloc(0))]).toString('base64'))`], { encoding: 'utf8' })

try {
  for (let i = 0; i < 150; i++) if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 300))
  const uploads = await Promise.all([1, 2, 3].map((n) => call('upload_media', { brandId: 'pf_b1', dataBase64: png, fileName: `p${n}.png`, name: `Photo ${n}` })))
  const uploadIds = uploads.map((u) => u.result?.uploadId as string)
  expect(uploadIds.every((id) => id?.startsWith('as_')), `upload_media: ${uploadIds.join(', ')}`)
  const carouselId = ((await call('create_carousel', { brandId: 'pf_b1', title: 'Many photos' })).result as { carousel: { id: string } }).carousel.id

  // Five create_frame calls in parallel, 8 frames each with 3 photo layers: 40 frames, 120 photo layers.
  const photo = (photoId: string, y: number) => ({ type: 'photo', x: 0, y, w: 1, h: 0.33, opacity: 1, photoId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } })
  const batch = (b: number) => Array.from({ length: 8 }, (_, i) => ({ x: i * 1.2, y: 1.3 * (b + 1), background: '#18181b', layers: uploadIds.map((id, k) => photo(id, k * 0.33)) }))
  const made = await Promise.all([0, 1, 2, 3, 4].map((b) => call('create_frame', { carouselId, batchId: crypto.randomUUID(), frames: batch(b) })))
  const frameIds = made.flatMap((m) => (m.result?.frameIds as string[] | undefined) ?? [])
  expect(made.every((m) => m.status === 200 && !m.isError) && frameIds.length === 40, `5 parallel create_frame: ${frameIds.length} frames, revisions ${made.map((m) => m.result?.revision).join(', ')}`)

  const view = await call('get_carousel', { carouselId })
  console.log(`get_carousel -> HTTP ${view.status}, isError ${view.isError}`)
  const picked = frameIds.filter((_, i) => i % 5 === 0)
  const shots = await Promise.all(picked.map((frameId) => call('get_frame', { carouselId, frameId })))
  for (const [i, s] of shots.entries()) {
    const image = s.content?.find((b) => b.type === 'image')
    const bytes = Buffer.from(image?.data ?? '', 'base64')
    console.log(`get_frame ${picked[i]} -> HTTP ${s.status}, isError ${s.isError}, ${s.isError ? JSON.stringify(s.result) : `${bytes.length} byte JPEG`}`)
  }
  expect(view.status === 200 && !view.isError && (view.result?.frames as unknown[] | undefined)?.length === 40, 'get_carousel on a board with 120 photo layers answers HTTP 200 with all 40 frames')
  const jpeg = (s: Called) => { const b = Buffer.from(s.content?.find((x) => x.type === 'image')?.data ?? '', 'base64'); return b[0] === 0xff && b[1] === 0xd8 }
  expect(shots.every((s) => s.status === 200 && !s.isError && jpeg(s)), `${shots.length} parallel get_frame on that board each answer HTTP 200 with a JPEG`)

  // Past 99 distinct photos, deduping alone is not enough: 102 uploads, one per frame.
  const many: string[] = []
  for (let i = 0; i < 102; i += 17) many.push(...(await Promise.all(Array.from({ length: 17 }, (_, k) => call('upload_media', { brandId: 'pf_b1', dataBase64: png, fileName: `m${i + k}.png`, name: `Many ${i + k}` }, tokens[1])))).map((u) => u.result?.uploadId as string))
  const wide = ((await call('create_carousel', { brandId: 'pf_b1', title: 'Many distinct photos' }, tokens[1])).result as { carousel: { id: string } }).carousel.id
  const wideMade = await call('create_frame', { carouselId: wide, frames: many.map((id, i) => ({ x: (i % 10) * 1.2, y: 1.3 * (1 + Math.floor(i / 10)), layers: [photo(id, 0)] })) }, tokens[1])
  console.log(`create_frame -> HTTP ${wideMade.status} ${JSON.stringify(wideMade.result).slice(0, 200)}`)
  const wideFrames = (wideMade.result?.frameIds as string[] | undefined) ?? []
  const wideView = await call('get_carousel', { carouselId: wide }, tokens[1])
  const wideShots = await Promise.all(wideFrames.slice(0, 5).map((frameId) => call('get_frame', { carouselId: wide, frameId }, tokens[1])))
  expect(new Set(many).size === 102 && wideFrames.length === 102, 'create_frame: 102 frames, each with its own upload')
  expect(wideView.status === 200 && !wideView.isError && (wideView.result?.frames as unknown[] | undefined)?.length === 102, 'get_carousel on a board with 102 distinct photos answers HTTP 200')
  expect(wideShots.every((s) => s.status === 200 && !s.isError && jpeg(s)), `${wideShots.length} parallel get_frame on that board each answer HTTP 200 with a JPEG`)
  console.log('PASS: verify-mcp-parallel-frames')
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  console.error(serverLog.split('\n').filter((l) => /error|D1_|SQL/i.test(l)).slice(-12).join('\n'))
  process.exitCode = 1
} finally {
  process.kill(-server.pid!, 'SIGTERM')
  if (createdDevVars) rmSync('.dev.vars', { force: true })
}
