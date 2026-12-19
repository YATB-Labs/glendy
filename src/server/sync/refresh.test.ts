import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { SYNC_COOLDOWN_MS, listPostSyncs, syncConnectedAccounts, syncInstanceId, syncPosts } = await import('./refresh')

type Instance = { id: string; params: { accountId: string } }
const calls: Instance[][] = []
/** Instance ids the fake Workflow already has, as the real one refuses a second create. */
const existing = new Set<string>()
/** Workflow status per instance id; `get` throws for ids not in here, as the real binding does. */
const statuses = new Map<string, string>()
let failFor: (id: string) => string | null = () => null
let throwOnCall: (n: number) => boolean = () => false

const now = new Date('2026-12-19T13:00:00Z')
const TT = 'user.info.basic user.info.profile user.info.stats video.list'
const sql = (query: string) => harness.current.sqlite.exec(query)

function account(id: string, { brand = 'b1', status = 'active', scopes = TT, syncedAt = 'NULL' } = {}) {
  sql(`
    INSERT OR IGNORE INTO social_account (id, platform, platform_account_id, handle, last_synced_at) VALUES ('${id}', 'tiktok', 'union-${id}', '${id}', ${syncedAt});
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c-${id}-${brand}', '${brand}', '${id}', 'tiktok', '${status}', '${scopes}', 'u1', 0);
  `)
}

