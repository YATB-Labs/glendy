// Refreshing an account's posts on demand: the one trigger the 3x/day cron, the /posts button and the MCP tool share.
// The account_sync table is the ledger: its partial unique index (one running row per account) is the dedupe lock, and
// its rows give the cooldown and the status. A connect or reconnect starts its own sync (startSync in social/connect.ts).
import { env } from 'cloudflare:workers'
import { and, desc, eq, gte, inArray, lt, ne, or, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand, memberOf, type BrandActor } from '#/server/brands'
import type { ActorVia } from '#/server/carousel/carousels'
import { db } from '#/server/db/client'
import { accountSync, brand, socialAccount, socialConnection, type SyncStatus, type SyncTrigger } from '#/server/db/schema'
import { captureServerException } from '#/server/posthog'
import { viewGranted } from '#/server/social/features'
import type { SocialAccountId } from '#/server/social/types'
import { openToClient } from '#/server/social/youtube-data'

export const SYNC_COOLDOWN_MS = 5 * 60_000
/** A running row this old belongs to a Workflow that crashed; it is failed so it can't hold the lock forever. */
const STALE_MS = 60 * 60_000
/** The most instances one `createBatch` call takes. */
const BATCH_LIMIT = 100
/** Ids per query or batch statement: D1 caps a query at 100 bound values. */
const ID_CHUNK = 50

const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, n) => items.slice(n * size, (n + 1) * size))

/** `started`: a sync runs for the account (this call's, or one already running). `recent`: it synced within the cooldown,
 *  so nothing started. `failed`: the last sync within the cooldown failed, or this one could not be started. */
export type SyncOutcome = 'started' | 'recent' | 'failed'
/** `syncId` is the account_sync row to read with `listPostSyncs`: the one running, or the recent or failed one. */
export type SyncRequest = { accountId: string; outcome: SyncOutcome; syncId: string; lastSyncedAt: Date | null }
type Target = { id: string; lastSyncedAt: Date | null }
type Row = { id: string; accountId: string; status: SyncStatus; startedAt: Date }

/** The running row of each account, and any row started within the cooldown. */
async function recentRows(accountIds: string[], now: number): Promise<Row[]> {
  const found = await Promise.all(
    chunks(accountIds, ID_CHUNK).map((ids) =>
      db
        .select({ id: accountSync.id, accountId: accountSync.socialAccountId, status: accountSync.status, startedAt: accountSync.startedAt })
        .from(accountSync)
        .where(
          and(
            inArray(accountSync.socialAccountId, ids),
            or(eq(accountSync.status, 'running'), gte(accountSync.startedAt, new Date(now - SYNC_COOLDOWN_MS))),
          ),
        )
        .orderBy(desc(accountSync.startedAt)),
    ),
  )
  return found.flat()
}

/** Starts a sync for each account that has none running and none within the cooldown. A failure for one account or chunk
 *  is logged and returned as `failed`, never thrown, so it can't stop the rest. */
export async function requestSyncs(accounts: Target[], trigger: Exclude<SyncTrigger, 'connect'>, now = new Date()): Promise<SyncRequest[]> {
  const t = now.getTime()
  await db
    .update(accountSync)
    .set({ status: 'failed', error: 'stale', finishedAt: now })
    .where(and(eq(accountSync.status, 'running'), lt(accountSync.startedAt, new Date(t - STALE_MS))))

  const results = new Map<string, { outcome: SyncOutcome; syncId: string }>()
  const latest = new Map<string, Row>()
  for (const row of await recentRows(accounts.map((a) => a.id), t)) {
    const seen = latest.get(row.accountId)
    if (!seen || (row.status === 'running' && seen.status !== 'running')) latest.set(row.accountId, row)
  }
  const due: Target[] = []
  for (const account of accounts) {
    const row = latest.get(account.id)
    if (!row) due.push(account)
    // A running sync is this request's sync too, whatever started it.
    else if (row.status === 'running') results.set(account.id, { outcome: 'started', syncId: row.id })
    else results.set(account.id, { outcome: row.status === 'failed' ? 'failed' : 'recent', syncId: row.id })
  }

  const mine = new Map(due.map((a) => [a.id, `sync-${crypto.randomUUID()}`]))
  for (const chunk of chunks(due, ID_CHUNK)) {
    // The partial unique index turns a concurrent request's insert into a no-op; the re-read below tells who won.
    const [first, ...rest] = chunk.map((a) =>
      db
        .insert(accountSync)
        .values({ id: mine.get(a.id)!, socialAccountId: a.id, trigger, status: 'running', startedAt: now })
        .onConflictDoNothing(),
    )
    await db.batch([first!, ...rest])
  }
  const started: Target[] = []
  const running = new Map((await recentRows(due.map((a) => a.id), t)).filter((r) => r.status === 'running').map((r) => [r.accountId, r.id]))
  for (const a of due) {
    const id = running.get(a.id)
    if (id === mine.get(a.id)) started.push(a)
    else if (id) results.set(a.id, { outcome: 'started', syncId: id })
    else results.set(a.id, { outcome: 'failed', syncId: mine.get(a.id)! })
  }

  // shortcut: one createBatch per 100 accounts, awaited in turn; past a few thousand accounts the cron should fan out through a Workflow or Queue.
  for (const chunk of chunks(started, BATCH_LIMIT)) {
    const failed = new Set<Target>()
    try {
      const { errors } = await env.ACCOUNT_SYNC.createBatch({
        instances: chunk.map((a) => ({ id: mine.get(a.id)!, params: { accountId: a.id as SocialAccountId } })),
      })
      for (const error of errors) {
        failed.add(chunk[error.index]!)
        console.error('Could not start an account sync', { accountId: chunk[error.index]!.id, code: error.code, message: error.message })
      }
    } catch (error) {
      for (const a of chunk) failed.add(a)
      // 'worker', not 'cron': users start syncs too.
      captureServerException(error, 'worker')
      console.error('Could not start a batch of account syncs', { accounts: chunk.length, error: String(error) })
    }
    for (const a of chunk) results.set(a.id, { outcome: failed.has(a) ? 'failed' : 'started', syncId: mine.get(a.id)! })
    for (const ids of chunks([...failed].map((a) => mine.get(a.id)!), ID_CHUNK)) {
      await db.update(accountSync).set({ status: 'failed', error: 'start_failed', finishedAt: now }).where(inArray(accountSync.id, ids))
    }
  }
  return accounts.map((a) => ({ accountId: a.id, ...results.get(a.id)!, lastSyncedAt: a.lastSyncedAt }))
}

