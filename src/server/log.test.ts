import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { errorCode, log, redact } from './log'

beforeEach(() => {
  vi.stubEnv('VITE_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test')
  vi.stubEnv('VITE_PUBLIC_POSTHOG_HOST', 'https://ph.test')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('writes one entry to the console and the same one to PostHog Logs', async () => {
  const console_ = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
  log('error', 'It failed', { reply_event_id: 'e1', attempt: 2, nothing: undefined })
  expect(console_).toHaveBeenCalledExactlyOnceWith({ message: 'It failed', reply_event_id: 'e1', attempt: 2 })
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce())
  const [url, init] = fetched.mock.calls[0]
  expect(String(url)).toMatch(/^https:\/\/ph\.test\/i\/v1\/logs/)
  const raw = Buffer.from(await new Response(init!.body).arrayBuffer())
  const { resourceLogs } = JSON.parse((raw[0] === 0x1f ? gunzipSync(raw) : raw).toString())
  expect(resourceLogs[0].scopeLogs[0].logRecords).toMatchObject([
    { severityText: 'ERROR', body: { stringValue: 'It failed' }, attributes: expect.arrayContaining([{ key: 'reply_event_id', value: { stringValue: 'e1' } }]) },
  ])
})

it('returns at once and never throws, whether PostHog is down, hangs or the console itself fails', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('down')).mockReturnValueOnce(new Promise(() => undefined))
  const started = performance.now()
  log('warn', 'down')
  log('warn', 'hangs')
  expect(performance.now() - started).toBeLessThan(200)
  vi.spyOn(console, 'info').mockImplementation(() => {
    throw new Error('console')
  })
  expect(() => log('info', 'broken')).not.toThrow()
  await new Promise((r) => setTimeout(r, 50))
})

it.each([
  ['whole', 'Param text is invalid: Here is your free guide'],
  ['cut short', 'Invalid text "Here is your…"'],
  ['in another case', 'invalid: HERE IS YOUR FREE GUIDE'],
  ['as JSON', 'invalid {"text":"Here is your\\nfree guide"}'],
  ['a short username', 'Cannot message zo'],
  ['an emoji', 'Invalid text \\ud83d\\udd25'],
])('withholds a message that quotes private text, %s', (_, message) => {
  expect(redact(message, { texts: ['Here is your\nfree guide', 'zo', '🔥', null] })).toBe('[withheld: it quotes private text]')
})

it('keeps ids in a platform message and takes out tokens', () => {
  expect(redact("Object with ID '17841400123456789' does not exist")).toContain('17841400123456789')
  expect(redact('Bad EAABsbCS1iHg-x_9 or tok.1', { token: 'tok.1' })).toBe('Bad [token] or [token]')
  expect(redact('proof 0123456789abcdef0123456789abcdef')).toBe('proof [redacted]')
})

it("keeps a database error's codes and drops its message", () => {
  const error = new Error('Failed query: insert params: secret comment', { cause: new Error('D1_ERROR: UNIQUE: SQLITE_CONSTRAINT') })
  expect(errorCode(error)).toEqual({ error_name: 'Error', error_code: 'D1_ERROR SQLITE_CONSTRAINT' })
})
