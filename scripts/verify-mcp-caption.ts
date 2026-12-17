// Drives draft_caption over real JSON-RPC against a fresh local Worker (`vite dev`, port 3143): a two-slide carousel,
// and a caption for slide 2. Calls the AI gateway .dev.vars names, real or fake.
// Prints each call and the slice of the result that proves it; exits non-zero when an expectation fails.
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
const token = `glendy_at_${randomBytes(24).toString('hex')}`
const hash = createHash('sha256').update(token).digest('hex')
const future = Date.now() + 3600_000
const seed = `
INSERT INTO user (id, name, email, email_verified) VALUES ('cp_u1', 'Ada', 'ada-cp@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('cp_b1', 'cp_u1', 'Ada Studio');
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('cp_client', 'Verify', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('cp_g1', 'cp_u1', 'cp_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash}', ${future}, '${hash}r', ${future});`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seed], { stdio: 'ignore' })
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })

const call = async (name: string, args: Record<string, unknown>) => {
  const res = await fetch(MCP_URL, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const out = ((await res.json()) as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent
  console.log(`tools/call ${name} ${JSON.stringify(args)}\n  -> ${JSON.stringify(out)}`)
  return out
}
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`PASS ${what}`)
}
const text = (t: string) => ({ type: 'text', text: t, x: 0.1, y: 0.1, w: 0.8, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.05, weight: 700, color: '#ffffff', align: 'left', outline: '#000000' })

try {
  for (let i = 0; i < 150; i++) if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 300))
  const carouselId = ((await call('create_carousel', { brandId: 'cp_b1', title: 'Sourdough crust' })) as { carousel: { id: string } }).carousel.id
  const one = (await call('create_frame', { carouselId, layers: [text('3 mistakes killing your sourdough crust')] })) as { frameId: string }
  const two = (await call('create_frame', { carouselId, layers: [text('Steam the oven for the first 20 minutes')] })) as { frameId: string }
  await call('set_carousel_slide', { carouselId, action: 'link', frameId: one.frameId, toIndex: 0, swap: true })
  await call('set_carousel_slide', { carouselId, action: 'link', frameId: two.frameId, toIndex: 1, swap: false })

  const batchId = crypto.randomUUID()
  const args = { carouselId, batchId, slides: [2], platform: 'instagram', maxLength: 600 }
  const first = await call('draft_caption', args)
  expect(first.ok === true && typeof first.caption === 'string' && first.caption.length > 0 && first.caption.length <= 600, 'draft_caption returns a caption within maxLength')
  expect((await call('draft_caption', { carouselId, slides: [9] })).error === 'bad_slides', 'a slide number nothing has is bad_slides')
  expect((await call('draft_caption', { carouselId: 'ca_missing' })).error === 'not_found', 'an unknown carousel is not_found')
  console.log('ALL PASS')
} finally {
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  if (createdDevVars) rmSync('.dev.vars', { force: true })
}
