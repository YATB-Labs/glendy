import { waitUntil } from 'cloudflare:workers'
import { PostHog } from 'posthog-node'
import type { KnownClientId } from '#/lib/agent-actor'
import type { ReferralSource, UseCase } from './db/schema'
import { ExpectedError } from './expected-error'
import type { Platform } from './social/types'

const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST
let client: PostHog | undefined

export function getServerPostHog() {
  if (!token || !host) return undefined
  return (client ??= new PostHog(token, { host, requestTimeout: 2000, fetchRetryCount: 0 }))
}

export type ExceptionSource = 'server_function' | 'worker' | 'cron' | 'workflow' | 'durable_object' | 'mcp_tool'

// One error that bubbles through two capture points is one event.
const reported = new WeakSet<Error>()
const originals = new WeakMap<Error, unknown>()

/** `replacement`, thrown in `original`'s place where Workflows would record the original's message. Error Tracking judges and reports `original`. */
export function standIn(replacement: Error, original: unknown): Error {
  originals.set(replacement, original)
  return replacement
}

/** Keeps a later capture point from reporting `error`. */
export function markReported(error: unknown) {
  if (error instanceof Error) reported.add(error)
}

/** `error` and its causes, bounded against cycles. */
function causeChain(error: Error) {
  const chain = [error]
  for (let next = error.cause; next instanceof Error && !chain.includes(next) && chain.length < 8; next = next.cause) chain.push(next)
  return chain
}

/** The name and V8 frames of `error`. Provider and database messages can include credentials, query parameters or comment text. */
function scrub(error: Error, cause: Error | undefined) {
  const scrubbed = new Error(error.name, cause && { cause })
  scrubbed.name = error.name
  if (error.stack) {
    // The message goes first, so none of its lines can pass for a frame.
    const frames = error.stack.replace(error.message, '').split('\n').filter((line) => /^\s+at .*(:\d+:\d+\)?|\((<anonymous>|native)\))$/.test(line))
    scrubbed.stack = [scrubbed.name, ...frames].join('\n')
  }
  return scrubbed
}

async function sendException(chain: Error[], properties: Record<string, string>) {
  const exception = chain.reduceRight<Error | undefined>((cause, error) => scrub(error, cause), undefined)
  await getServerPostHog()?.captureExceptionImmediate(exception, { properties })
}

/** Reports an unexpected failure once, after the response. An ExpectedError, or anything it caused, is left out. */
export function captureServerException(error: unknown, source: ExceptionSource, properties?: Record<string, string>) {
  const original = error instanceof Error && originals.has(error) ? originals.get(error) : error
  if (!(original instanceof Error)) return
  const chain = causeChain(original)
  if (chain.some((e) => e instanceof ExpectedError)) return
  const seen = reported.has(error as Error) || chain.some((e) => reported.has(e))
  markReported(original)
  markReported(error)
  if (seen || !token || !host) return
  waitUntil(sendException(chain, { ...properties, source }).catch(() => undefined))
}

/** Reports something that broke without an exception to show for it. Issues group by `name`, so give each kind its own. */
export const captureProblem = (name: string, source: ExceptionSource, properties?: Record<string, string>) =>
  captureServerException(Object.assign(new Error(name), { name }), source, properties)

/** The onboarding funnel's saved steps (docs/onboarding-funnel.md). Fixed values only: never a name, an email or free text. */
type FunnelEvent =
  | { event: 'signed_up'; properties: { method: 'email' | 'google' } }
  // `outcome` was also `skipped` while the story had a Skip button.
  | { event: 'welcome_finished'; properties: { outcome: 'completed' } }
  | { event: 'onboarding_step_completed'; properties: { step: 'you'; use_case: UseCase; referral_source: ReferralSource } | { step: 'brand' } }
  | { event: 'social_account_connected'; properties: { platform: Platform; during_onboarding: boolean } }
  // An agent called `verify_connection` for the first time, so its tools work. `mcp_client_authorized` below is only the sign-in.
  | { event: 'mcp_client_verified'; properties: { client_name: KnownClientId | 'other'; during_onboarding: boolean } }
  | { event: 'onboarding_completed' }

/** How work the user started turned out, sent by the write that ended it, so a repeated step adds none. Fixed values only, as above. */
type OutcomeEvent =
  // One attempt at one account. `failed` includes a post the platform never confirmed. No `source`: a job from before it was stored.
  | { event: 'post_publish_finished'; properties: { platform: Platform; status: 'published' | 'failed'; scheduled: boolean; source?: 'mcp' | 'api' | 'web' } }
  // `token_revoked`: the platform rejected the token, so the account needs reconnecting.
  | { event: 'social_account_disconnected'; properties: { platform: Platform; reason: 'user_requested' | 'token_revoked' } }
  // One public reply or private message. `failed` includes one that may have gone out.
  | { event: 'auto_reply_sent'; properties: { platform: Platform; status: 'sent' | 'failed' } }
  // A client names itself when it registers, so only a name we know is sent.
  | { event: 'mcp_client_authorized'; properties: { client_name: KnownClientId | 'other' } }

/** Sends `event` for the user after the response. Never fails or slows the caller. */
export function captureUserEvent(userId: string, event: FunnelEvent | OutcomeEvent) {
  try {
    const client = getServerPostHog()
    if (client) waitUntil(client.captureImmediate({ distinctId: userId, ...event }).catch(() => undefined))
  } catch {
    // Its callers run after a post or a reply has gone out: a throw here would fail finished work.
  }
}
