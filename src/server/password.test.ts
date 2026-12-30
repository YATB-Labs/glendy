import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  // Better Auth keeps the database it starts with, so this always answers with the current one.
  db: new Proxy({}, { get: (_, key) => Reflect.get(harness.current.db, key) as unknown }),
}))
const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ captureServerException: captured, captureUserEvent: vi.fn() }))

const OLD = 'the-old-password'
const NEW = 'a-brand-new-password'
const HOUR = 3_600_000
let mail: { to: string; subject: string; text: string; html: string }[]
let mailWorks: boolean
let limited: (key: string) => boolean
let turnstile: boolean

Object.assign(env, {
  BETTER_AUTH_URL: 'https://glendy.test',
  BETTER_AUTH_SECRET: 'a-secret-for-tests-of-at-least-32-characters',
  TURNSTILE_SECRET_KEY: 'turnstile',
  EMAIL_FROM: 'hi@glendy.test',
  OTP_LIMITER: { limit: async ({ key }: { key: string }) => ({ success: !limited(key) }) },
  EMAIL: {
    send: async (message: (typeof mail)[number]) => {
      if (!mailWorks) throw new Error('mail is down')
      mail.push(message)
    },
  },
})
const { auth } = await import('./auth')
const { authenticateOAuthToken, exchangeOAuthToken, mcpResource, sha256Hex } = await import('./mcp/oauth')
const { changePassword, passwordStatus, requestPasswordReset, requestPasswordResetInput, resetLinkWorks, resetPassword, resetPasswordInput, setPassword } = await import('./password')
const { authenticateApiKey, createApiKey } = await import('./api/keys')

const rows = (query: string) => harness.current.sqlite.prepare(query).all() as Record<string, unknown>[]
const sessionsOf = (userId: string) => rows(`SELECT id FROM session WHERE user_id = '${userId}' ORDER BY id`).map((r) => r.id)
const actor = (userId: string, sessionId: string, signedInAt = new Date()) => ({ userId, sessionId, signedInAt })
const ask = (email: string) => requestPasswordReset({ ip: '203.0.113.7' }, requestPasswordResetInput.parse({ email, turnstileToken: 'token' }))
const signIn = async (email: string, password: string) =>
  (await auth.handler(new Request('https://glendy.test/api/auth/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://glendy.test', 'x-captcha-response': 'token' }, body: JSON.stringify({ email, password }) }))).status

async function askForLink(email = 'dana@x.co') {
  const before = mail.length
  expect(await ask(email)).toEqual({ ok: true })
  await vi.waitFor(() => expect(mail.length).toBe(before + 1))
  return /\/reset-password#([\w-]+)/.exec(mail.at(-1)!.text)![1]
}

/** The one email about a saved password, once it is sent. */
async function changedMail() {
  await vi.waitFor(() => expect(mail.filter((m) => m.subject === 'Your glendy password was changed')).toHaveLength(1))
  return mail.at(-1)!
}

const agentToken = (userId: string) => `glendy_at_${userId.padEnd(16, '0')}`
const VERIFIER = 'v'.repeat(43)
async function addAgent(userId: string) {
  const later = Date.now() + 24 * HOUR
  harness.current.sqlite.exec(`
    INSERT OR IGNORE INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('client', 'Agent', '["http://127.0.0.1/cb"]');
    INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at)
      VALUES ('grant-${userId}', '${userId}', 'client', '127.0.0.1', 'mcp', '${mcpResource()}', '${await sha256Hex(agentToken(userId))}', ${later}, 'refresh-${userId}', ${later});
    INSERT INTO mcp_oauth_code (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource, expires_at)
      VALUES ('${await sha256Hex(`code-${userId}`)}', 'client', '${userId}', 'http://127.0.0.1/cb', '${await challengeOf(VERIFIER)}', 'mcp', '${mcpResource()}', ${later});
  `)
}
const challengeOf = async (verifier: string) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url')
const agentWorks = async (userId: string) => Boolean(await authenticateOAuthToken(agentToken(userId)))
/** Trades an approval the user gave for a token, as an agent does just after the user clicks Allow. */
const tradeCode = async (userId: string) =>
  (await exchangeOAuthToken({ grant_type: 'authorization_code', code: `code-${userId}`, client_id: 'client', redirect_uri: 'http://127.0.0.1/cb', code_verifier: VERIFIER, resource: mcpResource() })).ok

