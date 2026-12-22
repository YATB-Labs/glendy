import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const { db, sqlite } = migratedDrizzle()
vi.mock('#/server/db/client', () => ({ get db() { return db } }))
const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ captureServerException: captured, captureFunnelEvent: vi.fn() }))

const send = vi.fn(async () => {})
Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  BETTER_AUTH_SECRET: 'a-secret-for-tests-of-at-least-32-characters',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  TURNSTILE_SECRET_KEY: 'turnstile',
  EMAIL_FROM: 'no-reply@glendy.test',
  EMAIL: { send },
})
const { auth } = await import('./auth')

const post = (path: string, body: object) =>
  auth.handler(new Request(`https://glendy.test/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://glendy.test', 'x-captcha-response': 'token', 'cf-connecting-ip': '203.0.113.7' }, body: JSON.stringify(body) }))
const reports = () => captured.mock.calls.map(([error, source, properties]) => [(error as Error | undefined)?.message, source, properties])
const sendCode = () => post('/email-otp/send-verification-otp', { email: 'dana@example.com', type: 'sign-in' })

beforeEach(() => {
  captured.mockClear()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ success: true }))
})

it('reports a code email that could not be sent', async () => {
  send.mockRejectedValueOnce(new Error('email is down'))
  await sendCode()
  await vi.waitFor(() => expect(reports()).toEqual([['email is down', 'worker', { route: 'auth' }]]))
})

it('reports a Turnstile outage, whose error Better Auth nests', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('siteverify is down'))
  expect((await sendCode()).status).toBe(500)
  expect(reports()).toEqual([[expect.any(String), 'worker', { route: 'auth' }]])
})

it('reports a database failure once', async () => {
  sqlite.exec('ALTER TABLE user RENAME TO user_gone')
  expect((await post('/sign-in/email', { email: 'dana@example.com', password: 'a-wrong-password' })).status).toBe(500)
  sqlite.exec('ALTER TABLE user_gone RENAME TO user')
  expect(reports()).toEqual([[expect.any(String), 'worker', { route: 'auth' }]])
})

it('does not report a wrong password, a wrong code or a stale Google callback', async () => {
  expect((await post('/sign-in/email', { email: 'dana@example.com', password: 'a-wrong-password' })).status).toBe(401)
  expect((await post('/sign-in/email-otp', { email: 'dana@example.com', otp: '000000' })).status).toBe(400)
  expect((await auth.handler(new Request('https://glendy.test/api/auth/callback/google?state=stale&code=stale'))).status).toBe(302)
  expect(reports().filter(([message]) => message !== undefined)).toEqual([])
})
