// HTTP adapters for MCP Streamable HTTP (/api/mcp), OAuth 2.1 discovery (.well-known/*),
// Dynamic Client Registration, token exchange/refresh, revocation, and Bearer export downloads.
import { Buffer } from 'node:buffer'
import { env, waitUntil } from 'cloudflare:workers'
import type { McpClientInfo } from '#/lib/agent-actor'
import { signUntil, verifyUntil } from '#/server/signing'
import {
  authenticateOAuthToken,
  authorizationServerMetadata,
  exchangeOAuthToken,
  MCP_SCOPE,
  mcpOrigin,
  protectedResourceMetadata,
  recordMcpClientInfo,
  registerOAuthClient,
  revokeOAuthToken,
  type McpActor,
} from './oauth'
import { createMcpAnalytics } from './analytics'
import { handleMcpPayload, LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from './protocol'

const MCP_SESSION_PURPOSE = 'mcp-session'
const MCP_SESSION_TTL_S = 86_400

async function encodeMcpSession(grantId: string, client: McpClientInfo): Promise<string | null> {
  if (!env.TOKEN_ENCRYPTION_KEY) return null
  const encoded = Buffer.from(JSON.stringify(client), 'utf8').toString('base64url')
  const { expires, sig } = await signUntil(MCP_SESSION_PURPOSE, `${grantId}.${encoded}`, MCP_SESSION_TTL_S)
  return `v1.${encoded}.${expires}.${sig}`
}

async function decodeMcpSession(grantId: string, header: string | null): Promise<McpClientInfo | undefined> {
  if (!header || !env.TOKEN_ENCRYPTION_KEY) return undefined
  const parts = header.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') return undefined
  const [, encoded, expires, sig] = parts
  if (!(await verifyUntil(MCP_SESSION_PURPOSE, `${grantId}.${encoded}`, expires, sig))) return undefined
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as { name?: unknown }).name !== 'string') return undefined
    const obj = parsed as { name: string; version?: unknown; model?: unknown }
    return {
      name: obj.name,
      ...(typeof obj.version === 'string' && { version: obj.version }),
      ...(typeof obj.model === 'string' && { model: obj.model }),
    }
  } catch {
    return undefined
  }
}

export const MAX_MCP_BODY_BYTES = 6 * 1024 * 1024
const MAX_OAUTH_BODY_BYTES = 16 * 1024

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'access-control-expose-headers': 'WWW-Authenticate, Mcp-Protocol-Version, Mcp-Session-Id',
  'access-control-max-age': '86400',
}

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export function corsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

/** Extracts the raw Bearer secret from an Authorization header, or null. */
export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization')
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match?.[1] ?? null
}

/** Authenticates a Request via `Authorization: Bearer <access_token>`, or returns null. */
export async function authenticateMcpRequest(request: Request): Promise<McpActor | null> {
  const token = extractBearerToken(request)
  if (!token) return null
  return authenticateOAuthToken(token, { waitUntil })
}

function unauthorizedChallenge(invalidToken: boolean): Response {
  let metadataUrl = '/.well-known/oauth-protected-resource/api/mcp'
  try {
    metadataUrl = `${mcpOrigin()}/.well-known/oauth-protected-resource/api/mcp`
  } catch {
    // Fallback when BETTER_AUTH_URL is unset in tests
  }
  const errorPart = invalidToken ? ', error="invalid_token"' : ''
  return withCors(
    Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } },
      {
        status: 401,
        headers: {
          'www-authenticate': `Bearer resource_metadata="${metadataUrl}", scope="${MCP_SCOPE}"${errorPart}`,
          'cache-control': 'no-store',
        },
      },
    ),
  )
}

export async function limitAuth(request: Request, scope: string): Promise<boolean> {
  if (!env.AUTH_LIMITER) return true
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const { success } = await env.AUTH_LIMITER.limit({ key: `${ip}:${scope}` })
  return success
}

export async function readBody(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) return null
  if (!request.body) {
    const raw = await request.text()
    return new TextEncoder().encode(raw).byteLength > maxBytes ? null : raw
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(out)
}

/** Authenticates `/api/mcp` for GET/DELETE probes so unauthenticated clients receive the 401 OAuth discovery challenge. */
export async function receiveUnsupportedMcpMethod(request: Request): Promise<Response> {
  const token = extractBearerToken(request)
  if (!token) return unauthorizedChallenge(false)
  const actor = await authenticateOAuthToken(token, { waitUntil })
  if (!actor) return unauthorizedChallenge(true)
  return withCors(new Response(null, { status: 405, headers: { allow: 'POST, OPTIONS' } }))
}

