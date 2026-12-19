import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { SYNC_COOLDOWN_MS, listPostSyncs, requestSyncs, syncConnectedAccounts, syncPosts } = await import('./refresh')

type Instance = { id: string; params: { accountId: string } }
const calls: Instance[][] = []
let failFor: (accountId: string) => string | null = () => null
let throwOnCall: (n: number) => boolean = () => false

const now = new Date('2026-12-19T13:00:00Z')
const TT = 'user.info.basic user.info.profile user.info.stats video.list'
const sql = (query: string) => harness.current.sqlite.exec(query)
const sqlIds = () => harness.current.sqlite.prepare(`SELECT id FROM account_sync ORDER BY social_account_id`).all().map((r) => (r as { id: string }).id)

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
  failFor = () => null
  throwOnCall = () => false
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eve', 'eve@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u1', 'Dana two'), ('b3', 'u2', 'Eve');
  `)
  Object.assign(env, {
    ACCOUNT_SYNC: {
      createBatch: async ({ instances }: { instances: Instance[] }) => {
        calls.push(instances)
        if (throwOnCall(calls.length)) throw new Error('workflows is down')
        const errors = instances.flatMap((instance, index) => {
          const message = failFor(instance.params.accountId)
          return message ? [{ index, id: instance.id, code: 1, message }] : []
        })
        return { created: [], errors }
      },
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => vi.useRealTimers())

const ledger = () =>
  harness.current.sqlite
    .prepare(`SELECT social_account_id AS account, trigger, status, error FROM account_sync ORDER BY social_account_id, started_at`)
    .all()
/** A ledger row for an account, `msAgo` before now. */
function row(id: string, accountId: string, status: string, { trigger = 'cron', msAgo = 0, error = 'NULL' } = {}) {
  const at = now.getTime() - msAgo
  sql(`INSERT INTO account_sync (id, social_account_id, trigger, status, error, started_at, finished_at)
    VALUES ('${id}', '${accountId}', '${trigger}', '${status}', ${error}, ${at}, ${status === 'running' ? 'NULL' : at})`)
}

const outcomes = (result: { ok: true; accounts: { accountId: string; outcome: string }[] } | { ok: false }) =>
  result.ok ? Object.fromEntries(result.accounts.map((a) => [a.accountId, a.outcome])) : result

describe('syncPosts', () => {
  const dana = { userId: 'u1' }

  it('starts one instance and one running row per account that is active and may view posts', async () => {
    account('a1')
    account('a2')
    account('revoked', { status: 'revoked' })
    account('reauth', { status: 'needs_reauth' })
    account('noview', { scopes: 'user.info.basic video.publish' })
    const result = await syncPosts(dana, { brandId: 'b1' })
    expect(outcomes(result)).toEqual({ a1: 'started', a2: 'started' })
    expect(calls.flat().map((i) => i.params.accountId)).toEqual(['a1', 'a2'])
    expect(ledger()).toEqual([
      { account: 'a1', trigger: 'refresh', status: 'running', error: null },
      { account: 'a2', trigger: 'refresh', status: 'running', error: null },
    ])
    expect(calls.flat().map((i) => i.id)).toEqual(sqlIds())
  })

  it('joins a running sync, whoever started it, and creates no instance', async () => {
    account('a1')
    account('a2')
    row('s-connect', 'a1', 'running', { trigger: 'connect', msAgo: 60_000 })
    row('s-cron', 'a2', 'running', { trigger: 'cron', msAgo: 30 * 60_000 })
    const result = await syncPosts(dana, {})
    expect(result).toMatchObject({
      ok: true,
      accounts: [
        { accountId: 'a1', outcome: 'started', syncId: 's-connect' },
        { accountId: 'a2', outcome: 'started', syncId: 's-cron' },
      ],
    })
    expect(calls).toHaveLength(0)
    expect(ledger()).toHaveLength(2)
  })

  it('reports a complete sync within the cooldown as recent, a failed one as failed, and starts again after it', async () => {
    account('fresh')
    account('broke')
    account('stale')
    row('s-fresh', 'fresh', 'complete', { msAgo: 60_000 })
    row('s-broke', 'broke', 'failed', { msAgo: 60_000, error: `'auth_invalid'` })
    row('s-stale', 'stale', 'complete', { msAgo: SYNC_COOLDOWN_MS + 60_000 })
    const result = await syncPosts(dana, {})
    expect(outcomes(result)).toEqual({ fresh: 'recent', broke: 'failed', stale: 'started' })
    expect(result).toMatchObject({ accounts: [{ syncId: 's-broke' }, { syncId: 's-fresh' }, {}] })
    expect(calls.flat().map((i) => i.params.accountId)).toEqual(['stale'])
  })

  it('fails a running row older than an hour as stale, then starts a new sync', async () => {
    account('a1')
    row('s-crashed', 'a1', 'running', { msAgo: 61 * 60_000 })
    expect(outcomes(await syncPosts(dana, {}))).toEqual({ a1: 'started' })
    expect(ledger()).toEqual([
      { account: 'a1', trigger: 'cron', status: 'failed', error: 'stale' },
      { account: 'a1', trigger: 'refresh', status: 'running', error: null },
    ])
  })

  it('marks an account whose instance errors as failed and still starts the others', async () => {
    account('a1')
    account('a2')
    failFor = (accountId) => (accountId === 'a1' ? 'internal error' : null)
    expect(outcomes(await syncPosts(dana, {}))).toEqual({ a1: 'failed', a2: 'started' })
    expect(ledger()).toMatchObject([
      { account: 'a1', status: 'failed', error: 'start_failed' },
      { account: 'a2', status: 'running' },
    ])
    // The failed row frees the lock, but the cooldown still holds the account for 5 minutes.
    expect(outcomes(await syncPosts(dana, {}))).toEqual({ a1: 'failed', a2: 'started' })
    expect(calls).toHaveLength(1)
  })

  it('starts one instance when two requests race for the same account', async () => {
    account('a1')
    const [x, y] = await Promise.all([syncPosts(dana, {}), syncPosts(dana, {})])
    expect(outcomes(x)).toEqual({ a1: 'started' })
    expect(outcomes(y)).toEqual({ a1: 'started' })
    expect(calls.flat()).toHaveLength(1)
    expect(ledger()).toHaveLength(1)
    const ids = [x, y].map((r) => (r.ok ? r.accounts[0]!.syncId : null))
    expect(ids[0]).toBe(ids[1])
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

describe('listPostSyncs', () => {
  const dana = { userId: 'u1' }

  it('reads the ledger for the actor\'s own syncs only, in the order asked', async () => {
    account('a1', { syncedAt: '1000' })
    account('other', { brand: 'b3' })
    row('s1', 'a1', 'running', { trigger: 'refresh', msAgo: 1000 })
    row('s0', 'a1', 'failed', { trigger: 'connect', msAgo: 10 * 60_000, error: `'transient'` })
    row('s-other', 'other', 'running')
    const result = await listPostSyncs(dana, { syncIds: ['s1', 's-other', 'nope', 's0', 's1'] })
    expect(result.syncs).toEqual([
      { syncId: 's1', accountId: 'a1', status: 'running', error: null, trigger: 'refresh', startedAt: new Date(now.getTime() - 1000), finishedAt: null, lastSyncedAt: new Date(1000) },
      { syncId: 's0', accountId: 'a1', status: 'failed', error: 'transient', trigger: 'connect', startedAt: new Date(now.getTime() - 10 * 60_000), finishedAt: new Date(now.getTime() - 10 * 60_000), lastSyncedAt: new Date(1000) },
    ])
  })

  it('omits a disconnected account\'s syncs, and takes 100 ids', async () => {
    account('a1', { status: 'disconnected' })
    row('s1', 'a1', 'complete')
    const ids = ['s1', ...Array.from({ length: 99 }, (_, n) => `x${n}`)]
    expect((await listPostSyncs(dana, { syncIds: ids })).syncs).toEqual([])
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
    expect(new Set(ledger().map((r) => (r as { trigger: string }).trigger))).toEqual(new Set(['cron']))
  })

  it('keeps going when one chunk throws, failing only its rows', async () => {
    for (let n = 0; n < 150; n++) account(`a${String(n).padStart(3, '0')}`)
    throwOnCall = (n) => n === 1
    const result = await syncConnectedAccounts(now)
    expect(result.filter((r) => r.outcome === 'failed')).toHaveLength(100)
    expect(result.filter((r) => r.outcome === 'started')).toHaveLength(50)
    expect(ledger().filter((r) => (r as { error: string | null }).error === 'start_failed')).toHaveLength(100)
  })

  it('leaves a recently failed account alone and reports it failed', async () => {
    account('a1')
    row('s1', 'a1', 'failed', { msAgo: 60_000, error: `'auth_invalid'` })
    expect((await syncConnectedAccounts(now)).map((r) => r.outcome)).toEqual(['failed'])
    expect(calls).toHaveLength(0)
  })
})

describe('requestSyncs', () => {
  it('takes any account list and records the trigger it was given', async () => {
    account('a1')
    await requestSyncs([{ id: 'a1', lastSyncedAt: null }], 'cron', now)
    expect(ledger()).toMatchObject([{ trigger: 'cron', status: 'running' }])
  })
})
