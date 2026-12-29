// End-to-end verification for PostHog MCP Analytics on /api/mcp: a fresh local Worker (`vite dev`) sends to a local
// capture receiver, never to a real PostHog project. It drives initialize, tools/list and tool calls over JSON-RPC,
// checks the captured events the way the docs' verification query does, then reruns with PostHog unset.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { freshState } from './verify-state.ts'

const run = Date.now()
const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-analytics-${run}`)
mkdirSync(OUT_DIR, { recursive: true })

const DEV_VARS = '.dev.vars'
const createdDevVars = !existsSync(DEV_VARS)
if (createdDevVars) {
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${randomBytes(32).toString('base64')}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, 'BETTER_AUTH_URL=http://localhost:3145')
  writeFileSync(DEV_VARS, content, { mode: 0o600 })
}
const authUrl = (parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>).BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
const BASE = new URL(authUrl).origin
const PORT = new URL(authUrl).port || '80'
const MCP_URL = `${BASE}/api/mcp`

const stateDir = (process.env.VERIFY_STATE ??= freshState(run))
console.log(`local state: ${stateDir}`)
console.log(`proof dir:   ${OUT_DIR}`)

const token = `glendy_at_${randomBytes(24).toString('hex')}`
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const future = Date.now() + 3600_000
execFileSync(
  'npx',
  [
    'wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command',
    `INSERT INTO user (id, name, email, email_verified) VALUES ('mca_u1', 'Ada Analytics', 'ada-analytics@example.com', 1);
     INSERT INTO brand (id, owner_user_id, name) VALUES ('mca_b1', 'mca_u1', 'Ada Studio');
     INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('mca_client', 'Verify MCP Client', '["http://127.0.0.1:9999/cb"]');
     INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at)
       VALUES ('mca_g1', 'mca_u1', 'mca_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(token)}', ${future}, '${sha256(`rt_${token}`)}', ${future});`,
  ],
  { stdio: 'ignore' },
)

// The local capture receiver: what posthog-node sends to /i/v1/analytics/events (capture v1, gzip) lands here.
type Event = { event: string; distinct_id: string; session_id?: string; properties: Record<string, unknown> }
const events: Event[] = []
const requests: string[] = []
const receiver = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    requests.push(`${req.method} ${req.url}`)
    const body = Buffer.concat(chunks)
    const raw = (body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body).toString('utf8')
    // Ingestion folds capture v1's top-level session_id back into $session_id.
    for (const e of (JSON.parse(raw || '{"batch":[]}') as { batch?: Event[] }).batch ?? []) events.push({ ...e, properties: { ...e.properties, $session_id: e.session_id } })
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"results":{}}')
  })
})
await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve))
const receiverUrl = `http://127.0.0.1:${(receiver.address() as { port: number }).port}`

let serverLog = ''
let server: ReturnType<typeof spawn> | undefined
async function startWorker(posthog: boolean) {
  serverLog = ''
  server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: {
      ...process.env,
      GLENDY_LOCAL_BINDINGS: '1',
      VERIFY_STATE: stateDir,
      VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: posthog ? 'phc_local_receiver_only' : '',
      VITE_PUBLIC_POSTHOG_HOST: posthog ? receiverUrl : '',
    },
  })
  server.stdout?.on('data', (d: Buffer) => (serverLog += d.toString()))
  server.stderr?.on('data', (d: Buffer) => (serverLog += d.toString()))
  for (const deadline = Date.now() + 45_000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 300))) {
    if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) return
  }
  throw new Error(`Dev server on ${BASE} did not become ready:\n${serverLog}`)
}
function stopWorker() {
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM')
    } catch {
      // already exited
    }
  }
}

let checks = 0
function expect(ok: unknown, msg: string, detail?: unknown) {
  if (!ok) throw new Error(`✗ ${msg}\n${JSON.stringify(detail, null, 2)}`)
  checks += 1
  console.log(`✓ ${msg}`)
}

