import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const jobs = vi.hoisted(() => ({
  dispatchDuePosts: vi.fn(async () => {}),
  recoverReplies: vi.fn(async () => {}),
  refundAbandonedImages: vi.fn(async () => {}),
  pruneExpiredOAuthRows: vi.fn(async () => {}),
  pruneOldFreeCallUsage: vi.fn(async () => {}),
  pruneMediaUploads: vi.fn(async () => {}),
  pruneVideoUploads: vi.fn(async () => {}),
  pruneVideoFiles: vi.fn(async () => {}),
  emailReplies: vi.fn(async () => {}),
  sendNotifications: vi.fn(async () => {}),
  syncConnectedAccounts: vi.fn(async () => []),
  refreshOpenMetrics: vi.fn(async () => {}),
  pruneYoutubeData: vi.fn(async () => {}),
  reportUnconnected: vi.fn(async () => {}),
  reportFreeCallsReset: vi.fn(async () => {}),
  syncDriftedSeats: vi.fn(async () => {}),
}))
vi.mock('#/server/publish/schedule', () => ({ dispatchDuePosts: jobs.dispatchDuePosts }))
vi.mock('#/server/replies/recover', () => ({ recoverReplies: jobs.recoverReplies }))
vi.mock('#/server/library/generate-image', () => ({ refundAbandonedImages: jobs.refundAbandonedImages }))
vi.mock('#/server/mcp/oauth', () => ({ pruneExpiredOAuthRows: jobs.pruneExpiredOAuthRows }))
vi.mock('#/server/billing/agent-calls', () => ({ pruneOldFreeCallUsage: jobs.pruneOldFreeCallUsage, reportFreeCallsReset: jobs.reportFreeCallsReset }))
vi.mock('#/server/billing/seats', () => ({ syncDriftedSeats: jobs.syncDriftedSeats }))
vi.mock('#/server/library/media-upload', () => ({ pruneMediaUploads: jobs.pruneMediaUploads }))
vi.mock('#/server/publish/agent-upload', () => ({ pruneVideoUploads: jobs.pruneVideoUploads }))
vi.mock('#/server/videos/files', () => ({ pruneVideoFiles: jobs.pruneVideoFiles }))
vi.mock('#/server/videos/reply-emails', () => ({ emailReplies: jobs.emailReplies }))
vi.mock('#/server/notifications/send', () => ({ sendNotifications: jobs.sendNotifications }))
vi.mock('#/server/open-metrics', () => ({ refreshOpenMetrics: jobs.refreshOpenMetrics }))
vi.mock('#/server/social/youtube-data', () => ({ pruneYoutubeData: jobs.pruneYoutubeData }))
vi.mock('#/server/loops', () => ({ reportUnconnected: jobs.reportUnconnected }))
vi.mock('#/server/sync/refresh', () => ({ syncConnectedAccounts: jobs.syncConnectedAccounts }))

const captureServerException = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ captureServerException }))

const { CRON_JOBS, runScheduled } = await import('./cron')

beforeEach(() => vi.clearAllMocks())

describe('runScheduled', () => {
  it('runs the sweep every five minutes and does not sync accounts', async () => {
    await runScheduled('*/5 * * * *')
    for (const name of ['dispatchDuePosts', 'recoverReplies', 'refundAbandonedImages', 'pruneExpiredOAuthRows', 'pruneOldFreeCallUsage', 'pruneMediaUploads', 'pruneVideoUploads', 'pruneVideoFiles', 'emailReplies', 'sendNotifications', 'syncDriftedSeats'] as const) {
      expect(jobs[name], name).toHaveBeenCalledTimes(1)
    }
    expect(jobs.syncConnectedAccounts).not.toHaveBeenCalled()
  })

  it('syncs accounts three times a day and does not run the sweep', async () => {
    const now = new Date('2026-12-19T13:00:00Z')
    await runScheduled('0 13,18,23 * * *', now)
    expect(jobs.syncConnectedAccounts).toHaveBeenCalledWith(now)
    expect(jobs.dispatchDuePosts).not.toHaveBeenCalled()
    expect(jobs.recoverReplies).not.toHaveBeenCalled()
  })

  it('refreshes the public metrics at midnight UTC and nothing else', async () => {
    const now = new Date('2026-12-20T00:00:00Z')
    await runScheduled('0 0 * * *', now)
    expect(jobs.refreshOpenMetrics).toHaveBeenCalledWith(now)
    expect(jobs.reportUnconnected).not.toHaveBeenCalled()
    expect(jobs.dispatchDuePosts).not.toHaveBeenCalled()
    expect(jobs.syncConnectedAccounts).not.toHaveBeenCalled()
  })

  it('tells Loops about missing agents and free calls that came back on weekday mornings, the second even when the first fails', async () => {
    const now = new Date('2026-12-21T15:00:00Z')
    jobs.reportUnconnected.mockRejectedValueOnce(new Error('Loops is down'))
    await expect(runScheduled('0 15 * * mon-fri', now)).rejects.toThrow('Loops is down')
    expect(jobs.reportUnconnected).toHaveBeenCalledWith(now)
    expect(jobs.reportFreeCallsReset).toHaveBeenCalledWith(now)
    expect(jobs.refreshOpenMetrics).not.toHaveBeenCalled()
  })

  it('reports every job that fails, a synchronous throw too, runs the others, and fails the run', async () => {
    const first = new Error('first')
    const second = new Error('second')
    jobs.dispatchDuePosts.mockRejectedValueOnce(first)
    jobs.recoverReplies.mockImplementationOnce(() => {
      throw second
    })
    await expect(runScheduled('*/5 * * * *')).rejects.toBe(first)
    expect(jobs.pruneVideoUploads).toHaveBeenCalledTimes(1)
    expect(captureServerException.mock.calls).toEqual([
      [first, 'cron', { cron: '*/5 * * * *' }],
      [second, 'cron', { cron: '*/5 * * * *' }],
    ])
  })

  it('refuses a cron nothing is mapped to', async () => {
    await expect(runScheduled('0 1 * * *')).rejects.toThrow('0 1 * * *')
  })

  it('has a job for each cron in wrangler.jsonc and no other', () => {
    const config = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8')
    const crons = /"crons"\s*:\s*\[([^\]]*)\]/.exec(config)![1]!
    expect([...crons.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(Object.keys(CRON_JOBS).sort())
  })
})
