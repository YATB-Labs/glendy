// The public REST API's one HTTP adapter (/api/v1/*): key, rate limit, route, scope, input, Idempotency-Key, then the
// tool, through the same executeMcpTool as MCP. It takes no cookie and no MCP token: only an API key.
import { env, waitUntil } from 'cloudflare:workers'
import { uuidFrom } from '#/lib/uuid'
import { exportImage, exportZip, slidesFromQuery } from '#/server/carousel/exports'
import type { InputIssue } from '#/server/input-issues'
import { log } from '#/server/log'
import { byExportId } from '#/server/mcp/brand-of'
import { extractBearerToken, limitAuth, MAX_MCP_BODY_BYTES, readBody } from '#/server/mcp/http'
import { executeMcpTool, TOOL_FLAGS, type McpToolDispatchResult } from '#/server/mcp/tools'
import { captureServerException } from '#/server/posthog'
import { attachment, streamObject } from '#/server/r2-response'
import { claimIdempotencyKey, MAX_KEPT_BYTES, type Answer } from './idempotency'
import { forHttp, readInput, type Page } from './input'
import { authenticateApiKey, recordApiCall, type ApiActor } from './keys'
import { openApiDocument } from './openapi'
import { problem, type Problem } from './problem'
import { API_BASE, decodeSegment, HIDDEN_PLATFORM, matchPath, takesIdempotencyKey, type ApiRoute } from './routes'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, Idempotency-Key, X-Request-Id',
  'access-control-expose-headers': 'X-Request-Id, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After, Idempotency-Replayed, Location, Allow, WWW-Authenticate',
  'access-control-max-age': '86400',
}

/** What a request turned out to be, for its log line and audit row. */
type Trace = { actor?: ApiActor; route?: ApiRoute }
type Context = { request: Request; path: string; query: URLSearchParams; requestId: string; headers: Record<string, string>; trace: Trace }

const REQUEST_ID = /^[\w.-]{1,128}$/

export async function receiveApiRequest(request: Request): Promise<Response> {
  const started = Date.now()
  const given = request.headers.get('x-request-id')
  const requestId = given && REQUEST_ID.test(given) ? given : crypto.randomUUID()
  const url = new URL(request.url)
  const context: Context = { request, path: url.pathname.slice(API_BASE.length), query: url.searchParams, requestId, headers: { 'cache-control': 'no-store' }, trace: {} }
  let response: Response
  try {
    response = request.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await answer(context)
  } catch (error) {
    response = failed(error, context)
  }
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries({ ...CORS, 'x-request-id': requestId })) headers.set(name, value)
  for (const [name, value] of Object.entries(context.headers)) if (!headers.has(name)) headers.set(name, value)

  const { actor, route } = context.trace
  if (request.method !== 'OPTIONS') {
    log('info', 'api_request', { request_id: requestId, key_id: actor?.keyId, brand_id: actor?.onlyBrandId, operation: route?.tool, method: request.method, status: response.status, duration_ms: Date.now() - started })
  }
  if (actor && route && route.scope !== 'read') {
    waitUntil(recordApiCall(actor, { action: route.tool, status: response.status, requestId }).catch((error: unknown) => captureServerException(error, 'worker', { route: 'api_audit' })))
  }
  return new Response(response.body, { status: response.status, headers })
}

const refuse = (context: Context, refusal: Problem) => problem(refusal, { requestId: context.requestId, path: `${API_BASE}${context.path}` })

function failed(error: unknown, context: Context) {
  captureServerException(error, 'worker', { route: 'api' })
  log('error', 'api_request_failed', { request_id: context.requestId, operation: context.trace.route?.tool, error_name: error instanceof Error ? error.name : typeof error })
  return refuse(context, { code: 'internal_error' })
}