let session: string | null = null
const transcript: { request: unknown; response: unknown }[] = []
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON-RPC results; a wrong shape fails a check
async function mcp(body: unknown): Promise<any> {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'verify-mcp-analytics/1.0',
      'mcp-protocol-version': '2025-11-25',
      ...(session && { 'mcp-session-id': session }),
    },
    body: JSON.stringify(body),
  })
  session = res.headers.get('mcp-session-id') ?? session
  const json = await res.json()
  transcript.push({ request: body, response: json })
  return json
}
const call = (id: number, name: string, args: Record<string, unknown>, _meta?: Record<string, unknown>) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args, ...(_meta && { _meta }) } })
const named = (name: string) => events.filter((e) => e.event === name)
async function settle(count: number) {
  for (const deadline = Date.now() + 10_000; events.length < count && Date.now() < deadline; ) await new Promise((r) => setTimeout(r, 200))
}

const MISSING = 'The user wants captions burned into a video. A caption_video tool would help.'

/** A journey an agent runs. It returns the answers that should not change whether analytics is on or off. */
async function journey() {
  session = null
  const init = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '2.1.0' } } })
  // Before tools/list: on Workers, a call often reaches an isolate that never served the list.
  const cold = await mcp(call(10, 'list_brands', { llm_model: 'claude-opus-5-5' }))
  const list = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const brands = await mcp(call(3, 'list_brands', { context: 'finding the brand for a new carousel' }, { model: 'claude-opus-5-5' }))
  const codex = await mcp(call(11, 'list_brands', { llm_model: 'claude-opus-5-5' }, { 'x-codex-turn-metadata': { model: 'gpt-5.2-codex' } }))
  const invalid = await mcp(call(4, 'list_styles', { brandId: 42, context: 'checking the styles' }))
  const unknown = await mcp(call(5, 'drop_tables', { context: 'x' }))
  const batch = await mcp([call(6, 'list_brands', {}), call(7, 'get_style', { styleId: 'missing' })])
  const upload = await mcp(call(8, 'request_media_upload', { files: [{ fileName: 'a.png', contentType: 'image/png', size: 10 }] }))
  const missing = await mcp(call(9, 'get_more_tools', { context: MISSING, llm_model: 'claude-opus-5-5' }))
  return { init, cold, list, brands, codex, invalid, unknown, batch, upload, missing }
}

