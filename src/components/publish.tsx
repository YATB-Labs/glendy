// Publishing's shared words and the job poll: the composer, the Share sheet and the calendar read them.
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { FINAL_STATUSES, type PublishError, type PublishStatus } from '#/lib/publish'
import { siteConfig } from '#/lib/site'
import type { JobView, PublishTarget } from '#/server/publish/jobs'
import { getPublishedPost } from '#/server/publish/functions'
import type { Platform } from '#/server/social/types'

export const PLATFORM_LABEL: Record<Platform, string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }

export const targetName = (t: Pick<PublishTarget, 'platform' | 'handle' | 'displayName'>) =>
  t.handle && t.platform !== 'facebook' ? `@${t.handle}` : (t.displayName ?? t.handle ?? 'Account')

export const STATUS_LABEL: Record<PublishStatus, string> = {
  preparing: 'Exporting carousel',
  scheduled: 'Scheduled',
  queued: 'Queued',
  uploading: 'Sending to the platform',
  processing: 'The platform is processing it',
  published: 'Posted',
  failed: "Didn't post",
  unconfirmed: 'Not confirmed',
}

export const ERROR_MESSAGE: Record<PublishError, string> = {
  not_found: "That account or file isn't available any more. Reload the page and try again.",
  media_not_ready: 'The file is still uploading. Wait for it to finish, then post.',
  unsupported_media: "This account can't take that kind of file.",
  too_many_files: 'This account takes fewer files in one post. Remove some to post here.',
  caption_too_long: "The caption is longer than this account takes. Shorten it and try again.",
  invalid_settings: 'Some settings are missing or not allowed. Check them and try again.',
  cannot_post_now: "TikTok says this account can't post right now. Try again later.",
  pending_review: `TikTok is still reviewing ${siteConfig.name}'s posting access. Post to Instagram or Facebook for now.`,
  account_must_be_private:
    `Until TikTok approves ${siteConfig.name}, it can only post to private accounts. Set the account to private in TikTok, then post again.`,
  privacy_not_allowed: "That audience isn't available for this account any more. Pick who can view it again.",
  interaction_disabled: 'The account turned off one of the interactions you allowed. Check them and post again.',
  video_too_long: 'This video is longer than the account can post. Trim it and try again.',
  photo_too_large: 'TikTok takes photos up to 1080p. Pick a smaller one.',
  video_too_short: 'Reels need to be at least 3 seconds long.',
  file_too_large: 'Instagram takes Reels up to 300 MB. Pick a smaller file.',
  bad_aspect_ratio: 'Instagram takes photos between 4:5 (portrait) and 1.91:1 (landscape). Crop it and try again.',
  missing_scope: `${siteConfig.name} needs permission to post for this account. Reconnect it and allow posting.`,
  needs_reauth: `This account needs reconnecting before ${siteConfig.name} can post for it.`,
  rate_limited: 'The platform says too many posts went out recently. Wait a bit and try again.',
  platform_unavailable: "The platform isn't responding right now. Try again in a minute.",
  platform_rejected: 'The platform turned this post down.',
  timed_out: 'The platform took too long to confirm the post.',
  render_failed: "The slides didn't finish drawing, so nothing was posted. Try again.",
  job_conflict: 'This post got mixed up with another one. Reload the page and post again.',
  unknown: 'Something went wrong while posting. Check the account before trying again.',
}

export const BLOCKED: Record<NonNullable<PublishTarget['blocked']>, string> = {
  needs_reauth: 'Reconnect to post',
  missing_scope: 'Reconnect and allow posting',
  unsupported: 'Posting coming soon',
  pending_review: 'TikTok is still reviewing our posting access',
}

/** Where Reconnect goes: the platform's consent for the features that include posting, or Posts when glendy can't ask
 *  for exactly that selection, where the person picks under Accounts. */
export const reconnectHref = (target: Pick<PublishTarget, 'platform' | 'connectionId' | 'reconnectFeatures'>, brandId: string) =>
  target.reconnectFeatures
    ? `/api/auth/${target.platform}?${new URLSearchParams([
        ['brand', brandId],
        ['return', 'app'],
        ['connection', target.connectionId],
        ...target.reconnectFeatures.map((f) => ['feature', f]),
      ])}`
    : '/posts'

/** What an unconfirmed post says beside its error: the platform may have posted it. */
export const UNCONFIRMED_NOTE = 'It may have posted anyway. Check the account before you post it again.'

export const isLive = (status: PublishStatus) => status !== 'scheduled' && !FINAL_STATUSES.has(status)

/** Polls every job that isn't final until each one is. */
export function useJobs(initial: JobView[]) {
  const fetchJob = useServerFn(getPublishedPost)
  const [jobs, setJobs] = useState(initial)
  const live = jobs.filter((j) => isLive(j.status)).map((j) => j.id).join()
  useEffect(() => {
    if (!live) return
    const timer = setInterval(async () => {
      const results = await Promise.all(live.split(',').map((jobId) => fetchJob({ data: { jobId } }).catch(() => null)))
      const fresh = new Map(results.flatMap((r) => (r?.ok ? [[r.job.id, r.job] as const] : [])))
      setJobs((now) => now.map((j) => fresh.get(j.id) ?? j))
    }, 3000)
    return () => clearInterval(timer)
  }, [live, fetchJob])
  return [jobs, setJobs] as const
}

export const STATUS_TONE: Record<PublishStatus, string> = {
  preparing: 'text-zinc-600',
  scheduled: 'text-brand-700',
  queued: 'text-zinc-600',
  uploading: 'text-brand-700',
  processing: 'text-brand-700',
  published: 'text-emerald-700',
  failed: 'text-red-700',
  unconfirmed: 'text-amber-700',
}