beforeEach(() => {
  // Fixed, so an instance id never straddles a cooldown window mid-test.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  calls.length = 0
  existing.clear()
  statuses.clear()
  failFor = () => null
  throwOnCall = () => false
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eve', 'eve@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u1', 'Dana two'), ('b3', 'u2', 'Eve');
  `)
  Object.assign(env, {
    ACCOUNT_SYNC: {
      get: async (id: string) => {
        const status = statuses.get(id)
        if (!status) throw new Error('instance.not_found')
        return { status: async () => ({ status }) }
      },
      createBatch: async ({ instances }: { instances: Instance[] }) => {
        calls.push(instances)
        if (throwOnCall(calls.length)) throw new Error('workflows is down')
        const errors: { index: number; id: string; code: number; message: string }[] = []
        instances.forEach((instance, index) => {
          const message = existing.has(instance.id) ? 'instance.already_exists' : failFor(instance.id)
          if (message) errors.push({ index, id: instance.id, code: 1, message })
          else existing.add(instance.id)
        })
        return { created: [], errors }
      },
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => vi.useRealTimers())

const outcomes = (result: { ok: true; accounts: { accountId: string; outcome: string }[] } | { ok: false }) =>
  result.ok ? Object.fromEntries(result.accounts.map((a) => [a.accountId, a.outcome])) : result

describe('syncPosts', () => {
  const dana = { userId: 'u1' }

  it('starts one windowed instance per account that is active and may view posts', async () => {
    account('a1')
    account('a2')
    account('revoked', { status: 'revoked' })
    account('reauth', { status: 'needs_reauth' })
    account('noview', { scopes: 'user.info.basic video.publish' })
    const result = await syncPosts(dana, { brandId: 'b1' })
    expect(outcomes(result)).toEqual({ a1: 'started', a2: 'started' })
    expect(calls.flat().map((i) => i.params.accountId)).toEqual(['a1', 'a2'])
    expect(calls.flat().map((i) => i.id)).toEqual([syncInstanceId('a1', now.getTime()), syncInstanceId('a2', now.getTime())])
  })

  it('shares one instance across calls in a window, and starts a new one after it', async () => {
    account('a1')
    const first = await syncPosts(dana, {})
    const again = await syncPosts(dana, {})
    expect(outcomes(first)).toEqual({ a1: 'started' })
    expect(outcomes(again)).toEqual({ a1: 'started' })
    expect(existing.size).toBe(1)
    expect(syncInstanceId('a1', 0)).toBe(syncInstanceId('a1', SYNC_COOLDOWN_MS - 1))
    expect(syncInstanceId('a1', 0)).not.toBe(syncInstanceId('a1', SYNC_COOLDOWN_MS))
  })

  it('reports an account synced within the cooldown as recent and starts nothing', async () => {
    const at = (msAgo: number) => String(now.getTime() - msAgo)
    account('fresh', { syncedAt: at(60_000) })
    account('stale', { syncedAt: at(SYNC_COOLDOWN_MS + 60_000) })
    const result = await syncPosts(dana, {})
    expect(outcomes(result)).toEqual({ fresh: 'recent', stale: 'started' })
    expect(calls.flat().map((i) => i.params.accountId)).toEqual(['stale'])
  })

  it('marks an account whose instance errors as failed and still starts the others', async () => {
    account('a1')
    account('a2')
    failFor = (id) => (id.startsWith('sync-a1-') ? 'internal error' : null)
    expect(outcomes(await syncPosts(dana, {}))).toEqual({ a1: 'failed', a2: 'started' })
  })

  it('narrows to one account, and says not_found for an account the brand cannot sync or someone else owns', async () => {
    account('a1')
    account('a2')
    account('other', { brand: 'b3' })
    account('revoked', { status: 'revoked' })
    expect(outcomes(await syncPosts(dana, { accountId: 'a2' }))).toEqual({ a2: 'started' })
    const notFound = { ok: false, error: 'not_found' }
    expect(await syncPosts(dana, { accountId: 'other' })).toEqual(notFound)
    expect(await syncPosts(dana, { accountId: 'revoked' })).toEqual(notFound)
    expect(await syncPosts(dana, { brandId: 'b3' })).toEqual(notFound)
    expect(calls).toHaveLength(1)
  })

  it('has nothing to do without eligible accounts', async () => {
    expect(await syncPosts(dana, {})).toMatchObject({ ok: true, accounts: [] })
    expect(calls).toHaveLength(0)
  })
})

describe('sync status', () => {
  const dana = { userId: 'u1' }
  const id = (account: string, msAgo = 0) => syncInstanceId(account, now.getTime() - msAgo)

  it('reports an account whose current instance already failed as failed', async () => {
    account('a1')
    existing.add(id('a1'))
    statuses.set(id('a1'), 'errored')
    const result = await syncPosts(dana, {})
    expect(result).toMatchObject({ ok: true, accounts: [{ accountId: 'a1', outcome: 'failed', syncId: id('a1') }] })
  })

  it('joins a previous-window sync that is still running instead of creating another', async () => {
    account('a1')
    account('a2')
    statuses.set(id('a1', SYNC_COOLDOWN_MS), 'running')
    statuses.set(id('a2', SYNC_COOLDOWN_MS), 'complete')
    const result = await syncPosts(dana, {})
    expect(result).toMatchObject({
      ok: true,
      accounts: [
        { accountId: 'a1', outcome: 'started', syncId: id('a1', SYNC_COOLDOWN_MS) },
        { accountId: 'a2', outcome: 'started', syncId: id('a2') },
      ],
    })
    expect(calls.flat().map((i) => i.id)).toEqual([id('a2')])
  })

  it('carries a syncId on every started request, and none on a recent one', async () => {
    account('fresh', { syncedAt: String(now.getTime() - 60_000) })
    account('stale')
    const result = await syncPosts(dana, {})
    expect(result).toMatchObject({ accounts: [{ accountId: 'fresh', outcome: 'recent', syncId: null }, { accountId: 'stale', outcome: 'started', syncId: id('stale') }] })
  })

  it('lists the status and lastSyncedAt of the actor\'s own syncs only', async () => {
    account('a1', { syncedAt: '1000' })
    account('other', { brand: 'b3' })
    for (const a of ['a1', 'other']) statuses.set(id(a), 'running')
    statuses.set(id('a1', SYNC_COOLDOWN_MS), 'complete')
    const syncIds = [id('a1'), id('a1', SYNC_COOLDOWN_MS), id('other'), 'not-a-sync-id', 'sync-a1-x', id('a1', 10 * SYNC_COOLDOWN_MS)]
    const result = await listPostSyncs(dana, { syncIds })
    expect(result.syncs).toEqual([
      { syncId: id('a1'), accountId: 'a1', status: 'running', lastSyncedAt: new Date(1000) },
      { syncId: id('a1', SYNC_COOLDOWN_MS), accountId: 'a1', status: 'complete', lastSyncedAt: new Date(1000) },
    ])
  })

  it('maps terminated and unknown to failed and a paused instance to running', async () => {
    for (const a of ['a1', 'a2', 'a3']) account(a)
    statuses.set(id('a1'), 'terminated')
    statuses.set(id('a2'), 'unknown')
    statuses.set(id('a3'), 'paused')
    const { syncs } = await listPostSyncs(dana, { syncIds: ['a1', 'a2', 'a3'].map((a) => id(a)) })
    expect(syncs.map((s) => s.status)).toEqual(['failed', 'failed', 'running'])
  })
})

describe('syncConnectedAccounts', () => {
  it('sends 100 instances per call and syncs an account connected to two brands once', async () => {
    for (let n = 0; n < 150; n++) account(`a${String(n).padStart(3, '0')}`)
    account('a000', { brand: 'b2' })
    const result = await syncConnectedAccounts(now)
    expect(result).toHaveLength(150)
    expect(calls.map((c) => c.length)).toEqual([100, 50])
    expect(new Set(calls.flat().map((i) => i.id)).size).toBe(150)
  })

  it('keeps going when one chunk throws', async () => {
    for (let n = 0; n < 150; n++) account(`a${String(n).padStart(3, '0')}`)
    throwOnCall = (n) => n === 1
    const result = await syncConnectedAccounts(now)
    expect(result.filter((r) => r.outcome === 'failed')).toHaveLength(100)
    expect(result.filter((r) => r.outcome === 'started')).toHaveLength(50)
  })
})
