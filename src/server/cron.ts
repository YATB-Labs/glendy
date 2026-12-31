// What each cron trigger in wrangler.jsonc runs. cron.test.ts keeps this table and triggers.crons equal.
import { refundAbandonedImages } from '#/server/library/generate-image'
import { pruneMediaUploads } from '#/server/library/media-upload'
import { reportUnconnected } from '#/server/loops'
import { pruneExpiredOAuthRows } from '#/server/mcp/oauth'
import { pruneOldFreeCallUsage, reportFreeCallsReset } from '#/server/billing/agent-calls'
import { syncDriftedSeats } from '#/server/billing/seats'
import { pruneVideoUploads } from '#/server/publish/agent-upload'
import { dispatchDuePosts } from '#/server/publish/schedule'
import { recoverReplies } from '#/server/replies/recover'
import { captureServerException } from '#/server/posthog'
import { refreshOpenMetrics } from '#/server/open-metrics'
import { pruneYoutubeData } from '#/server/social/youtube-data'
import { syncConnectedAccounts } from '#/server/sync/refresh'
import { pruneVideoFiles } from '#/server/videos/files'
import { emailReplies } from '#/server/videos/reply-emails'
import { sendNotifications } from '#/server/notifications/send'

export const CRON_JOBS: Record<string, ((now: Date) => Promise<unknown>)[]> = {
  // Every five minutes: due posts, comment auto-replies' recovery sweep, refunds of abandoned images, emails about
  // replies to guests, notifications for teams, paid seats that Stripe has yet to hear of, and the prunes.
  '*/5 * * * *': [() => dispatchDuePosts(), () => recoverReplies(), refundAbandonedImages, () => pruneExpiredOAuthRows(), () => pruneOldFreeCallUsage(), () => pruneMediaUploads(), () => pruneVideoUploads(), () => pruneVideoFiles(), () => emailReplies(), () => sendNotifications(), syncDriftedSeats],
  // 13, 18 and 23 UTC: 8 AM, 1 PM and 6 PM EST (9 AM, 2 PM and 7 PM EDT). Refreshes every connected account's posts.
  '0 13,18,23 * * *': [syncConnectedAccounts],
  // Midnight UTC: the public metrics, over the day that just ended, and the YouTube data glendy may no longer keep.
  '0 0 * * *': [refreshOpenMetrics, pruneYoutubeData],
  // 15 UTC on weekdays: 10 AM EST (11 AM EDT). Loops emails these people at once, so this is when the email arrives.
  // One after the other, because Loops takes 10 requests a second. If both fail, only the second is reported.
  '0 15 * * mon-fri': [(now) => reportUnconnected(now).finally(() => reportFreeCallsReset(now))],
}

export async function runScheduled(cron: string, now = new Date()) {
  const jobs = CRON_JOBS[cron] ?? [
    () => {
      throw new Error(`No job for cron "${cron}"`)
    },
  ]
  // Every job runs and every failure is reported; the first then fails the run for Cloudflare.
  const failed = (await Promise.allSettled(jobs.map(async (job) => job(now)))).filter((r) => r.status === 'rejected')
  for (const { reason } of failed) captureServerException(reason, 'cron', { cron })
  if (failed.length) throw failed[0]!.reason
}
