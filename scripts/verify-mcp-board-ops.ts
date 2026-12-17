// Drives update_frame's layer ops (copy, repeat, align, distribute, html words and colors, an html layer rebuilt from
// get_carousel's markup) over real JSON-RPC against a
// fresh local Worker on port 3141. Prints each result and the board read back; needs no paid API.
/* eslint-disable @typescript-eslint/no-explicit-any -- reads loose JSON-RPC results; a failed shape fails a check */
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freshState } from './verify-state.ts'

const PORT = '3141'
const BASE = `http://localhost:${PORT}`
const DEV_VARS = '.dev.vars'
const createdDevVars = !existsSync(DEV_VARS)
if (createdDevVars) {
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${randomBytes(32).toString('base64')}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`)
  writeFileSync(DEV_VARS, content, { mode: 0o600 })
}
const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))
const token = `glendy_at_${randomBytes(24).toString('hex')}`
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const box = (id: string, x: number, y: number) => ({ id, type: 'shape', shape: 'rect', x, y, w: 0.2, h: 0.1, rotation: 0, opacity: 1, fill: '#ff0000' })
const html = '<div style="background:#112233"><p>Hello</p><p>World</p></div>'
const doc = {
  v: 1,
  title: 'Board ops',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [box('ly_boxa0001', 0.1, 0.1), box('ly_boxb0001', 0.2, 0.3), box('ly_boxc0001', 0.7, 0.5), { id: 'ly_html0001', type: 'html', name: 'Card', x: 0.1, y: 0.7, w: 0.5, h: 0.2, rotation: 0, opacity: 1, html }] },
    { id: 'sl_slide0002', layers: [] },
  ],
}
const sql = (s: string) => s.replaceAll("'", "''")
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', `
INSERT INTO user (id, name, email, email_verified) VALUES ('ops_u1', 'Ada', 'ada-ops@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('ops_b1', 'ops_u1', 'Ada Studio');
INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES ('ops_po', 'tiktok', 'tk_ops', 'https://tiktok.com/@ops/video/1', 'video', 'ready');
INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('ops_cv', 'ops_b1', 'ops_po', 'ops_u1', 'ready');
INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision, doc) VALUES ('ops_c1', 'ops_cv', 'ops_b1', 'ops_u1', 'draft', 'Board ops', 1, '${sql(JSON.stringify(doc))}');
INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('ops_c1', 1, 'seed', 'system', 'ops_u1', '[]', '[]');
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('ops_client', 'Ops client', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES ('ops_g1', 'ops_u1', 'ops_client', '127.0.0.1:9999', 'mcp', '${BASE}/api/mcp', '${sha(token)}', ${Date.now() + 3600_000}, '${sha(token + 'r')}', ${Date.now() + 3600_000});`], { stdio: 'ignore' })

const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })
const rpc = async (name: string, args: Record<string, unknown>) => {
  const res = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  return ((await res.json()) as { result: { structuredContent: any } }).result.structuredContent
}
const frame = (ops: unknown[], extra = {}) => rpc('update_frame', { carouselId: 'ops_c1', frameId: 'sl_slide0001', ops, ...extra })
const read = async (id: string) => ((await rpc('get_carousel', { carouselId: 'ops_c1' })).slides as any[]).find((s) => s.id === id)
const show = (label: string, v: unknown) => console.log(`${label}: ${JSON.stringify(v)}`)
let failed = false
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`)
  failed ||= !ok
}
try {
  for (let i = 0; i < 100; i++) {
    if ((await fetch(`${BASE}/`).catch(() => null))?.ok) break
    await new Promise((r) => setTimeout(r, 400))
  }
  const names = ((await (await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json()) as any).result.tools.find((t: any) => t.name === 'update_frame')
  const schema = JSON.stringify(names.inputSchema)
  check('tools/list update_frame names every new op', ['layer.copy', 'layer.repeat', 'layers.align', 'layers.distribute', 'html.setText', 'html.setColor'].every((n) => schema.includes(n)))

  const copy = await frame([{ op: 'layer.copy', slideId: 'sl_slide0001', layerId: 'ly_boxa0001' }])
  show('layer.copy (duplicate)', copy)
  check('duplicate adds one layer at +0.03', copy.ok && (await read('sl_slide0001')).layers.some((l: any) => l.id === copy.layerIds[0] && l.left === 140))
  const cut = await frame([{ op: 'layer.copy', slideId: 'sl_slide0001', layerId: 'ly_boxb0001', toSlideId: 'sl_slide0002', cut: true }])
  show('layer.copy (cut to slide 2)', cut)
  check('cut moves it', cut.ok && !(await read('sl_slide0001')).layers.some((l: any) => l.id === 'ly_boxb0001') && (await read('sl_slide0002')).layers.some((l: any) => l.id === cut.layerIds[0]))
  const repeat = await frame([{ op: 'layer.repeat', slideId: 'sl_slide0001', layerId: 'ly_boxa0001' }])
  show('layer.repeat', repeat)
  check('repeat lands on slide 2', repeat.ok && (await read('sl_slide0002')).layers.some((l: any) => l.id === repeat.layerIds[0]))
  const batch = crypto.randomUUID()
  const ids = ['ly_boxa0001', 'ly_boxc0001', copy.layerIds[0]]
  const align = await frame([{ op: 'layers.align', slideId: 'sl_slide0001', layerIds: ids, align: 'left' }, { op: 'layers.distribute', slideId: 'sl_slide0001', layerIds: ids, axis: 'y' }], { batchId: batch })
  show('layers.align + layers.distribute (one batch)', align)
  const after = await read('sl_slide0001')
  show('left edges', ids.map((id) => after.layers.find((l: any) => l.id === id).left))
  check('aligned left', new Set(ids.map((id) => after.layers.find((l: any) => l.id === id).left)).size === 1)
  check('retried batch answers the same revision', (await frame([{ op: 'layers.align', slideId: 'sl_slide0001', layerIds: ids, align: 'left' }, { op: 'layers.distribute', slideId: 'sl_slide0001', layerIds: ids, axis: 'y' }], { batchId: batch })).revision === align.revision)
  const card = (await read('sl_slide0001')).layers.find((l: any) => l.id === 'ly_html0001')
  show('html layer view', { texts: card.texts, colors: card.colors })
  const edit = await frame([{ op: 'html.setText', slideId: 'sl_slide0001', layerId: 'ly_html0001', index: 1, text: 'Salt <b>x</b>' }, { op: 'html.setColor', slideId: 'sl_slide0001', layerId: 'ly_html0001', from: '#112233', to: '#abcdef' }])
  const card2 = (await read('sl_slide0001')).layers.find((l: any) => l.id === 'ly_html0001')
  show('html.setText + html.setColor', { edit, texts: card2.texts, colors: card2.colors })
  check('html edited and sanitized', edit.ok && card2.texts[1] === 'Salt <b>x</b>' && card2.colors[0] === '#abcdef')
  show('get_carousel html', card2.html)
  const rebuilt = await frame([{ op: 'layer.add', slideId: 'sl_slide0002', layer: { id: 'ly_html0002', type: 'html', name: 'Card', x: 0.1, y: 0.7, w: 0.5, h: 0.2, rotation: 0, opacity: 1, html: card2.html } }])
  const copyRead = (await read('sl_slide0002')).layers.find((l: any) => l.id === 'ly_html0002')
  check('get_carousel returns the full html, and it rebuilds the layer exactly', rebuilt.ok && card2.html.includes('<p>Salt &lt;b&gt;x&lt;/b&gt;</p>') && card2.html.includes('#abcdef') && copyRead?.html === card2.html)
  const bad = await frame([{ op: 'html.setText', slideId: 'sl_slide0001', layerId: 'ly_html0001', index: 9, text: 'x' }])
  show('bad slot', bad)
  check('typed error', bad.error === 'bad_html_slot')
} finally {
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
  if (createdDevVars) rmSync(DEV_VARS, { force: true })
}
process.exit(failed ? 1 : 0)
