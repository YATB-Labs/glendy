// Every refusal of the public API: RFC 9457 problem details, with the operation's own stable code in `code`.
import { env } from 'cloudflare:workers'

/** The HTTP status of each error code. One that is not here is a request that was understood and refused: 422. */
export const ERROR_STATUS: Record<string, number> = {
  invalid_request: 400,
  unauthorized: 401,
  insufficient_balance: 402,
  insufficient_scope: 403,
  forbidden: 403,
  feature_not_enabled: 403,
  payer_only: 403,
  plan_required: 403,
  not_yours: 403,
  not_found: 404,
  method_not_allowed: 405,
  payload_too_large: 413,
  unsupported_media_type: 415,
  idempotency_key_in_use: 409,
  conflict: 409,
  changed: 409,
  stale_revision: 409,
  not_ready: 409,
  not_draft: 409,
  not_pending: 409,
  in_progress: 409,
  busy: 409,
  last_owner: 409,
  id_taken: 409,
  name_taken: 409,
  keyword_taken: 409,
  post_taken: 409,
  next_post_taken: 409,
  all_posts_taken: 409,
  job_conflict: 409,
  already_started: 409,
  already_finished: 409,
  already_uploaded: 409,
  already_posted: 409,
  already_sent: 409,
  answer_too_large: 409,
  not_waiting: 409,
  old_reply_left: 409,
  thread_changed: 409,
  version_not_ready: 409,
  nothing_to_undo: 409,
  nothing_to_redo: 409,
  media_not_ready: 409,
  idempotency_key_reused: 422,
  rate_limited: 429,
  monthly_limit_reached: 429,
  weekly_free_limit_reached: 429,
  internal_error: 500,
  render_failed: 502,
  send_failed: 502,
  portal_failed: 502,
  uncertain: 502,
}

export const statusOf = (code: string) => ERROR_STATUS[code] ?? (/_not_found$/.test(code) ? 404 : 422)

const SHARED_LIMIT = 'API requests and MCP calls share one allowance.'
/** What to say for a code, in place of the words written for an AI agent. */
const DETAILS: Record<string, string> = {
  invalid_request: 'The request is malformed. See errors.',
  invalid_input: 'Some values are not valid. See errors.',
  unauthorized: 'Send a valid API key as Authorization: Bearer <key>.',
  forbidden: 'Your role in this brand does not allow this.',
  feature_not_enabled: 'This feature is on only for some accounts, and not for yours.',
  not_found: "Nothing with that id in this key's brand, or no such route.",
  payload_too_large: 'The body is larger than 6 MiB.',
  unsupported_media_type: 'Send the body as application/json.',
  idempotency_key_in_use: 'A request with this Idempotency-Key is still running. Wait, then send it again.',
  idempotency_key_reused: 'This Idempotency-Key was sent with another request. Use a new key for each new request.',
  answer_too_large: 'The first request with this Idempotency-Key was carried out, but its answer is too long to send again. Read the resource.',
  rate_limited: 'Too many requests. Wait for Retry-After seconds.',
  monthly_limit_reached: `This brand used all of its calls for the month. ${SHARED_LIMIT}`,
  weekly_free_limit_reached: `You used all of your free calls for the week. ${SHARED_LIMIT}`,
  internal_error: 'Something went wrong on our side. Try again, and quote requestId if it keeps failing.',
}

const sentence = (code: string) => `${code.charAt(0).toUpperCase()}${code.slice(1).replaceAll('_', ' ')}`

const docsUrl = () => (env.BETTER_AUTH_URL ? new URL('/docs/api#errors', env.BETTER_AUTH_URL).href : '/docs/api#errors')

export type Problem = { code: string; detail?: string; headers?: Record<string, string>; extra?: Record<string, unknown> }

/** `extra`: more members, such as `errors`, or an operation's own. They never replace the standard ones. */
export function problem({ code, detail, headers, extra }: Problem, at: { requestId: string; path: string }): Response {
  const status = statusOf(code)
  const body = { ...extra, type: docsUrl(), title: sentence(code), status, detail: DETAILS[code] ?? detail ?? sentence(code), instance: at.path, code, requestId: at.requestId }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/problem+json', ...(status === 401 && { 'www-authenticate': 'Bearer' }), ...headers },
  })
}