const oldHash = await (await auth.$context).password.hash(OLD)
beforeEach(() => {
  mail = []
  mailWorks = turnstile = true
  limited = () => false
  captured.mockClear()
  vi.restoreAllMocks()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ success: turnstile }))
  harness.current = migratedDrizzle()
  const later = Date.now() + 24 * HOUR
  // Dana has a password, Gus signed up with Google, and Una never verified her email.
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified, created_at) VALUES ('dana', 'Dana', 'dana@x.co', 1, 1), ('gus', 'Gus', 'gus@x.co', 1, 1), ('una', 'Una', 'una@x.co', 0, 1);
    INSERT INTO account (id, account_id, provider_id, user_id, password) VALUES ('a1', 'dana', 'credential', 'dana', '${oldHash}'), ('a2', 'g-123', 'google', 'gus', NULL);
    INSERT INTO session (id, token, user_id, expires_at) VALUES
      ('dana-laptop', 't1', 'dana', ${later}), ('dana-phone', 't2', 'dana', ${later}), ('gus-laptop', 't3', 'gus', ${later}), ('gus-phone', 't4', 'gus', ${later});
  `)
})

describe('asking for a reset link', () => {
  it('answers the same whether or not the address has an account, and emails only the one that does', async () => {
    const known = await ask(' Dana@X.co ')
    await vi.waitFor(() => expect(mail.map((m) => m.to)).toEqual(['dana@x.co']))
    expect(await ask('nobody@x.co')).toEqual(known)
    expect(await ask('una@x.co')).toEqual(known)
    await askForLink('gus@x.co')
    expect(mail.map((m) => m.to)).toEqual(['dana@x.co', 'gus@x.co'])
  })

  it('answers without waiting for the lookup, so the time says nothing', async () => {
    const never = { from: () => never, where: () => never, get: () => new Promise(() => {}) }
    harness.current = { ...harness.current, db: { select: () => never } as never }
    expect(await ask('dana@x.co')).toEqual({ ok: true })
  })

  it('reports an email that could not be sent, and still answers the same', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mailWorks = false
    expect(await ask('dana@x.co')).toEqual({ ok: true })
    await vi.waitFor(() => expect(captured).toHaveBeenCalledOnce())
  })

  it('saves only a hash of the secret, for an hour, and never logs the secret', async () => {
    const said = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
    const token = await askForLink()
    expect(rows('SELECT * FROM verification')).toHaveLength(1)
    expect(JSON.stringify(rows('SELECT * FROM verification'))).not.toContain(token)
    expect(Number(rows('SELECT expires_at FROM verification')[0].expires_at) - Date.now()).toBeGreaterThan(HOUR - 10_000)
    expect(Number(rows('SELECT expires_at FROM verification')[0].expires_at) - Date.now()).toBeLessThanOrEqual(HOUR)
    expect(mail[0].text).toContain('for 60 minutes')
    await resetPassword({ token, newPassword: NEW })
    expect(JSON.stringify(said.flatMap((spy) => spy.mock.calls))).not.toContain(token)
  })

  it('is limited per visitor and per address, and needs Turnstile', async () => {
    limited = (key) => key.includes('203.0.113.7')
    expect(await ask('dana@x.co')).toEqual({ ok: false, error: 'rate_limited' })
    for (const email of ['dana@x.co', 'nobody@x.co']) {
      limited = (key) => key.includes(email)
      expect(await ask(email)).toEqual({ ok: false, error: 'rate_limited' })
    }
    limited = () => false
    turnstile = false
    expect(await ask('dana@x.co')).toEqual({ ok: false, error: 'captcha_failed' })
    expect(rows('SELECT * FROM verification')).toEqual([])
  })
})

describe('resetting', () => {
  it('replaces the password and ends every session of that user only', async () => {
    const token = await askForLink()
    expect(await resetLinkWorks({ token })).toBe(true)
    expect(await resetPassword({ token, newPassword: NEW })).toEqual({ ok: true })
    expect(sessionsOf('dana')).toEqual([])
    expect(sessionsOf('gus')).toEqual(['gus-laptop', 'gus-phone'])
    expect(await signIn('dana@x.co', OLD)).toBe(401)
    expect(await signIn('dana@x.co', NEW)).toBe(200)
  })

  it('revokes that user’s API keys, and no one else’s', async () => {
    harness.current.sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b-dana', 'dana', 'Dana'), ('b-gus', 'gus', 'Gus');`)
    const secretOf = async (userId: string) => {
      const made = await createApiKey({ userId }, { brandId: `b-${userId}`, name: 'Script', scopes: ['read'] })
      return made.ok ? made.secret : ''
    }
    const [dana, gus] = [await secretOf('dana'), await secretOf('gus')]
    expect(await authenticateApiKey(dana)).toBeTruthy()
    await resetPassword({ token: await askForLink(), newPassword: NEW })
    expect(await authenticateApiKey(dana)).toBeFalsy()
    expect(await authenticateApiKey(gus)).toBeTruthy()
  })

  it('disconnects that user’s AI agents, and ends an approval an agent has not used yet', async () => {
    await addAgent('dana')
    await addAgent('gus')
    expect(await agentWorks('dana')).toBe(true)
    await resetPassword({ token: await askForLink(), newPassword: NEW })
    expect([await agentWorks('dana'), await tradeCode('dana')]).toEqual([false, false])
    expect([await agentWorks('gus'), await tradeCode('gus')]).toEqual([true, true])
  })

  it('emails the owner that the password changed, with a way to take the account back', async () => {
    const token = await askForLink()
    await resetPassword({ token, newPassword: NEW })
    const { to, text, html } = await changedMail()
    expect(to).toBe('dana@x.co')
    expect(text).toContain('any connected AI agents were disconnected')
    expect(text).toContain('https://glendy.test/forgot-password')
    for (const secret of [token, NEW]) expect(text + html).not.toContain(secret)
  })

  it('saves the password even when that email can’t be sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const token = await askForLink()
    mailWorks = false
    expect(await resetPassword({ token, newPassword: NEW })).toEqual({ ok: true })
    await vi.waitFor(() => expect(captured).toHaveBeenCalledOnce())
    expect(await signIn('dana@x.co', NEW)).toBe(200)
  })

  it('takes a link once, also when two requests race', async () => {
    const token = await askForLink()
    const results = await Promise.all([resetPassword({ token, newPassword: NEW }), resetPassword({ token, newPassword: 'another-password' })])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(await resetLinkWorks({ token })).toBe(false)
    expect(await resetPassword({ token, newPassword: NEW })).toEqual({ ok: false, error: 'invalid_link' })
  })

  it('refuses a link after an hour', async () => {
    const token = await askForLink()
    vi.useFakeTimers({ now: Date.now() + HOUR + 1, toFake: ['Date'] })
    try {
      expect(await resetLinkWorks({ token })).toBe(false)
      expect(await resetPassword({ token, newPassword: NEW })).toEqual({ ok: false, error: 'invalid_link' })
    } finally {
      vi.useRealTimers()
    }
    expect(sessionsOf('dana')).toEqual(['dana-laptop', 'dana-phone'])
  })

  it('ends an older link when a new one is asked for, and leaves another user’s alone', async () => {
    const gus = await askForLink('gus@x.co')
    const first = await askForLink()
    const second = await askForLink()
    expect(await resetPassword({ token: first, newPassword: NEW })).toEqual({ ok: false, error: 'invalid_link' })
    expect(await resetPassword({ token: second, newPassword: NEW })).toEqual({ ok: true })
    expect(await resetLinkWorks({ token: gus })).toBe(true)
  })

  it('gives an account made with Google a password, and keeps Google', async () => {
    harness.current.sqlite.exec(`UPDATE user SET created_at = ${Date.now()} WHERE id = 'gus'`)
    const token = await askForLink('gus@x.co')
    expect(await resetPassword({ token, newPassword: NEW })).toEqual({ ok: true })
    expect((await changedMail()).to).toBe('gus@x.co')
    expect(await signIn('gus@x.co', NEW)).toBe(200)
    expect(rows(`SELECT provider_id AS p FROM account WHERE user_id = 'gus' ORDER BY p`).map((r) => r.p)).toEqual(['credential', 'google'])
  })

  it('has the rules of sign-up', () => {
    const takes = (length: number) => resetPasswordInput.safeParse({ token: 't', newPassword: 'x'.repeat(length) }).success
    expect([9, 10, 128, 129].map(takes)).toEqual([false, true, true, false])
  })
})

