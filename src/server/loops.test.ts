import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))

const background = vi.hoisted((): Promise<unknown>[] => [])
vi.mock('cloudflare:workers', async (original) => ({ ...(await original<object>()), waitUntil: (work: Promise<unknown>) => background.push(work) }))
const reported = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: vi.fn(), captureServerException: reported }))

const { saveProfile, saveProfileInput } = await import('./profile')
const { reportUnconnected } = await import('./loops')

const testEnv = env as unknown as Record<string, unknown>
const KEY = 'loops-secret-key'
const answers = { displayName: 'Ada King Lovelace', useCase: 'creator', referralSource: 'friend', referralDetail: '' }

/** Loops, answering `inAudience` to a lookup. Records each call as [method, path, body]. */
function stubLoops({ inAudience = false, status = 200 } = {}) {
  const calls: [string, string, unknown][] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    expect((init!.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
    calls.push([init!.method!, String(url).replace('https://app.loops.so/api/v1', ''), init!.body ? JSON.parse(init!.body as string) : null])
    return Response.json(init!.method === 'GET' ? (inAudience ? [{ id: 'c1' }] : []) : { success: true }, { status })
  })
  return calls
}

async function save(input: object) {
  const result = await saveProfile({ userId: 'u1' }, saveProfileInput.parse({ ...answers, ...input }))
  await Promise.all(background.splice(0))
  return result
}
const saved = () => sqlite.prepare('SELECT product_updates FROM profile').get()

beforeEach(() => {
  reported.mockClear()
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  sqlite.exec(`INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Ada', 'ada@example.com', 1)`)
  testEnv.LOOPS_API_KEY = KEY
  testEnv.LOOPS_API_BASE_URL = ''
})
afterEach(() => {
  delete testEnv.LOOPS_API_KEY
  vi.restoreAllMocks()
})

describe('the product updates choice on About you', () => {
  it('adds someone who keeps the box checked, with only what the privacy policy names', async () => {
    const calls = stubLoops()
    expect(await save({ productUpdates: true })).toEqual({ ok: true })
    expect(calls).toEqual([['PUT', '/contacts/update', { userId: 'u1', email: 'ada@example.com', firstName: 'Ada', lastName: 'King Lovelace', source: 'Glendy sign-up' }]])
    expect(saved()).toEqual({ product_updates: 1 })
  })

  it('never adds someone who unchecks it', async () => {
    const calls = stubLoops()
    await save({ productUpdates: false })
    expect(calls).toEqual([['GET', '/contacts/find?userId=u1', null]])
    expect(saved()).toEqual({ product_updates: 0 })
  })

  it('unsubscribes someone Loops already has', async () => {
    const calls = stubLoops({ inAudience: true })
    await save({ productUpdates: false })
    expect(calls.at(-1)).toEqual(['PUT', '/contacts/update', { userId: 'u1', subscribed: false }])
  })

  it('resubscribes only someone who said no here before, so a second save keeps an unsubscribe made from an email', async () => {
    const calls = stubLoops()
    await save({ productUpdates: true })
    await save({ productUpdates: true })
    expect(calls.at(-1)![2]).not.toHaveProperty('subscribed')
    await save({ productUpdates: false })
    await save({ productUpdates: true })
    expect(calls.at(-1)![2]).toMatchObject({ subscribed: true })
  })

  it('saves the answers and reports the failure when Loops fails, without the key or the email', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubLoops({ status: 500 })
    expect(await save({ productUpdates: true })).toEqual({ ok: true })
    expect(saved()).toEqual({ product_updates: 1 })
    expect(reported).toHaveBeenCalledOnce()
    expect(String(reported.mock.calls[0][0])).toBe('Error: Loops PUT /contacts/update failed: HTTP 500')
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/loops-secret-key|ada@example/)
  })

  it('sends nothing without an API key, and a form that does not ask saves yes', async () => {
    delete testEnv.LOOPS_API_KEY
    const calls = stubLoops()
    await save({})
    expect(calls).toEqual([])
    expect(saved()).toEqual({ product_updates: 1 })
  })
})

describe('the follow-up to people without an agent', () => {
  const now = new Date('2026-12-20T00:00:00Z')
  const DAY = 86_400_000
  /** Adds someone who signed up `days` ago. `updates` null means they never answered About you. */
  function person(id: string, days: number, { updates = 1 as number | null, agent = false } = {}) {
    sqlite.prepare(`INSERT INTO user (id, name, email, email_verified, created_at) VALUES (?, 'P', ?, 1, ?)`).run(id, `${id}@example.com`, now.getTime() - days * DAY)
    if (updates !== null) sqlite.prepare(`INSERT INTO profile (user_id, display_name, use_case, product_updates) VALUES (?, 'P', 'creator', ?)`).run(id, updates)
    if (!agent) return
    sqlite.exec(`INSERT OR IGNORE INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('c', 'Claude', '[]')`)
    sqlite
      .prepare(
        `INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, revoked_at)
         VALUES (?1, ?1, 'c', 'claude.ai', 's', 'r', 'a' || ?1, 0, 'r' || ?1, 0, 1)`,
      )
      .run(id)
  }

  it('reports only people 2 to 7 days in who want updates and never connected one, by user ID alone', async () => {
    person('two-days', 2)
    person('six-days', 6)
    person('too-new', 1.9)
    person('too-old', 7)
    person('said-no', 3, { updates: 0 })
    person('not-asked', 3, { updates: null })
    person('disconnected-since', 3, { agent: true })
    const calls = stubLoops()
    await reportUnconnected(now)
    expect(calls.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      ['POST', '/events/send', { userId: 'six-days', eventName: 'agent_not_connected' }],
      ['POST', '/events/send', { userId: 'two-days', eventName: 'agent_not_connected' }],
    ])
  })

  it('tries everyone when Loops fails, then fails the run without naming anyone', async () => {
    person('a', 3)
    person('b', 3)
    const calls = stubLoops({ status: 400 })
    await expect(reportUnconnected(now)).rejects.toThrow('Loops event agent_not_connected failed for 2 of 2')
    expect(calls).toHaveLength(2)
  })

  it('does nothing without an API key', async () => {
    delete testEnv.LOOPS_API_KEY
    person('a', 3)
    const calls = stubLoops()
    await reportUnconnected(now)
    expect(calls).toEqual([])
  })
})