/** Accounts a sync can read posts for: a connection that is active and was granted View posts. */
const eligible = (brandId?: string, client?: SQL) =>
  db
    .selectDistinct({ id: socialAccount.id, lastSyncedAt: socialAccount.lastSyncedAt })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.status, 'active'), viewGranted(), brandId ? eq(socialConnection.brandId, brandId) : undefined, client))
    .orderBy(socialAccount.id)

export const syncPostsInput = z.object({
  /** Defaults to the actor's active brand. */
  brandId: z.string().min(1).optional(),
  /** One account. Omit for every account of the brand that can sync. */
  accountId: z.string().min(1).optional(),
})

/** Refreshes the brand's posts and metrics. The client compares each account's `lastSyncedAt` with `requestedAt` to know a sync finished. */
export async function syncPosts(
  actor: BrandActor & { via?: ActorVia },
  input: z.input<typeof syncPostsInput>,
): Promise<{ ok: true; requestedAt: Date; accounts: SyncRequest[] } | { ok: false; error: 'not_found' }> {
  const { brandId, accountId } = syncPostsInput.parse(input)
  const owned = await ownedBrand(actor, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const all = await eligible(owned.id, openToClient(actor))
  const targets = accountId ? all.filter((a) => a.id === accountId) : all
  if (accountId && targets.length === 0) return { ok: false, error: 'not_found' }
  const requestedAt = new Date()
  return { ok: true, requestedAt, accounts: await requestSyncs(targets, 'refresh', requestedAt) }
}

/** The cron job: every eligible account across brands, once each. */
export async function syncConnectedAccounts(now = new Date()) {
  const requests = await requestSyncs(await eligible(), 'cron', now)
  const counts = { started: 0, recent: 0, failed: 0 }
  for (const r of requests) counts[r.outcome]++
  console.log('Account sync sweep', counts)
  return requests
}

export const listPostSyncsInput = z.object({ syncIds: z.array(z.string().min(1)).min(1).max(100) })

export type PostSync = {
  syncId: string
  accountId: string
  status: SyncStatus
  error: string | null
  trigger: SyncTrigger
  startedAt: Date
  finishedAt: Date | null
  lastSyncedAt: Date | null
}

/** Where each sync stands, read from the ledger. An id for an account the actor can't see, or that doesn't exist, is left out. */
export async function listPostSyncs(
  actor: BrandActor & { via?: ActorVia },
  input: z.input<typeof listPostSyncsInput>,
): Promise<{ ok: true; syncs: PostSync[] }> {
  const { syncIds } = listPostSyncsInput.parse(input)
  const ids = [...new Set(syncIds)]
  const owned = db
    .select({ id: socialConnection.socialAccountId })
    .from(socialConnection)
    .innerJoin(brand, eq(brand.id, socialConnection.brandId))
    .where(and(memberOf(actor), ne(socialConnection.status, 'disconnected')))
  const found = await Promise.all(
    chunks(ids, ID_CHUNK).map((chunk) =>
      db
        .select({
          syncId: accountSync.id,
          accountId: accountSync.socialAccountId,
          status: accountSync.status,
          error: accountSync.error,
          trigger: accountSync.trigger,
          startedAt: accountSync.startedAt,
          finishedAt: accountSync.finishedAt,
          lastSyncedAt: socialAccount.lastSyncedAt,
        })
        .from(accountSync)
        .innerJoin(socialAccount, eq(socialAccount.id, accountSync.socialAccountId))
        .where(and(inArray(accountSync.id, chunk), inArray(accountSync.socialAccountId, owned), openToClient(actor))),
    ),
  )
  const byId = new Map(found.flat().map((s) => [s.syncId, s]))
  return { ok: true, syncs: ids.flatMap((id) => byId.get(id) ?? []) }
}
