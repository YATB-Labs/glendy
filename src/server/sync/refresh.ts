// Refreshing an account's posts on demand: the one trigger the 3x/day cron, the /posts button and the MCP tool share.
// A connect or reconnect starts a sync itself (startSync in social/connect.ts) and ignores the cooldown here.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { ownedBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { socialAccount, socialConnection } from '#/server/db/schema'
import { viewGranted } from '#/server/social/features'
import type { SocialAccountId } from '#/server/social/types'

export const SYNC_COOLDOWN_MS = 5 * 60_000
/** The most instances one `createBatch` call takes. */
const BATCH_LIMIT = 100

/** Every caller in one cooldown window shares one Workflow instance: a double click, a click after the cron, a retried cron. */
export const syncInstanceId = (accountId: string, now: number) => `sync-${accountId}-${Math.floor(now / SYNC_COOLDOWN_MS)}`

/** `started`: a sync runs (or already ran) for this window. `recent`: synced within the cooldown, so nothing started. */
export type SyncOutcome = 'started' | 'recent' | 'failed'
export type SyncRequest = { accountId: string; outcome: SyncOutcome; lastSyncedAt: Date | null }
type Target = { id: string; lastSyncedAt: Date | null }

/** Starts a sync for each account not synced within the cooldown. A failure for one account or chunk is logged and
 *  returned as `failed`, never thrown, so it can't stop the rest. */
export async function requestSyncs(accounts: Target[], now = new Date()): Promise<SyncRequest[]> {
  const results = new Map<string, SyncOutcome>()
  const due: Target[] = []
  for (const account of accounts) {
    if (account.lastSyncedAt && now.getTime() - account.lastSyncedAt.getTime() < SYNC_COOLDOWN_MS) results.set(account.id, 'recent')
    else due.push(account)
  }
  for (let from = 0; from < due.length; from += BATCH_LIMIT) {
    const chunk = due.slice(from, from + BATCH_LIMIT)
    try {
      const { errors } = await env.ACCOUNT_SYNC.createBatch({
        instances: chunk.map((a) => ({ id: syncInstanceId(a.id, now.getTime()), params: { accountId: a.id as SocialAccountId } })),
      })
      for (const a of chunk) results.set(a.id, 'started')
      for (const error of errors) {
        // The window's sync already started: that is the dedupe working.
        if (/already.exists/i.test(error.message)) continue
        const accountId = chunk[error.index]!.id
        results.set(accountId, 'failed')
        console.error('Could not start an account sync', { accountId, code: error.code, message: error.message })
      }
    } catch (error) {
      for (const a of chunk) results.set(a.id, 'failed')
      console.error('Could not start a batch of account syncs', { accounts: chunk.length, error: String(error) })
    }
  }
  return accounts.map((a) => ({ accountId: a.id, outcome: results.get(a.id)!, lastSyncedAt: a.lastSyncedAt }))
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