async function answer(context: Context): Promise<Response> {
  const { request, path } = context
  if (path === '/openapi.json' && request.method === 'GET') return Response.json(openApiDocument(), { headers: { 'cache-control': 'public, max-age=300' } })

  const secret = extractBearerToken(request)
  const key = secret && (await authenticateApiKey(secret))
  if (!key) {
    if (secret && !(await limitAuth(request, API_BASE))) return refuse(context, { code: 'rate_limited', headers: { 'retry-after': '60' } })
    return refuse(context, { code: 'unauthorized' })
  }
  const { actor, scopes, rate } = key
  context.trace.actor = actor
  Object.assign(context.headers, { 'ratelimit-limit': `${rate.limit}`, 'ratelimit-remaining': `${rate.remaining}`, 'ratelimit-reset': `${rate.reset}` })
  if (rate.exceeded) return refuse(context, { code: 'rate_limited', headers: { 'retry-after': `${rate.reset}` } })

  const file = request.method === 'GET' && /^\/exports\/([^/]+)\/(?:images\/(\d+)|zip)$/.exec(path)
  if (file) return scopes.includes('read') ? download(context, actor, file[1]!, file[2]) : refuse(context, needs('read'))

  const found = matchPath(path)
  if (!found) return refuse(context, { code: 'not_found' })
  const route = found.byMethod.get(request.method)
  if (!route) return refuse(context, { code: 'method_not_allowed', headers: { allow: [...found.byMethod.keys(), 'OPTIONS'].join(', ') } })
  context.trace.route = route
  if (!scopes.includes(route.scope)) return refuse(context, needs(route.scope))

  // The one id of a brand that the key can name is its own.
  if (found.params.brandId !== undefined && found.params.brandId !== actor.onlyBrandId) return refuse(context, { code: 'not_found' })

  const body = await readJson(context)
  if ('code' in body) return refuse(context, body)
  const input = readInput(route, { params: found.params, query: context.query, body: body.json, brandId: actor.onlyBrandId })
  if (!input.ok) return refuse(context, { code: 'invalid_request', extra: { errors: input.errors } })

  const idempotencyKey = takesIdempotencyKey(route) ? request.headers.get('idempotency-key') : null
  if (idempotencyKey === null) return run(context, actor, route, input.args, input.page)
  if (!/^[\x21-\x7e]{1,255}$/.test(idempotencyKey)) return refuse(context, { code: 'invalid_request', extra: { errors: [{ path: 'Idempotency-Key', message: 'Idempotency-Key is 1 to 255 visible ASCII characters.', expected: 'a UUID' }] } })
  const claim = await claimIdempotencyKey(actor.keyId, { key: idempotencyKey, request: `${route.method} ${path}?${context.query}\n${body.raw}`, repeatable: Boolean(route.once) })
  if (claim.kind === 'in_use') return refuse(context, { code: 'idempotency_key_in_use', headers: { 'retry-after': '2' } })
  if (claim.kind === 'reused') return refuse(context, { code: 'idempotency_key_reused' })
  if (claim.kind === 'replay') return replay(claim.answer)
  const response = await run(context, actor, route, input.args, input.page, idempotencyKey).catch((error: unknown) => failed(error, context))
  const text = await response.text()
  // A refusal changed nothing, so the key is free for a corrected request. After a crash nobody knows what was done, so
  // unless the work can only happen once, the key keeps that answer.
  const keep = response.ok || (response.status === 500 && !route.once) || Boolean(route.keeps?.includes((JSON.parse(text) as { code: string }).code))
  const tooLong = new TextEncoder().encode(text).length > MAX_KEPT_BYTES
  const kept = tooLong ? refuse(context, { code: 'answer_too_large' }) : null
  const answered = { status: kept?.status ?? response.status, body: kept ? await kept.text() : text, location: response.headers.get('location') }
  // The work is done, so a failure to remember it must not turn its answer into an error.
  await claim.settle(keep ? answered : null).catch((error: unknown) => captureServerException(error, 'worker', { route: 'api_idempotency' }))
  return new Response(text, response)
}

const needs = (scope: string): Problem => ({ code: 'insufficient_scope', detail: `This key lacks the ${scope} scope.`, extra: { requiredScope: scope } })

const replay = ({ status, body, location }: Answer) =>
  new Response(body, { status, headers: { 'content-type': status < 400 ? 'application/json' : 'application/problem+json', 'idempotency-replayed': 'true', ...(location && { location }) } })

/** The body as a JSON object. None is an empty one. */
async function readJson({ request }: Context): Promise<{ raw: string; json: Record<string, unknown> } | Problem> {
  if (request.method === 'GET') return { raw: '', json: {} }
  const raw = await readBody(request, MAX_MCP_BODY_BYTES)
  if (raw === null) return { code: 'payload_too_large' }
  if (raw.trim() === '') return { raw, json: {} }
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return { code: 'unsupported_media_type' }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    json = null
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { code: 'invalid_request', extra: { errors: [{ path: '(body)', message: 'The body is not a JSON object.', expected: 'a JSON object' }] } }
  return { raw, json: json as Record<string, unknown> }
}

async function run(context: Context, actor: ApiActor, route: ApiRoute, args: Record<string, unknown>, page: Page, idempotencyKey?: string): Promise<Response> {
  if (route.once) {
    if (idempotencyKey !== undefined) args[route.once] = await uuidFrom(`api.${actor.keyId}.${route.tool}.${idempotencyKey}`)
    else if (route.once === 'commentId') args.commentId = crypto.randomUUID()
  }
  const done = await executeMcpTool(actor, route.tool, args)
  // Over MCP a tool behind a flag doesn't exist without it. The docs list its route, so here the answer says why it won't run.
  if (done.kind === 'unknown_tool') return refuse(context, { code: TOOL_FLAGS.has(route.tool) ? 'feature_not_enabled' : 'not_found' })
  return done.isError ? refusal(context, route, done.result) : success(route, done, page)
}

