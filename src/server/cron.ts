// What each cron trigger in wrangler.jsonc runs. cron.test.ts keeps this table and triggers.crons equal.
import { pruneMediaUploads } from '#/server/library/media-upload'
import { pruneExpiredOAuthRows } from '#/server/mcp/oauth'
import { pruneOldFreeCallUsage } from '#/server/billing/agent-calls'
import { pruneOldMcpUsage } from '#/server/mcp/quota'
import { pruneVideoUploads } from '#/server/publish/agent-upload'
import { dispatchDuePosts } from '#/server/publish/schedule'
import { recoverReplies } from '#/server/replies/recover'
import { syncConnectedAccounts } from '#/server/sync/refresh'

export const CRON_JOBS: Record<string, (now: Date) => Promise<unknown>> = {
  // Every five minutes: due posts, comment auto-replies' recovery sweep, and the prunes.
  '*/5 * * * *': () => Promise.all([dispatchDuePosts(), recoverReplies(), pruneExpiredOAuthRows(), pruneOldMcpUsage(), pruneOldFreeCallUsage(), pruneMediaUploads(), pruneVideoUploads()]),
  // 13, 18 and 23 UTC: 8 AM, 1 PM and 6 PM EST (9 AM, 2 PM and 7 PM EDT). Refreshes every connected account's posts.
  '0 13,18,23 * * *': syncConnectedAccounts,
}

export async function runScheduled(cron: string, now = new Date()) {
  const job = CRON_JOBS[cron]
  if (!job) throw new Error(`No job for cron "${cron}"`)
  await job(now)
}
