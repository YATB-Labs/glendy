import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { PostHogMCP } from '@posthog/mcp'
import { FREE_WEEKLY_MCP_LIMIT } from '#/lib/billing'
import { video, videoComment, videoDraft } from '#/server/db/schema'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
const pending: Promise<unknown>[] = []

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))
vi.mock('cloudflare:workers', async (original) => ({
  ...(await original<typeof import('cloudflare:workers')>()),
  waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
}))

const { approveAuthorization, authenticateOAuthToken, exchangeOAuthToken, registerOAuthClient } = await import('./oauth')
const { receiveMcpRequest } = await import('./http')

type Event = { event: string; distinct_id: string; session_id?: string; properties: Record<string, unknown> }
const events: Event[] = []

async function issueToken(userId: string) {
  const reg = await registerOAuthClient({ client_name: 'Test Agent', redirect_uris: ['http://127.0.0.1:9999/cb'] })
  if (!reg.ok) throw new Error('register failed')
  const verifier = 'analytics_test_pkce_verifier_secret_value_1234567890'
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const params = { client_id: reg.client.client_id, redirect_uri: 'http://127.0.0.1:9999/cb', resource: 'http://localhost:3000/api/mcp' }
  const approved = await approveAuthorization({ userId }, { ...params, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' })
  if (!approved.ok) throw new Error('approve failed')
  const code = new URL(approved.redirectTo).searchParams.get('code')!
  const exchanged = await exchangeOAuthToken({ ...params, grant_type: 'authorization_code', code, code_verifier: verifier })
  if (!exchanged.ok || !(await authenticateOAuthToken(exchanged.tokens.access_token))) throw new Error('exchange failed')
  return exchanged.tokens.access_token
}

type Tool = { name: string; inputSchema: { properties: Record<string, unknown>; required?: string[] } }
type Rpc = {
  result: { tools: Tool[]; content: { type: string; text: string }[]; isError: boolean; structuredContent: { error?: string; issues?: unknown[]; uploads: { uploadUrl: string }[]; curlExample: string } }
  error: { code: number }
}

let token = ''
let sessionHeader: string | null = null

/** Posts JSON-RPC to /api/mcp like an agent does, then waits for the analytics flush the request scheduled. */
async function mcp(body: unknown, receive = receiveMcpRequest) {
  const res = await receive(
    new Request('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'user-agent': 'claude-code/2.1.0',
        'mcp-protocol-version': '2025-11-25',
        ...(sessionHeader && { 'mcp-session-id': sessionHeader }),
      },
      body: JSON.stringify(body),
    }),
  )
  sessionHeader = res.headers.get('mcp-session-id') ?? sessionHeader
  await Promise.all(pending.splice(0))
  return (await res.json()) as Rpc
}

const call = (id: number, name: string, args: Record<string, unknown>, meta?: Record<string, unknown>) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: args, ...(meta && { _meta: meta }) },
})
const named = (name: string) => events.filter((e) => e.event === name)
const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code', version: '2.1.0' } } }

