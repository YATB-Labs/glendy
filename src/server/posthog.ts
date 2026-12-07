import { waitUntil } from 'cloudflare:workers'
import { PostHog } from 'posthog-node'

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
