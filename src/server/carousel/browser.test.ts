import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { screenshotPages } from './browser'

const LAUNCH = 'https://browser-run.invalid/v1/devtools/browser'
const size = { width: 1080, height: 1350 }
const launches = vi.fn<() => Response>()

beforeEach(() => {
  vi.useFakeTimers()
  launches.mockReset()
  Object.assign(env, { BROWSER: { fetch: async (url: string) => (url === LAUNCH ? launches() : new Response('no socket', { status: 500 })) } })
})
afterEach(() => vi.useRealTimers())

const busy = (headers?: Record<string, string>) => new Response('Too many requests', { status: 429, headers })
const outcome = async () => {
  const shot = screenshotPages(['https://x.test'], size).catch((error: Error) => error.message)
  await vi.runAllTimersAsync()
  return shot
}

it('waits as long as Browser Run asks, then starts the browser', async () => {
  const times: number[] = []
  launches.mockImplementation(() => (times.push(Date.now()), times.length < 3 ? busy({ 'retry-after': '2' }) : Response.json({ sessionId: 's1' })))
  expect(await outcome()).toBe('Browser Run answered 500 instead of a WebSocket')
  expect(times).toHaveLength(3)
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(2000)
})

it('gives up on a limit that does not clear, and at once on any other refusal', async () => {
  launches.mockImplementation(() => busy())
  expect(await outcome()).toContain('429')
  expect(launches.mock.calls.length).toBeGreaterThan(1)
  launches.mockReset().mockImplementation(() => new Response('down', { status: 503 }))
  expect(await outcome()).toContain('503')
  expect(launches).toHaveBeenCalledTimes(1)
})
