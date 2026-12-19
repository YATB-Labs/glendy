// Refreshing an account's posts on demand: the one trigger the 3x/day cron, the /posts button and the MCP tool share.
// A connect or reconnect starts a sync itself (startSync in social/connect.ts) and ignores the cooldown here.
import { env } from 'cloudflare:workers'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, socialAccount, socialConnection } from '#/server/db/schema'
import { viewGranted } from '#/server/social/features'
import type { SocialAccountId } from '#/server/social/types'

export const SYNC_COOLDOWN_MS = 5 * 60_000
/** The most instances one `createBatch` call takes. */
const BATCH_LIMIT = 100

/** Every caller in one cooldown window shares one Workflow instance: a double click, a click after the cron, a retried cron. */
export const syncInstanceId = (accountId: string, now: number) => `sync-${accountId}-${Math.floor(now / SYNC_COOLDOWN_MS)}`

/** `started`: a sync runs (or already ran) for this window. `recent`: synced within the cooldown, so nothing started. */
export type SyncOutcome = 'started' | 'recent' | 'failed'
/** `syncId` names the Workflow instance to read with `listPostSyncs`; null when nothing was started (`recent`). */
export type SyncRequest = { accountId: string; outcome: SyncOutcome; syncId: string | null; lastSyncedAt: Date | null }
type Target = { id: string; lastSyncedAt: Date | null }

export type SyncStatus = 'running' | 'complete' | 'failed'
const STATUS: Record<InstanceStatus['status'], SyncStatus> = {
  complete: 'complete',
  errored: 'failed',
  terminated: 'failed',
  unknown: 'failed',
  queued: 'running',
  running: 'running',
  paused: 'running',
  waiting: 'running',
  waitingForPause: 'running',
  rollingBack: 'running',
}

/** The state of one sync instance, or null when no such instance exists. */
export async function syncStatus(id: string): Promise<SyncStatus | null> {
  try {
    return STATUS[(await (await env.ACCOUNT_SYNC.get(id)).status()).status]
  } catch {
    return null
  }
}

/** Starts a sync for each account not synced within the cooldown. A failure for one account or chunk is logged and
 *  returned as `failed`, never thrown, so it can't stop the rest. */
export async function requestSyncs(accounts: Target[], now = new Date()): Promise<SyncRequest[]> {
  const results = new Map<string, { outcome: SyncOutcome; syncId: string | null }>()
  const due: Target[] = []
  for (const account of accounts) {
    if (account.lastSyncedAt && now.getTime() - account.lastSyncedAt.getTime() < SYNC_COOLDOWN_MS) results.set(account.id, { outcome: 'recent', syncId: null })
    else due.push(account)
  }
  const idOf = (a: Target) => syncInstanceId(a.id, now.getTime())
  for (let from = 0; from < due.length; from += BATCH_LIMIT) {
    const chunk = due.slice(from, from + BATCH_LIMIT)
    // shortcut: one previous-window status read per due account; past a few thousand accounts the cron should fan out through a Workflow or Queue.
    const previous = await Promise.all(
      chunk.map(async (a) => {
        const id = syncInstanceId(a.id, now.getTime() - SYNC_COOLDOWN_MS)
        return { a, id, status: await syncStatus(id) }
      }),
    )
    const toCreate: Target[] = []
    for (const { a, id, status } of previous) {
      // A sync from the last window that is still running is this window's sync too.
      if (status === 'running') results.set(a.id, { outcome: 'started', syncId: id })
      else toCreate.push(a)
    }
    if (toCreate.length === 0) continue
    try {
      const { errors } = await env.ACCOUNT_SYNC.createBatch({
        instances: toCreate.map((a) => ({ id: idOf(a), params: { accountId: a.id as SocialAccountId } })),
      })
      for (const a of toCreate) results.set(a.id, { outcome: 'started', syncId: idOf(a) })
      await Promise.all(
        errors.map(async (error) => {
          const account = toCreate[error.index]!
          // The window's sync already exists: that is the dedupe working, unless that instance already failed.
          if (/already.exists/i.test(error.message)) {
            if ((await syncStatus(idOf(account))) === 'failed') results.set(account.id, { outcome: 'failed', syncId: idOf(account) })
            return
          }
          results.set(account.id, { outcome: 'failed', syncId: idOf(account) })
          console.error('Could not start an account sync', { accountId: account.id, code: error.code, message: error.message })
        }),
      )
    } catch (error) {
      for (const a of toCreate) results.set(a.id, { outcome: 'failed', syncId: idOf(a) })
      console.error('Could not start a batch of account syncs', { accounts: toCreate.length, error: String(error) })
    }
  }
  return accounts.map((a) => ({ accountId: a.id, ...results.get(a.id)!, lastSyncedAt: a.lastSyncedAt }))
}

