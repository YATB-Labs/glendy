import { waitUntil } from 'cloudflare:workers'
import { PostHog } from 'posthog-node'
import type { ReferralSource, UseCase } from './db/schema'
import type { Platform } from './social/types'

const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST
let client: PostHog | undefined

export function getServerPostHog() {
  if (!token || !host) return undefined
  return (client ??= new PostHog(token, { host, requestTimeout: 2000, fetchRetryCount: 0 }))
}

async function sendException(error: Error, source: 'server_function' | 'worker') {
  // Provider and database messages can include credentials or query parameters.
  const exception = new Error(error.name)
  exception.name = error.name
  if (error.stack) {
    const frames = error.stack.split('\n').filter((line) => /^\s+at /.test(line))
    exception.stack = [exception.name, ...frames].join('\n')
  }
  await getServerPostHog()?.captureExceptionImmediate(exception, { properties: { source } })
}

export function captureServerException(error: Error, source: 'server_function' | 'worker') {
  if (token && host) waitUntil(sendException(error, source).catch(() => undefined))
}

/** The onboarding funnel's saved steps (docs/onboarding-funnel.md). Fixed values only: never a name, an email or free text. */
type FunnelEvent =
  | { event: 'signed_up'; properties: { method: 'email' | 'google' } }
  | { event: 'onboarding_step_completed'; properties: { step: 'you'; use_case: UseCase; referral_source: ReferralSource } | { step: 'brand' } }
  | { event: 'social_account_connected'; properties: { platform: Platform; during_onboarding: boolean } }
  | { event: 'onboarding_completed' }

/** Sends `event` for the user after the response. Never fails or slows the caller. */
export function captureFunnelEvent(userId: string, event: FunnelEvent) {
  const client = getServerPostHog()
  if (client) waitUntil(client.captureImmediate({ distinctId: userId, ...event }).catch(() => undefined))
}