try {
  await startWorker(true)
  const on = await journey()
  await settle(11)
  writeFileSync(join(OUT_DIR, 'events.json'), JSON.stringify(events, null, 2))

  expect(requests.every((r) => /^POST \/(i\/v1\/analytics\/events|flags\/)/.test(r)), `the Worker sent ${requests.length} capture and flag requests to the local receiver only`, requests)
  expect(on.list.result.tools.every((t: { inputSchema: { properties: object; required?: string[] } }) => 'context' in t.inputSchema.properties && t.inputSchema.required?.includes('context')), 'tools/list adds a required context argument to every tool')
  expect(on.list.result.tools.every((t: { inputSchema: { properties: object; required?: string[] } }) => 'llm_model' in t.inputSchema.properties && !t.inputSchema.required?.includes('llm_model')), 'tools/list adds an optional llm_model argument to every tool')

  const [init] = named('$mcp_initialize')
  const sessionId = `ses_${sha256(session!).slice(0, 32)}`
  expect(init?.properties.$mcp_client_name === 'claude-code' && init.properties.$mcp_client_version === '2.1.0' && init.properties.$mcp_protocol_version === '2025-11-25', '$mcp_initialize has the client name, version and protocol version', init)
  expect(events.every((e) => e.distinct_id === 'mca_u1' && e.properties.$set === undefined), 'every event is the Glendy user id, with no person properties')
  expect(events.every((e) => e.properties.$session_id === sessionId), `every event shares the session ${sessionId} (SHA-256 of the Mcp-Session-Id)`, events.map((e) => e.properties.$session_id))
  expect(named('$mcp_tools_list')[0]?.properties.$mcp_listed_tool_names, '$mcp_tools_list lists the tool names')

  const calls = named('$mcp_tool_call')
  expect(calls.map((e) => e.properties.$mcp_tool_name).join() === 'list_brands,list_brands,list_brands,list_styles,list_brands,get_style,request_media_upload', 'one $mcp_tool_call per known tool call, batch items included, the unknown tool left out', calls.map((e) => e.properties.$mcp_tool_name))
  expect(named('$mcp_unknown_tool')[0]?.properties.$mcp_tool_name === 'drop_tables', 'the unknown tool is $mcp_unknown_tool')
  const reports = named('$mcp_missing_capability')
  expect(on.list.result.tools.some((t: { name: string }) => t.name === 'get_more_tools') && on.missing.result.content[0].text.includes('noted your feedback'), 'tools/list has get_more_tools, and a call to it is acknowledged', on.missing)
  expect(reports.length === 1 && reports[0].properties.$mcp_intent === MISSING && reports[0].properties.$mcp_client_name === 'claude-code', "the report is one $mcp_missing_capability with the agent's words as $mcp_intent", reports)
  const [cold, ok, codex, invalid] = calls
  const modelOf = (e: Event) => `${e.properties.$mcp_llm_model} ${e.properties.$mcp_llm_model_source}`
  expect(modelOf(cold) === 'claude-opus-5-5 self_reported' && JSON.stringify(cold.properties.$mcp_parameters) === '{}', 'before any tools/list, llm_model is recorded as self_reported and is out of $mcp_parameters', cold.properties)
  expect(modelOf(codex) === 'gpt-5.2-codex client_metadata', 'recognized client metadata wins over llm_model', codex.properties)
  expect(modelOf(ok) === 'claude-opus-5-5 client_metadata', '_meta.model is recorded when the call has no other model', ok.properties)
  expect(modelOf(reports[0]) === 'claude-opus-5-5 self_reported', '$mcp_missing_capability has the self-reported model', reports[0].properties)
  expect(ok.properties.$mcp_intent === 'finding the brand for a new carousel' && !('context' in (ok.properties.$mcp_parameters as object)), 'the call has its intent, and context is out of $mcp_parameters', ok.properties)
  expect(invalid.properties.$mcp_is_error === true && invalid.properties.$mcp_error_type === 'validation' && named('$exception').length === 0, 'failed calls are errors with a type, without an $exception', invalid.properties)
  const sig = new URL(on.upload.result.structuredContent.uploads[0].uploadUrl).searchParams.get('sig')!
  const sent = JSON.stringify(events)
  expect(![sig, token, session!].some((secret) => sent.includes(secret)), 'no upload signature, OAuth token or session header reached PostHog')

  // The docs' verification query (SQL insight over the last hour): every missing_ and bad_ count must be 0.
  const sources = calls.filter((e) => e.properties.$mcp_source === 'posthog_mcp_analytics')
  const query = {
    calls: sources.length,
    missing_tool_name: sources.filter((e) => !e.properties.$mcp_tool_name).length,
    missing_server_name: sources.filter((e) => !e.properties.$mcp_server_name).length,
    missing_session_id: sources.filter((e) => !e.properties.$session_id).length,
    bad_is_error: sources.filter((e) => typeof e.properties.$mcp_is_error !== 'boolean').length,
    bad_duration: sources.filter((e) => typeof e.properties.$mcp_duration_ms !== 'number').length,
    with_intent: sources.filter((e) => e.properties.$mcp_intent).length,
  }
  writeFileSync(join(OUT_DIR, 'verification-query.json'), JSON.stringify(query, null, 2))
  expect(query.calls === 7 && Object.entries(query).every(([k, v]) => !/^(missing|bad)_/.test(k) || v === 0), `verification query: ${JSON.stringify(query)}`)
  stopWorker()

  const before = events.length
  await new Promise((r) => setTimeout(r, 1000))
  await startWorker(false)
  const off = await journey()
  await new Promise((r) => setTimeout(r, 2000))
  expect(events.length === before, 'with PostHog unset, nothing reaches the receiver')
  expect(off.list.result.tools.every((t: { inputSchema: { properties: object } }) => !('context' in t.inputSchema.properties || 'llm_model' in t.inputSchema.properties)), 'with PostHog unset, tools/list has no context or llm_model argument')
  expect(!off.list.result.tools.some((t: { name: string }) => t.name === 'get_more_tools') && off.missing.error.code === -32602, 'with PostHog unset, get_more_tools does not exist', off.missing)
  expect(JSON.stringify(off.brands.result) === JSON.stringify(on.brands.result) && JSON.stringify(off.cold.result) === JSON.stringify(on.cold.result) && JSON.stringify(off.invalid.result) === JSON.stringify(on.invalid.result), 'tool results are byte-identical with analytics on and off')

  console.log(`PASS: verify-mcp-analytics (${checks} checks)`)
} finally {
  writeFileSync(join(OUT_DIR, 'transcript.json'), JSON.stringify(transcript, null, 2))
  stopWorker()
  receiver.close()
  if (createdDevVars) rmSync(DEV_VARS, { force: true })
}