describe('changing a password', () => {
  const change = (currentPassword: string) => changePassword(actor('dana', 'dana-laptop'), { currentPassword, newPassword: NEW })

  it('refuses a wrong current password and changes nothing', async () => {
    expect(await change('not-the-password')).toEqual({ ok: false, error: 'wrong_password' })
    expect(sessionsOf('dana')).toEqual(['dana-laptop', 'dana-phone'])
    expect(await signIn('dana@x.co', OLD)).toBe(200)
  })

  it('keeps this session, ends the others and any reset link', async () => {
    const token = await askForLink()
    expect(await change(OLD)).toEqual({ ok: true })
    expect(sessionsOf('dana')).toEqual(['dana-laptop'])
    expect(sessionsOf('gus')).toEqual(['gus-laptop', 'gus-phone'])
    expect(await resetLinkWorks({ token })).toBe(false)
    expect(await signIn('dana@x.co', OLD)).toBe(401)
    expect(await signIn('dana@x.co', NEW)).toBe(200)
  })

  it('keeps AI agents connected, and emails the owner', async () => {
    await addAgent('dana')
    expect(await change('not-the-password')).toEqual({ ok: false, error: 'wrong_password' })
    expect(await change(OLD)).toEqual({ ok: true })
    expect(await agentWorks('dana')).toBe(true)
    const { to, text } = await changedMail()
    expect(to).toBe('dana@x.co')
    expect(text).toContain('Your other devices were logged out.')
    expect(text).not.toContain('disconnected')
  })

  it('is limited per user, even with the right password', async () => {
    limited = (key) => key.startsWith('dana:')
    expect(await change(OLD)).toEqual({ ok: false, error: 'rate_limited' })
    expect(await signIn('dana@x.co', OLD)).toBe(200)
  })

  it('can’t be done around these rules through Better Auth’s own endpoints', async () => {
    // unlink-account would delete the password, which makes room for a "first" one, and verify-password would say whether a guess is right.
    for (const path of ['change-password', 'reset-password', 'request-password-reset', 'set-password', 'unlink-account', 'verify-password']) {
      const response = await auth.handler(new Request(`https://glendy.test/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://glendy.test' }, body: '{}' }))
      expect([path, response.status]).toEqual([path, 404])
    }
  })
})

describe('setting a first password', () => {
  it('takes a recent sign-in', async () => {
    const stale = actor('gus', 'gus-laptop', new Date(Date.now() - 16 * 60_000))
    expect(await passwordStatus(stale)).toEqual({ hasPassword: false, mustSignInAgain: true })
    expect(await setPassword(stale, { newPassword: NEW })).toEqual({ ok: false, error: 'sign_in_again' })
    expect(await signIn('gus@x.co', NEW)).toBe(401)
    expect(await setPassword(actor('gus', 'gus-laptop'), { newPassword: NEW })).toEqual({ ok: true })
    expect(await passwordStatus(stale)).toEqual({ hasPassword: true, mustSignInAgain: false })
    expect(sessionsOf('gus')).toEqual(['gus-laptop'])
    expect(await signIn('gus@x.co', NEW)).toBe(200)
  })

  it('emails the owner of an existing account, but not someone signing up', async () => {
    harness.current.sqlite.exec(`UPDATE user SET created_at = ${Date.now()} WHERE id = 'gus'; DELETE FROM account WHERE user_id = 'dana'`)
    expect(await setPassword(actor('gus', 'gus-laptop'), { newPassword: NEW })).toEqual({ ok: true })
    expect(await setPassword(actor('dana', 'dana-laptop'), { newPassword: NEW })).toEqual({ ok: true })
    expect((await changedMail()).to).toBe('dana@x.co')
  })

  it('never replaces a password, and changing one needs one', async () => {
    expect(await setPassword(actor('dana', 'dana-laptop'), { newPassword: NEW })).toEqual({ ok: false, error: 'has_password' })
    expect(await signIn('dana@x.co', OLD)).toBe(200)
    expect(await changePassword(actor('gus', 'gus-laptop'), { currentPassword: OLD, newPassword: NEW })).toEqual({ ok: false, error: 'no_password' })
  })
})
