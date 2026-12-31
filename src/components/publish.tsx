// Publishing's shared words and the job poll: the composer, the Share sheet and the calendar read them.
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import type { PlainKey } from '#/i18n/translate'
import { FINAL_STATUSES, type PublishError, type PublishStatus } from '#/lib/publish'
import type { JobView, PublishTarget } from '#/server/publish/jobs'
import { getPublishedPost } from '#/server/publish/functions'
import type { Platform } from '#/server/social/types'

export const PLATFORM_LABEL: Record<Platform, string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' }

export const targetName = (target: Pick<PublishTarget, 'platform' | 'handle' | 'displayName'>, fallback: string) =>
  target.handle && target.platform !== 'facebook' ? `@${target.handle}` : (target.displayName ?? target.handle ?? fallback)

export const STATUS_LABEL = {
  preparing: 'publishing.statusPreparing',
  scheduled: 'publishing.statusScheduled',
  queued: 'publishing.statusQueued',
  uploading: 'publishing.statusUploading',
  processing: 'publishing.statusProcessing',
  published: 'publishing.statusPublished',
  failed: 'publishing.statusFailed',
  unconfirmed: 'publishing.statusUnconfirmed',
} as const satisfies Record<PublishStatus, PlainKey>

export const ERROR_MESSAGE = {
  not_found: 'publishing.errorNotFound',
  media_not_ready: 'publishing.errorMediaNotReady',
  unsupported_media: 'publishing.errorUnsupportedMedia',
  too_many_files: 'publishing.errorTooManyFiles',
  caption_too_long: 'publishing.errorCaptionTooLong',
  angle_brackets: 'publishing.errorAngleBrackets',
  invalid_settings: 'publishing.errorInvalidSettings',
  cannot_post_now: 'publishing.errorCannotPostNow',
  pending_review: 'publishing.errorPendingReview',
  account_must_be_private: 'publishing.errorAccountMustBePrivate',
  privacy_not_allowed: 'publishing.errorPrivacyNotAllowed',
  interaction_disabled: 'publishing.errorInteractionDisabled',
  video_too_long: 'publishing.errorVideoTooLong',
  photo_too_large: 'publishing.errorPhotoTooLarge',
  video_too_short: 'publishing.errorVideoTooShort',
  file_too_large: 'publishing.errorFileOverLimit',
  bad_aspect_ratio: 'publishing.errorBadAspectRatio',
  not_vertical: 'publishing.errorNotVertical',
  missing_scope: 'publishing.errorMissingScope',
  creator_must_post: 'publishing.errorCreatorMustPost',
  needs_reauth: 'publishing.errorNeedsReauth',
  rate_limited: 'publishing.errorRateLimited',
  platform_unavailable: 'publishing.errorPlatformUnavailable',
  platform_rejected: 'publishing.errorPlatformRejected',
  timed_out: 'publishing.errorTimedOut',
  render_failed: 'publishing.errorRenderFailed',
  job_conflict: 'publishing.errorJobConflict',
  unknown: 'publishing.errorUnknown',
} as const satisfies Record<PublishError, PlainKey>

export const BLOCKED = {
  needs_reauth: 'publishing.blockedNeedsReauth',
  missing_scope: 'publishing.blockedMissingScope',
  unsupported: 'publishing.blockedUnsupported',
  pending_review: 'publishing.blockedPendingReview',
  creator_must_post: 'publishing.errorCreatorMustPost',
} as const satisfies Record<NonNullable<PublishTarget['blocked']>, PlainKey>

/** Where Reconnect goes: the platform's consent for the features that include posting, or the Accounts page when glendy can't ask
 *  for exactly that selection, where the person picks under Accounts. */
export const reconnectHref = (target: Pick<PublishTarget, 'platform' | 'connectionId' | 'reconnectFeatures'>, brandId: string) =>
  target.reconnectFeatures
    ? `/api/auth/${target.platform}?${new URLSearchParams([
        ['brand', brandId],
        ['return', 'app'],
        ['connection', target.connectionId],
        ...target.reconnectFeatures.map((f) => ['feature', f]),
      ])}`
    : '/accounts'

/** What an unconfirmed post says beside its error: the platform may have posted it. */
export const UNCONFIRMED_NOTE = 'publishing.unconfirmedNote' satisfies PlainKey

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