/** Accounts a sync can read posts for: a connection that is active and was granted View posts. */
const eligible = (brandId?: string) =>
  db
    .selectDistinct({ id: socialAccount.id, lastSyncedAt: socialAccount.lastSyncedAt })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .where(and(eq(socialConnection.status, 'active'), viewGranted(), brandId ? eq(socialConnection.brandId, brandId) : undefined))
    .orderBy(socialAccount.id)

export const syncPostsInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  /** One account. Omit for every account of the brand that can sync. */
  accountId: z.string().min(1).optional(),
})

/** Refreshes the brand's posts and metrics. The client compares each account's `lastSyncedAt` with `requestedAt` to know a sync finished. */
export async function syncPosts(
  actor: { userId: string },
  input: z.input<typeof syncPostsInput>,
): Promise<{ ok: true; requestedAt: Date; accounts: SyncRequest[] } | { ok: false; error: 'not_found' }> {
  const { brandId, accountId } = syncPostsInput.parse(input)
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const all = await eligible(owned.id)
  const targets = accountId ? all.filter((a) => a.id === accountId) : all
  if (accountId && targets.length === 0) return { ok: false, error: 'not_found' }
  const requestedAt = new Date()
  return { ok: true, requestedAt, accounts: await requestSyncs(targets, requestedAt) }
}

/** The cron job: every eligible account across brands, once each. */
export async function syncConnectedAccounts(now = new Date()) {
  const requests = await requestSyncs(await eligible(), now)
  const counts = { started: 0, recent: 0, failed: 0 }
  for (const r of requests) counts[r.outcome]++
  console.log('Account sync sweep', counts)
  return requests
}

export const listPostSyncsInput = z.object({ syncIds: z.array(z.string().min(1)).min(1).max(100) })

/** `sync-<accountId>-<window>` (see `syncInstanceId`) back to its account id. */
const SYNC_ID = /^sync-(.+)-\d+$/

/** Where each sync that `syncPosts` returned stands. An id for an account the actor can't see, or with no instance, is left out. */
export async function listPostSyncs(
  actor: { userId: string },
  input: z.input<typeof listPostSyncsInput>,
): Promise<{ ok: true; syncs: { syncId: string; accountId: string; status: SyncStatus; lastSyncedAt: Date | null }[] }> {
  const { syncIds } = listPostSyncsInput.parse(input)
  const byAccount = new Map<string, string[]>()
  for (const syncId of new Set(syncIds)) {
    const accountId = SYNC_ID.exec(syncId)?.[1]
    if (accountId) byAccount.set(accountId, [...(byAccount.get(accountId) ?? []), syncId])
  }
  if (byAccount.size === 0) return { ok: true, syncs: [] }
  // Not narrowed with inArray: D1 caps a query at 100 bound values, and one user owns few accounts.
  const owned = await db
    .selectDistinct({ id: socialAccount.id, lastSyncedAt: socialAccount.lastSyncedAt })
    .from(socialConnection)
    .innerJoin(socialAccount, eq(socialAccount.id, socialConnection.socialAccountId))
    .innerJoin(brand, eq(brand.id, socialConnection.brandId))
    .where(and(eq(brand.ownerUserId, actor.userId), ne(socialConnection.status, 'disconnected')))
  const syncs = await Promise.all(
    owned.flatMap((a) =>
      (byAccount.get(a.id) ?? []).map(async (syncId) => {
        const status = await syncStatus(syncId)
        return status && { syncId, accountId: a.id, status, lastSyncedAt: a.lastSyncedAt }
      }),
    ),
  )
  return { ok: true, syncs: syncs.filter((s) => s !== null) }
}
