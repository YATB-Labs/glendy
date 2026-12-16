// Live JSON-RPC proof against a local dev Worker on :3143. Prints calls and trimmed results, never tokens.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freshState } from '/Users/yatb/Developer/glendy/.claude/worktrees/agent-a6d094dae3fdfa3bf/scripts/verify-state.ts'

const BASE = 'http://localhost:3143'
const MCP = `${BASE}/api/mcp`
const s = readFileSync('.dev.vars.example', 'utf8')
  .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${randomBytes(32).toString('base64')}`)
  .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
  .replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`)
  .replace(/^AI_GATEWAY_BASE_URL=.*\n?/m, '') + '\nAI_GATEWAY_BASE_URL=http://localhost:3199\n'
writeFileSync('.dev.vars', s, { mode: 0o600 })
const stateDir = (process.env.VERIFY_STATE = freshState(Date.now()))
const sha = (x: string) => createHash('sha256').update(x).digest('hex')
const t1 = `glendy_at_${randomBytes(24).toString('hex')}`, t2 = `glendy_at_${randomBytes(24).toString('hex')}`
const fut = Date.now() + 3600_000
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', `
INSERT INTO user (id, name, email, email_verified) VALUES ('u1','Ada','a@x.co',1),('u2','Ben','b@x.co',1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('b1','u1','Ada Studio'),('b2','u2','Ben Studio');
INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES ('st1','b1','u1','Warm Notes','Warm paper background with crisp serif headings.');
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('cl','Proof Client','["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
 ('g1','u1','cl','127.0.0.1:9999','mcp','${MCP}','${sha(t1)}',${fut},'${sha('r1')}',${fut}),('g2','u2','cl','127.0.0.1:9999','mcp','${MCP}','${sha(t2)}',${fut},'${sha('r2')}',${fut});`], { stdio: 'ignore' })
const server = spawn('npx', ['vite', 'dev', '--port', '3143', '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
let id = 0
const call = async (who: string, name: string, args: object) => {
  const res = await fetch(MCP, { method: 'POST', headers: { authorization: `Bearer ${who}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) })
  const r = ((await res.json()) as { result: { isError: boolean; structuredContent: Record<string, unknown> } }).result
  console.log(`\n> ${name} ${JSON.stringify(args)}${who === t2 ? '   [as Ben]' : ''}\n< isError=${r.isError} ${JSON.stringify(r.structuredContent, (k, v) => (k === 'layers' || k === 'slots' ? undefined : v)).slice(0, 600)}`)
  return r.structuredContent
}
try {
  for (let i = 0; i < 150; i++) { try { if ((await fetch(BASE)).ok) break } catch {} await new Promise((r) => setTimeout(r, 400)) }
  const list = await (await fetch(MCP, { method: 'POST', headers: { authorization: `Bearer ${t1}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'tools/list' }) })).json() as { result: { tools: { name: string; description: string }[] } }
  console.log('tools/list includes:', list.result.tools.filter((t) => /brand_kit/.test(t.name)).map((t) => t.name))
  const c = await call(t1, 'create_carousel', { title: 'Kit demo' })
  const carouselId = (c.carousel as { id: string }).id
  await call(t1, 'get_brand_kit', { carouselId })
  await call(t1, 'update_brand_kit', { carouselId, colors: ['#548CFF', '#18181b'], fonts: ['TikTok Sans'] })
  await call(t1, 'update_brand_kit', { brandId: 'b1', colors: ['#548cff', '#18181b', '#ffffff'] })
  await call(t1, 'get_carousel', { carouselId })
  await call(t1, 'get_brand_kit', { carouselId, brandId: 'b1' })
  await call(t2, 'get_brand_kit', { brandId: 'b1' })
  await call(t2, 'update_brand_kit', { carouselId, colors: ['#000000'] })
  await call(t1, 'get_brand_kit', { brandId: 'b1' })
  const styled = await call(t1, 'create_carousel', { styleId: 'st1', topic: '5 habits that save 3 hours', title: 'Styled demo' })
  await call(t1, 'get_carousel_status', { carouselId: (styled.carousel as { id: string }).id })
  await call(t2, 'create_carousel', { styleId: 'st1' })
} finally {
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch {}
  rmSync('.dev.vars', { force: true })
}
