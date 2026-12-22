import { gunzipSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import { ExpectedError } from './expected-error'

const pending = vi.hoisted(() => [] as Promise<unknown>[])
vi.mock('cloudflare:workers', () => ({ waitUntil: (promise: Promise<unknown>) => void pending.push(promise) }))

vi.stubEnv('VITE_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test')
vi.stubEnv('VITE_PUBLIC_POSTHOG_HOST', 'https://ph.test')
const waitUntil = vi.hoisted(() => vi.fn())
vi.mock('cloudflare:workers', () => ({ waitUntil }))
const { captureServerException, captureUserEvent, standIn } = await import('./posthog')

afterEach(() => vi.restoreAllMocks())

const stubFetch = () => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'))

/** The $exception events sent, once every send handed to waitUntil has finished. */
async function sent(fetched: ReturnType<typeof stubFetch>) {
  await Promise.all(pending.splice(0))
  const bodies = await Promise.all(
    fetched.mock.calls.map(async ([, init]) => {
      const raw = Buffer.from(await new Response(init!.body).arrayBuffer())
      return JSON.parse((raw[0] === 0x1f ? gunzipSync(raw) : raw).toString())
    }),
  )
  return bodies.flatMap((body) => body.batch ?? [body])
}

it('sends the source, the properties and the frames of the error and its cause, and no message', async () => {
  const fetched = stubFetch()
  const cause = new RangeError('D1_ERROR near secret-token')
  const error = new TypeError('secret comment\n  at 5pm call me\n    at 10:30:00', { cause })
  captureServerException(error, 'cron', { cron: '* * * * *' })
  const [event, ...rest] = await sent(fetched)
  expect(rest).toEqual([])
  expect(event.event).toBe('$exception')
  expect(event.properties).toMatchObject({ source: 'cron', cron: '* * * * *' })
  const list = event.properties.$exception_list
  expect(list.map((e: { type: string }) => e.type)).toEqual(['TypeError', 'RangeError'])
  for (const entry of list) expect(entry.stacktrace.frames.length).toBeGreaterThan(0)
  // Node's posthog-node adds source lines around each frame, which quote this file.
  expect(JSON.stringify(event, (key, value) => (key.includes('context') ? undefined : value))).not.toMatch(/secret|5pm|10:30:00/)
})

it('sends nothing for an expected error, directly or as a cause', async () => {
  const fetched = stubFetch()
  captureServerException(new ExpectedError('quota'), 'server_function')
  captureServerException(new Error('wrapped', { cause: new ExpectedError('quota') }), 'server_function')
  captureServerException('not an error', 'worker')
  expect(await sent(fetched)).toEqual([])
})

it('does not report an error again inside the one that wraps it', async () => {
  const fetched = stubFetch()
  const cause = new Error('D1 is down')
  captureServerException(cause, 'worker')
  captureServerException(new Error('Failed to get session', { cause }), 'server_function')
  expect((await sent(fetched)).map((e) => e.properties.source)).toEqual(['worker'])
})

it('reports one error once, and a stand-in as its original', async () => {
  const fetched = stubFetch()
  const original = new SyntaxError('row text')
  const replacement = standIn(new Error('Could not be recorded.'), original)
  captureServerException(replacement, 'workflow')
  captureServerException(replacement, 'worker')
  captureServerException(original, 'worker')
  captureServerException(standIn(new Error('again'), new ExpectedError('refused')), 'workflow')
  const events = await sent(fetched)
  expect(events.map((e) => [e.properties.source, e.properties.$exception_list[0].type])).toEqual([['workflow', 'SyntaxError']])
})

const replied = { event: 'auto_reply_sent', properties: { platform: 'instagram', status: 'sent' } } as const

it("sends a user's event on their Glendy id and keeps the Worker alive for it", async () => {
  const fetched = stubFetch()
  waitUntil.mockClear()
  captureUserEvent('u1', replied)
  expect(waitUntil).toHaveBeenCalledOnce()
  expect(await sent(fetched)).toEqual([expect.objectContaining({ event: 'auto_reply_sent', distinct_id: 'u1', properties: expect.objectContaining(replied.properties) })])
})

it("never fails a user event's caller: not when PostHog is down, nor when nothing can wait for it", async () => {
  stubFetch().mockRejectedValue(new Error('PostHog is down'))
  waitUntil.mockClear()
  captureUserEvent('u1', replied)
  await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined()
  waitUntil.mockImplementationOnce(() => {
    throw new Error('no request to extend')
  })
  expect(() => captureUserEvent('u1', replied)).not.toThrow()
})