const EXPORT_FILE = /^(?:https?:\/\/[^/]+)?\/api\/exports\//

/** A result as the API shows it: no links that only a cookie opens. The wallet's balance is for the keys that may read billing. */
function toPublic(route: ApiRoute, value: unknown): Record<string, unknown> {
  const json = JSON.stringify(value, (name, field: unknown) => {
    if (name === 'avatarUrl' || (name === 'balanceUsd' && route.scope !== 'manage')) return undefined
    if ((name === 'url' || name === 'zipUrl') && typeof field === 'string' && EXPORT_FILE.test(field)) return new URL(field.replace(EXPORT_FILE, `${API_BASE}/exports/`), env.BETTER_AUTH_URL).href
    return field
  })
  // The operations leave it out. If one ever doesn't, nothing goes out at all.
  if (json.includes(`"platform":"${HIDDEN_PLATFORM}"`)) throw new Error('A result for the API holds data of a hidden platform')
  return JSON.parse(json) as Record<string, unknown>
}

function refusal(context: Context, route: ApiRoute, result: Record<string, unknown>): Response {
  const { ok: _ok, error, message, issues, ...extra } = toPublic(route, result)
  const errors = (issues as InputIssue[] | undefined)?.map(({ path, message: words, expected }) => ({ path: path === route.list?.cursor ? 'cursor' : path, message: forHttp(words), expected: forHttp(expected) }))
  const resets = typeof extra.resetsAt === 'string' ? Math.max(1, Math.ceil((Date.parse(extra.resetsAt) - Date.now()) / 1000)) : null
  const code = String(error)
  return refuse(context, {
    code,
    detail: typeof message === 'string' ? forHttp(message) : undefined,
    headers: resets ? { 'retry-after': `${resets}` } : code === 'rate_limited' ? { 'retry-after': '60' } : undefined,
    extra: { ...extra, ...(errors && { errors }) },
  })
}

const at = (value: unknown, path: string) => path.split('.').reduce<unknown>((part, name) => (part as Record<string, unknown> | undefined)?.[name], value)

function success(route: ApiRoute, { result, content }: Extract<McpToolDispatchResult, { kind: 'result' }>, page: Page): Response {
  const { ok: _ok, ...body } = toPublic(route, result)
  const images = content?.flatMap((block) => (block.type === 'image' ? [{ mimeType: block.mimeType, data: block.data }] : []))
  const id = route.location && at(body, route.location.id)
  return Response.json(
    { ...(route.list ? paged(route.list, body, page) : body), ...(images?.length && { images }) },
    { status: route.status ?? 200, headers: typeof id === 'string' ? { location: `${API_BASE}${route.location!.path}/${encodeURIComponent(id)}` } : {} },
  )
}

/** A list as every list of the API is: `data`, `nextCursor` and `hasMore`, then what else the tool says. */
function paged({ items, cursor, omit = [] }: NonNullable<ApiRoute['list']>, body: Record<string, unknown>, { limit, start }: Page) {
  const { [items]: all, next, nextCursor: toolCursor, ...rest } = body
  let data = all as Record<string, unknown>[]
  let nextCursor = toolCursor ?? next ?? null
  if (!cursor) {
    // shortcut: the tool reads the whole list and this cuts it, fine while these lists are short; give the tool a cursor when one grows.
    nextCursor = start + limit < data.length ? start + limit : null
    data = data.slice(start, start + limit)
  }
  return { data: data.map((item) => Object.fromEntries(Object.entries(item).filter(([name]) => !omit.includes(name)))), nextCursor: nextCursor === null ? null : String(nextCursor), hasMore: nextCursor !== null, ...rest }
}

/** A file of an export, for its brand's keys. Free, as over MCP. */
async function download(context: Context, actor: ApiActor, segment: string, ordinal: string | undefined): Promise<Response> {
  const exportId = decodeSegment(segment) ?? ''
  const owner = await byExportId(actor, { exportId })
  if (owner.kind !== 'brand') return refuse(context, { code: 'not_found' })
  if (ordinal !== undefined) {
    const image = await exportImage(actor, { exportId, ordinal: Number(ordinal) })
    return sent(context, image?.ok ? await streamObject(image, {}) : null)
  }
  const zip = await exportZip(actor, { exportId, slides: slidesFromQuery(context.query.get('slides')) })
  if (!zip.ok) return refuse(context, { code: zip.error })
  return sent(context, await streamObject(zip, { 'content-disposition': attachment(zip.filename) }))
}

/** The file, or a problem when storage has none. */
const sent = (context: Context, file: Response | null) => (file?.ok ? file : refuse(context, { code: 'not_found' }))