beforeEach(async () => {
  events.length = 0
  sessionHeader = null
  const { sqlite, db } = migratedDrizzle()
  mockDb = db
  Object.assign(env, { BETTER_AUTH_URL: 'http://localhost:3000', TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'), BILLING_ENABLED: 'false', VIDEO_EDITING_ENABLED: 'false' })
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Ada', 'ada@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Ada Studio');
  `)
  token = await issueToken('u1')
  vi.stubEnv('VITE_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test_project_token')
  vi.stubEnv('VITE_PUBLIC_POSTHOG_HOST', 'https://ph.test')
  vi.stubGlobal('fetch', async (url: string, init: { body: string | Uint8Array; headers?: Record<string, string> }) => {
    if (!String(url).startsWith('https://ph.test/')) throw new Error(`unexpected fetch ${url}`)
    const raw = typeof init.body === 'string' ? init.body : gunzipSync(init.body).toString('utf8')
    // Capture v1 sends $session_id as a top-level field; ingestion folds it back into the properties.
    for (const e of (JSON.parse(raw) as { batch: Event[] }).batch) events.push({ ...e, properties: { ...e.properties, $session_id: e.session_id } })
    return Response.json({ results: {} })
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MCP analytics', () => {
  it("records a team tool's outcome, never the email it was given or answered with", async () => {
    await mcp(initialize)
    const listed = await mcp(call(2, 'list_members', { context: 'checking whether ada@example.com is in' }))
    await mcp(call(3, 'invite_member', { email: 'bo@example.com', role: 'emperor', context: 'inviting bo@example.com' }))
    expect(JSON.stringify(listed)).toContain('ada@example.com')
    expect(named('$mcp_tool_call').map((e) => [e.properties.$mcp_tool_name, e.properties.$mcp_is_error])).toEqual([['list_members', false], ['invite_member', true]])
    expect(JSON.stringify(events)).not.toMatch(/@example\.com/)
  })

  it("records a video draft's calls without the creator's prompt, also when it is refused", async () => {
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'true', MEDIA: { head: async () => null, list: async () => ({ objects: [] }), createMultipartUpload: async () => ({ uploadId: 'up' }) } })
    await mcp(initialize)
    const { video } = (await mcp(call(2, 'create_video', { title: 'Launch day' }))).result.structuredContent as unknown as { video: { id: string } }
    const draft = { videoId: video.id, fileName: 'cut.mp4', contentType: 'video/mp4', sizeBytes: 100, changeNote: 'Trimmed the intro' }
    expect((await mcp(call(3, 'request_video_draft_upload', { ...draft, prompt: 'cut my rambling' }))).result.isError).toBe(false)
    const refused = await mcp(call(4, 'request_video_draft_upload', { ...draft, prompt: 'cut my rambling '.repeat(2000) }))
    expect(refused.result.structuredContent.error).toBe('invalid_input')
    for (const tool of ['get_video', 'list_video_drafts']) expect(JSON.stringify(await mcp(call(5, tool, { videoId: video.id })))).toContain('cut my rambling')
    expect(named('$mcp_tool_call')).toHaveLength(5)
    expect(JSON.stringify(events)).toContain('Trimmed the intro')
    expect(JSON.stringify(events)).not.toContain('rambling')
  })

  it("never records a video's link, or an address it is shared with", async () => {
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
    await mockDb.insert(video).values({ id: 'v1', brandId: 'b1', slug: 'v', title: 'Launch' })
    await mcp(initialize)
    const added = JSON.stringify(await mcp(call(2, 'add_video_people', { videoId: 'v1', emails: ['bo@example.com'], context: 'sharing with bo@example.com' })))
    expect(added).toMatch(/watch\?link=[\w-]{43}/)
    expect(named('$mcp_tool_call').map((e) => e.properties.$mcp_tool_name)).toEqual(['add_video_people'])
    expect(JSON.stringify(events)).not.toMatch(/@example\.com|link=/)
  })

  it('never records what people wrote on a video, who they are, or the key that opens its review page', async () => {
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
    await mockDb.insert(video).values({ id: 'v1', brandId: 'b1', slug: 'v', title: 'Launch' })
    await mockDb.insert(videoDraft).values({ id: 'd1', videoId: 'v1', fileName: 'a.mp4', contentType: 'video/mp4', sizeBytes: 4, status: 'ready', objectKey: 'k', versionNumber: 1 })
    await mockDb.insert(videoComment).values({ id: 'c1', draftId: 'd1', authorUserId: 'u1', body: 'The sponsor pulls out' })
    await mcp(initialize)
    const read = JSON.stringify(await mcp(call(2, 'list_video_comments', { videoId: 'v1', context: 'reading that the sponsor pulls out' })))
    await mcp(call(3, 'create_video_comment_reply', { commentId: 'c1', body: 'The sponsor is back' }))
    const opened = JSON.stringify(await mcp(call(4, 'request_video_review', { videoId: 'v1' })))
    expect(read).toContain('The sponsor pulls out')
    const key = /u1\.v1\.\d+\.[\w-]+/.exec(opened)![0]
    expect(named('$mcp_tool_call').map((e) => [e.properties.$mcp_tool_name, e.properties.$mcp_is_error])).toEqual([['list_video_comments', false], ['create_video_comment_reply', false], ['request_video_review', false]])
    expect(JSON.stringify(events)).not.toMatch(/sponsor/)
    expect(JSON.stringify(events)).not.toContain(key)
  })

  it('captures initialize, tools/list and tool calls for the user, in one hashed session', async () => {
    await mcp(initialize)
    const [init] = named('$mcp_initialize')
    expect(init.distinct_id).toBe('u1')
    expect(init.properties).toMatchObject({
      $lib: 'posthog-node-mcp',
      $mcp_source: 'posthog_mcp_analytics',
      $mcp_client_name: 'claude-code',
      $mcp_client_version: '2.1.0',
      $mcp_protocol_version: '2025-11-25',
      $mcp_server_name: 'glendy',
      $mcp_client_user_agent: 'claude-code/2.1.0',
    })
    const session = `ses_${createHash('sha256').update(sessionHeader!).digest('hex').slice(0, 32)}`
    expect(init.properties.$session_id).toBe(session)

    const list = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    for (const tool of list.result.tools) {
      expect(tool.inputSchema.properties.context, tool.name).toMatchObject({ type: 'string' })
      expect(tool.inputSchema.required, tool.name).toContain('context')
      expect(tool.inputSchema.properties.llm_model, tool.name).toMatchObject({ type: 'string' })
      expect(tool.inputSchema.required, tool.name).not.toContain('llm_model')
    }
    expect(named('$mcp_tools_list')[0].properties.$mcp_listed_tool_names).toEqual(list.result.tools.map((t) => t.name))

    await mcp(call(3, 'list_brands', { context: 'finding the brand to make a carousel in' }, { model: 'claude-opus-5-5' }))
    const [ok] = named('$mcp_tool_call')
    expect(ok.distinct_id).toBe('u1')
    expect(ok.properties).toMatchObject({
      $session_id: session,
      $mcp_tool_name: 'list_brands',
      $mcp_is_error: false,
      $mcp_intent: 'finding the brand to make a carousel in',
      $mcp_intent_source: 'context_parameter',
      $mcp_llm_model: 'claude-opus-5-5',
      $mcp_llm_model_source: 'client_metadata',
      $mcp_client_name: 'claude-code',
      $mcp_parameters: {},
    })
    expect(typeof ok.properties.$mcp_duration_ms).toBe('number')
    expect(ok.properties.$set).toBeUndefined()
    expect(named('$mcp_tool_call').every((e) => e.properties.$session_id === session)).toBe(true)
  })

  it('strips context from the arguments and records failed results as errors with a type', async () => {
    const res = await mcp(call(1, 'list_styles', { brandId: 42, context: 'checking styles' }))
    expect(res.result.isError).toBe(true)
    expect(res.result.structuredContent.error).toBe('invalid_input')
    expect(res.result.structuredContent.issues).toEqual([{ path: 'brandId', message: 'Invalid input: expected string, received number', received: '42', expected: 'string' }])
    const [failed] = named('$mcp_tool_call')
    expect(failed.properties).toMatchObject({ $mcp_is_error: true, $mcp_error_type: 'validation', $mcp_intent: 'checking styles', $mcp_parameters: { brandId: 42 } })

    await mcp(call(2, 'get_style', { styleId: 'missing' }))
    expect(named('$mcp_tool_call')[1].properties).toMatchObject({ $mcp_is_error: true, $mcp_error_type: 'not_found' })
  })

  it('records a call refused by the weekly limit as the limit working, not as an error', async () => {
    Object.assign(env, { BILLING_ENABLED: 'true' })
    vi.spyOn(await import('#/server/billing/agent-calls'), 'admitAgentCall').mockResolvedValue({ ok: false, error: 'weekly_free_limit_reached', used: FREE_WEEKLY_MCP_LIMIT, limit: FREE_WEEKLY_MCP_LIMIT, resetsAt: '2027-01-04T00:00:00.000Z' })
    const res = await mcp(call(1, 'list_styles', { context: 'checking styles' }))
    expect(res.result.isError).toBe(true)
    expect(res.result.structuredContent.error).toBe('weekly_free_limit_reached')
    const [{ properties }] = named('$mcp_tool_call')
    expect(properties).toMatchObject({ $mcp_is_error: false, limit_reached: 'weekly_free_limit_reached' })
    expect(properties).not.toHaveProperty('$mcp_error_type')
  })

  it('records an unknown tool without counting it as a tool call', async () => {
    const res = await mcp(call(1, 'drop_tables', { context: 'x' }))
    expect(res.error.code).toBe(-32602)
    expect(named('$mcp_tool_call')).toEqual([])
    expect(named('$mcp_unknown_tool')[0].properties.$mcp_tool_name).toBe('drop_tables')
  })

  it('lists get_more_tools and records a call to it as a missing capability, not a tool call', async () => {
    await mcp(initialize)
    const { tools } = (await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result
    expect(tools.filter((t) => t.name === 'get_more_tools')).toHaveLength(1)

    const res = await mcp(call(3, 'get_more_tools', { context: 'add captions to a video; a caption_video tool would help' }, { model: 'claude-opus-5-5' }))
    expect(res.result.isError).toBeFalsy()
    expect(res.result.content).toEqual([{ type: 'text', text: expect.stringContaining('noted your feedback') }])
    const [report] = named('$mcp_missing_capability')
    expect(report.distinct_id).toBe('u1')
    expect(report.properties).toMatchObject({
      $session_id: named('$mcp_initialize')[0].properties.$session_id,
      $mcp_intent: 'add captions to a video; a caption_video tool would help',
      $mcp_client_name: 'claude-code',
      $mcp_llm_model: 'claude-opus-5-5',
      $mcp_llm_model_source: 'client_metadata',
      $mcp_server_name: 'glendy',
    })
    expect(named('$mcp_tool_call')).toEqual([])
    expect(named('$mcp_unknown_tool')).toEqual([])
  })

  const CODEX = { 'x-codex-turn-metadata': { model: 'gpt-5.2-codex' } }
  it.each([
    ['the llm_model argument', { llm_model: 'claude-opus-5-5' }, undefined, 'claude-opus-5-5', 'self_reported'],
    ['client metadata over llm_model', { llm_model: 'claude-opus-5-5' }, CODEX, 'gpt-5.2-codex', 'client_metadata'],
    ['llm_model over _meta.model', { llm_model: 'claude-opus-5-5' }, { model: 'claude-haiku-5-5' }, 'claude-opus-5-5', 'self_reported'],
    ['_meta.model when llm_model is "unknown"', { llm_model: 'unknown' }, { model: 'claude-haiku-5-5' }, 'claude-haiku-5-5', 'client_metadata'],
    ['nothing when the model is "unknown"', { llm_model: 'unknown' }, undefined, undefined, undefined],
  ])('records %s on tool calls and missing capabilities', async (_, args, meta, model, source) => {
    const res = await mcp(call(1, 'list_brands', args, meta))
    expect(res.result.isError).toBe(false)
    await mcp(call(2, 'get_more_tools', { context: 'captions', ...args }, meta))
    const [toolCall, report] = [named('$mcp_tool_call')[0], named('$mcp_missing_capability')[0]]
    expect(toolCall.properties.$mcp_parameters).toEqual({})
    for (const { properties } of [toolCall, report]) expect([properties.$mcp_llm_model, properties.$mcp_llm_model_source]).toEqual([model, source])
  })

  it('records the model the client named at initialize when a call names none', async () => {
    await mcp({ ...initialize, params: { ...initialize.params, _meta: { model: 'claude-haiku-5-5' } } })
    await mcp(call(2, 'list_brands', {}))
    expect(named('$mcp_tool_call')[0].properties).toMatchObject({ $mcp_llm_model: 'claude-haiku-5-5', $mcp_llm_model_source: 'client_metadata' })
  })

  it('records and strips llm_model in an isolate that never served tools/list', async () => {
    vi.resetModules()
    const cold = await import('./http')
    const res = await mcp(call(1, 'list_styles', { brandId: 42, llm_model: 'claude-opus-5-5' }), cold.receiveMcpRequest)
    expect(res.result.structuredContent.issues).toEqual([{ path: 'brandId', message: 'Invalid input: expected string, received number', received: '42', expected: 'string' }])
    await mcp(call(2, 'get_more_tools', { context: 'captions', llm_model: 'claude-opus-5-5' }), cold.receiveMcpRequest)
    expect(named('$mcp_tool_call')[0].properties.$mcp_parameters).toEqual({ brandId: 42 })
    for (const { properties } of [...named('$mcp_tool_call'), ...named('$mcp_missing_capability')]) {
      expect(properties).toMatchObject({ $mcp_llm_model: 'claude-opus-5-5', $mcp_llm_model_source: 'self_reported' })
    }
    expect(named('$mcp_missing_capability')).toHaveLength(1)
  })

  it('captures each call in a batch', async () => {
    await mcp([call(1, 'list_brands', {}), call(2, 'list_styles', {}), { jsonrpc: '2.0', id: 3, method: 'tools/list' }])
    expect(named('$mcp_tool_call').map((e) => e.properties.$mcp_tool_name)).toEqual(['list_brands', 'list_styles'])
    expect(named('$mcp_tools_list')).toHaveLength(1)
  })

  it('keeps the upload signature, OAuth token and session header out of PostHog', async () => {
    await mcp(initialize)
    const res = await mcp(call(2, 'request_media_upload', { files: [{ fileName: 'a.png', contentType: 'image/png', size: 10 }] }))
    const sig = new URL(res.result.structuredContent.uploads[0].uploadUrl).searchParams.get('sig')!
    expect(res.result.structuredContent.curlExample).toContain(sig)
    const sent = JSON.stringify(events)
    expect(named('$mcp_tool_call')).toHaveLength(1)
    for (const secret of [sig, token, sessionHeader!]) expect(sent).not.toContain(secret)
  })

  it('answers the same when analytics fails, and sends nothing when PostHog is not configured', async () => {
    const withAnalytics = (await mcp(call(1, 'list_brands', { context: 'x' }))).result

    const down = vi.fn(() => Promise.reject(new Error('PostHog is down')))
    vi.stubGlobal('fetch', down)
    expect((await mcp(call(2, 'list_brands', { context: 'x' }))).result).toEqual(withAnalytics)
    expect(down).toHaveBeenCalled()
    vi.spyOn(PostHogMCP.prototype, 'captureToolCall').mockImplementation(() => {
      throw new Error('boom')
    })
    expect((await mcp(call(2, 'list_brands', { context: 'x' }))).result).toEqual(withAnalytics)

    events.length = 0
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubEnv('VITE_PUBLIC_POSTHOG_HOST', '')
    expect((await mcp(call(3, 'list_brands', {}))).result).toEqual(withAnalytics)
    const { tools } = (await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/list' })).result
    expect(tools.filter((t) => 'context' in t.inputSchema.properties || 'llm_model' in t.inputSchema.properties || t.name === 'get_more_tools')).toEqual([])
    expect((await mcp(call(5, 'get_more_tools', { context: 'x' }))).error.code).toBe(-32602)
    expect(fetch).not.toHaveBeenCalled()
    expect(pending).toEqual([])
  })
})
