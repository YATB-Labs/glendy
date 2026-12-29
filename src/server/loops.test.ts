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
