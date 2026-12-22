// glendy's structured server logs. Each entry goes to Cloudflare Workers Logs (console, where every field is indexed)
// and to PostHog Logs (OTLP, through posthog-node) when PostHog is configured. An entry carries ids, codes and states:
// never a token, comment or message text, or a username. A platform's own words go through platformError(), which
// redacts them.
import { waitUntil } from 'cloudflare:workers'
import { PostHog } from 'posthog-node'
import { siteConfig } from '#/lib/site'
import { PlatformError } from '#/server/social/types'

export type LogLevel = 'info' | 'warn' | 'error'
export type LogFields = Record<string, string | number | boolean | null | undefined>

/** Writes one entry to both places. It never throws and never waits: PostHog gets its copy in waitUntil, once, within
 *  two seconds. */
export function log(level: LogLevel, message: string, fields: LogFields = {}) {
  try {
    const attributes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null))
    console[level]({ message, ...attributes })
    const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
    const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST
    if (!token || !host) return
    // A client for each entry: a shared one queues entries and joins a flush already running, and a Worker can't wait on
    // I/O another request started.
    // shortcut: a request per entry, so a burst past a Worker's six connections can lose PostHog copies; batch if that shows.
    const client = new PostHog(token, { host, requestTimeout: 2000, fetchRetryCount: 0, logs: { serviceName: siteConfig.name } })
    client.captureLog({ level, body: message, attributes })
    waitUntil(client.shutdown(2000).catch(() => undefined))
  } catch {
    // Logging must never break what it describes.
  }
}

const MAX_MESSAGE = 300

/** What a call sent that must not come back in a log: its token, and texts a person wrote. */
export type Private = { token?: string; texts?: readonly (string | null | undefined)[] }

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** Whether `said` repeats `text`: three of its words in a row, or all of a shorter one, whatever the case, the
 *  punctuation or where it was cut. */
function repeats(said: string, text: string) {
  const own = words(text)
  // Emoji alone.
  if (!own.length) return text.trim() !== '' && said.includes(text.trim())
  const run = Math.min(3, own.length)
  const heard = ` ${words(said).join(' ')} `
  return own.some((_, i) => i + run <= own.length && heard.includes(` ${own.slice(i, i + run).join(' ')} `))
}

/** A platform's words with tokens, links and long opaque strings taken out; numeric ids stay. All of it is withheld when
 *  it repeats one of the private texts: the error's codes still say what happened. */
export function redact(text: string, { token, texts = [] }: Private = {}) {
  const safe = (token ? text.replaceAll(token, '[token]') : text)
    // Platforms can quote what was sent as JSON.
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[nrt]/g, ' ')
  if (texts.some((t) => t && repeats(safe, t))) return '[withheld: it quotes private text]'
  return safe
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\b(?:EAA|IGQ|IGA)[\w.-]+/g, '[token]')
    .replace(/(access_token|appsecret_proof|client_secret)\W+[\w.|-]+/gi, '$1=[token]')
    .replace(/[\w-]{32,}/g, '[redacted]')
    .slice(0, MAX_MESSAGE)
}

/** What a platform said when it refused a call, as log fields. `sent`: what the call carried, in case it is quoted. */
export function platformError(error: unknown, sent?: Private): LogFields {
  if (!(error instanceof PlatformError)) return errorCode(error)
  const { httpStatus, code, subcode, type, message, logId, isTransient, network } = error.detail
  return {
    platform_error_kind: error.kind,
    platform_http_status: httpStatus,
    platform_error_code: code,
    platform_error_subcode: subcode,
    platform_error_type: type,
    platform_error_message: message && redact(message, sent),
    platform_trace_id: logId,
    platform_is_transient: isTransient,
    platform_network_error: network,
  }
}

/** Any other error as log fields: its name and D1's or SQLite's codes. Never its message, which can carry a query's
 *  parameters. */
export function errorCode(error: unknown): LogFields {
  if (!(error instanceof Error)) return { error_name: typeof error }
  const words = `${error.message} ${error.cause instanceof Error ? error.cause.message : ''}`
  return { error_name: error.name, error_code: [...new Set(words.match(/\b(?:D1|SQLITE)_[A-Z_]+/g))].join(' ') || undefined }
}