/** Handles `POST /api/mcp` per MCP Streamable HTTP + OAuth 2.1 specification. */
export async function receiveMcpRequest(request: Request): Promise<Response> {
  const token = extractBearerToken(request)
  if (!token) return unauthorizedChallenge(false)

  const actor = await authenticateOAuthToken(token, { waitUntil })
  if (!actor) {
    if (!(await limitAuth(request, '/api/mcp'))) {
      return withCors(
        Response.json({ jsonrpc: '2.0', id: null, error: { code: -32029, message: 'Too many authentication attempts' } }, { status: 429 }),
      )
    }
    return unauthorizedChallenge(true)
  }

  if (env.MCP_LIMITER) {
    const { success } = await env.MCP_LIMITER.limit({ key: actor.grantId })
    if (!success) {
      return withCors(
        Response.json({ jsonrpc: '2.0', id: null, error: { code: -32029, message: 'Rate limit exceeded. Slow down and retry.' } }, { status: 429 }),
      )
    }
  }

  const protocolHeader = request.headers.get('mcp-protocol-version')
  if (protocolHeader && !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(protocolHeader)) {
    return withCors(
      Response.json(
        { jsonrpc: '2.0', id: null, error: { code: -32600, message: `Unsupported MCP-Protocol-Version: ${protocolHeader}` } },
        { status: 400 },
      ),
    )
  }

  const raw = await readBody(request, MAX_MCP_BODY_BYTES)
  if (raw === null) return withCors(new Response(null, { status: 413 }))

  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return withCors(Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 }))
  }

  const sessionClient = await decodeMcpSession(actor.grantId, request.headers.get('mcp-session-id'))
  const effectiveActor: McpActor = sessionClient ? { ...actor, client: sessionClient } : actor

  const analytics = createMcpAnalytics({
    userId: actor.userId,
    client: effectiveActor.client,
    protocolVersion: protocolHeader ?? undefined,
    userAgent: request.headers.get('user-agent') ?? undefined,
  })
  let initializedClient: McpClientInfo | undefined
  const response = await handleMcpPayload(effectiveActor, payload, {
    onClientInfo: async (client) => {
      initializedClient = client
      await recordMcpClientInfo(actor.grantId, client)
    },
    analytics,
  })
  const version = protocolHeader ?? LATEST_PROTOCOL_VERSION
  const sessionHeader = initializedClient ? await encodeMcpSession(actor.grantId, initializedClient) : null
  // The session header a client sends back on every call after initialize; the grant when it has none.
  if (analytics) waitUntil(analytics.send(sessionHeader ?? request.headers.get('mcp-session-id') ?? actor.grantId))
  if (response === null) {
    return withCors(
      new Response(null, {
        status: 202,
        headers: { 'mcp-protocol-version': version, ...(sessionHeader && { 'mcp-session-id': sessionHeader }) },
      }),
    )
  }
  return withCors(
    Response.json(response, {
      status: 200,
      headers: {
        'mcp-protocol-version': version,
        'cache-control': 'no-store',
        ...(sessionHeader && { 'mcp-session-id': sessionHeader }),
      },
    }),
  )
}

export function serveProtectedResourceMetadata(): Response {
  return withCors(Response.json(protectedResourceMetadata(), { headers: { 'cache-control': 'public, max-age=300' } }))
}

export function serveAuthorizationServerMetadata(): Response {
  return withCors(Response.json(authorizationServerMetadata(), { headers: { 'cache-control': 'public, max-age=300' } }))
}

/** Handles `POST /api/oauth/register` (RFC 7591 Dynamic Client Registration). */
export async function receiveOAuthRegister(request: Request): Promise<Response> {
  if (!(await limitAuth(request, '/api/oauth/register'))) {
    return withCors(Response.json({ error: 'too_many_requests', error_description: 'Try again in a minute.' }, { status: 429 }))
  }
  const raw = await readBody(request, MAX_OAUTH_BODY_BYTES)
  if (raw === null) return withCors(new Response(null, { status: 413 }))
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return withCors(Response.json({ error: 'invalid_client_metadata', error_description: 'Body must be JSON.' }, { status: 400 }))
  }
  const result = await registerOAuthClient(body)
  if (!result.ok) {
    return withCors(Response.json({ error: result.error, error_description: result.description }, { status: 400, headers: { 'cache-control': 'no-store' } }))
  }
  return withCors(Response.json(result.client, { status: 201, headers: { 'cache-control': 'no-store' } }))
}

async function parseFormOrJson(request: Request): Promise<Record<string, string | undefined> | null> {
  const raw = await readBody(request, MAX_OAUTH_BODY_BYTES)
  if (raw === null) return null
  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
      const out: Record<string, string | undefined> = {}
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v
      }
      return out
    } catch {
      return null
    }
  }
  const params = new URLSearchParams(raw)
  const out: Record<string, string | undefined> = {}
  for (const [k, v] of params.entries()) out[k] = v
  return out
}

/** Handles `POST /api/oauth/token` (authorization_code with PKCE S256 + refresh_token rotation). */
export async function receiveOAuthToken(request: Request): Promise<Response> {
  if (!(await limitAuth(request, '/api/oauth/token'))) {
    return withCors(Response.json({ error: 'invalid_request', error_description: 'Too many requests.' }, { status: 429, headers: { 'cache-control': 'no-store' } }))
  }
  const fields = await parseFormOrJson(request)
  if (!fields) {
    return withCors(Response.json({ error: 'invalid_request', error_description: 'Invalid request body.' }, { status: 400, headers: { 'cache-control': 'no-store' } }))
  }
  const result = await exchangeOAuthToken(fields)
  if (!result.ok) {
    return withCors(
      Response.json({ error: result.error, error_description: result.description }, { status: result.status, headers: { 'cache-control': 'no-store' } }),
    )
  }
  return withCors(Response.json(result.tokens, { status: 200, headers: { 'cache-control': 'no-store', pragma: 'no-cache' } }))
}

/** Handles `POST /api/oauth/revoke` (RFC 7009). Always returns 200. */
export async function receiveOAuthRevoke(request: Request): Promise<Response> {
  const fields = (await parseFormOrJson(request)) ?? {}
  await revokeOAuthToken(fields)
  return withCors(new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } }))
}
