// After Post: one row per account as its job moves, Try again or Reconnect where one didn't go out, and the post once
// it's up. The server owns the post, so the dialog may close at any time. Shared by the composer and the Share sheet.
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { PlatformBadge } from '#/components/platform-badge'
import { ERROR_MESSAGE, PLATFORM_LABEL, STATUS_LABEL, STATUS_TONE, UNCONFIRMED_NOTE, isLive, reconnectHref, targetName, useJobs } from '#/components/publish'
import { NOTICE } from '#/components/publish-notice'
import { buttonClass, CARD } from '#/components/ui'
import { Confetti } from '#/components/carousel-editor/confetti'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import type { PublishError } from '#/lib/publish'
import { formatOfJob, noticesFor, type PostFormat } from '#/lib/publish-rules'
import { retryPost } from '#/server/publish/functions'
import type { JobResult, JobView, PublishTarget } from '#/server/publish/jobs'
import { FORMAT_LABEL } from './composer-state'

type Errors = Partial<Record<string, PublishError>>

/** Where a Post is once sent: sending, then following its jobs. */
export type PostStep =
  | { at: 'sending'; accounts: PublishTarget[]; scheduledAt?: Date | null }
  | {
      at: 'posting'
      accounts: PublishTarget[]
      /** The jobs made so far. An account whose job could not be made has an entry in `errors` instead. */
      jobs: JobView[]
      errors: Errors
      /** The brand's first: the milestone the done state celebrates. */
      first: boolean
      scheduledAt?: Date | null
    }

export function Avatar({ target, dim = false }: { target: PublishTarget; dim?: boolean }) {
  const { t } = useI18n()
  return (
    <span className="relative flex size-9 shrink-0">
      {target.avatarUrl ? (
        <img src={target.avatarUrl} alt="" referrerPolicy="no-referrer" className={`size-9 rounded-full bg-zinc-100 object-cover ${dim ? 'opacity-50 grayscale' : ''}`} />
      ) : (
        <span className={`flex size-9 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-600 uppercase ${dim ? 'opacity-50' : ''}`}>
          {targetName(target, t('publishing.account')).replace('@', '').charAt(0)}
        </span>
      )}
      <PlatformBadge platform={target.platform} />
    </span>
  )
}

export const LINK = 'font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500'

const Spinner = () => <span aria-hidden className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />

function Row({ target, text, tone, action }: { target: PublishTarget; text: string; tone: string; action: ReactNode }) {
  const { t } = useI18n()
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Avatar target={target} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-zinc-900"><bdi>{targetName(target, t('publishing.account'))}</bdi></p>
        <p role="status" className={`text-xs ${tone}`}>
          {text}
        </p>
      </div>
      {action}
    </li>
  )
}

function Progress({ mood, title, confetti = false, rows, children }: { mood: 'thinking' | 'happy' | 'error'; title: string; confetti?: boolean; rows: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center">
      {confetti && <Confetti />}
      <GlendyMark size={72} mood={mood} />
      <h2 id="share-heading" className="mt-4 text-xl font-semibold tracking-tight">
        {title}
      </h2>
      <ul className={`mt-6 w-full divide-y divide-zinc-100 overflow-hidden text-start ${CARD}`}>{rows}</ul>
      {children}
    </div>
  )
}

type Props = {
  step: PostStep
  brandId: string
  /** What the post is called in the title: "Your carousel is live". */
  noun: 'post' | 'carousel'
  /** Posts again for an account that got no job; without it, Try again goes back to the form. */
  retryMissing?: (target: PublishTarget, jobId: string) => Promise<JobResult | null>
  onCompose: () => void
  /** Under the rows: what to do next, told whether every account has stopped without posting. */
  footer?: (stopped: boolean) => ReactNode
}

export function PostProgress({ step, ...rest }: Props) {
  const { t } = useI18n()
  if (step.at === 'sending') {
    return (
      <Progress
        mood="thinking"
        title={t(step.scheduledAt ? 'publishing.progressScheduling' : 'publishing.posting')}
        rows={step.accounts.map((target) => (
          <Row key={target.accountId} target={target} text={t(rest.noun === 'carousel' ? STATUS_LABEL.preparing : 'publishing.progressGettingReady')} tone={STATUS_TONE.preparing} action={<Spinner />} />
        ))}
      />
    )
  }
  return <Posting step={step} {...rest} />
}

type Outcome = 'live' | 'scheduled' | 'published' | 'failed' | 'unconfirmed'
type RowData = { target: PublishTarget; job: JobView | null; code: PublishError | null; outcome: Outcome; retrying: boolean; format: PostFormat | null }

/** What an account's row says. */
function statusOf(t: I18n['t'], { target, job, code, outcome, retrying, format }: RowData) {
  if (retrying) return { text: t('publishing.posting'), tone: STATUS_TONE.queued }
  // TikTok's guidelines require saying this once a post is sent.
  const delayed = (status: string) => (target.platform === 'tiktok' ? t('publishing.progressTiktokDelay', { status }) : status)
  switch (outcome) {
    case 'scheduled':
      return { text: t(STATUS_LABEL.scheduled), tone: STATUS_TONE.scheduled }
    case 'published':
      return { text: delayed([STATUS_LABEL.published, ...(format ? [FORMAT_LABEL[format]] : []), ...noticesFor(target.platform, format).map((n) => NOTICE[n].short)].map((key) => t(key)).join(' · ')), tone: STATUS_TONE.published }
    case 'live': {
      const status = job?.status ?? 'queued'
      const platform = PLATFORM_LABEL[target.platform]
      const processing = () =>
        job && job.mediaCount > 1
          ? t('publishing.progressProcessingFiles', { platform, count: job.mediaCount })
          : t(job?.mediaKind === 'video' ? 'publishing.progressProcessingVideo' : 'publishing.progressProcessingPhoto', { platform })
      return { text: status === 'processing' ? delayed(processing()) : t(STATUS_LABEL[status]), tone: STATUS_TONE[status] }
    }
    case 'failed':
      return { text: t(ERROR_MESSAGE[code ?? 'unknown']), tone: STATUS_TONE.failed }
    case 'unconfirmed':
      return { text: [code && t(ERROR_MESSAGE[code]), t(UNCONFIRMED_NOTE)].filter(Boolean).join(' '), tone: STATUS_TONE.unconfirmed }
  }
}

const LIVE = {
  post: { first: 'publishing.progressFirstPostLive', later: 'publishing.progressPostLive' },
  carousel: { first: 'publishing.progressFirstCarouselLive', later: 'publishing.progressCarouselLive' },
} as const

function Posting({ step, brandId, noun, retryMissing, onCompose, footer }: Omit<Props, 'step'> & { step: Extract<PostStep, { at: 'posting' }> }) {
  const { t, locale } = useI18n()
  const scheduledFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  const [jobs, setJobs] = useJobs(step.jobs)
  const [errors, setErrors] = useState(step.errors)
  const [retrying, setRetrying] = useState<string[]>([])

  // The newest news about an account wins: a job that could not be made came after the job it replaces.
  const rows = step.accounts.map((target): RowData => {
    const job = jobs.find((j) => j.accountId === target.accountId) ?? null
    const error = errors[target.accountId] ?? null
    const retry = retrying.includes(target.accountId)
    const live = retry || (!error && job !== null && isLive(job.status))
    const outcome: Outcome = live
      ? 'live'
      : error || job?.status === 'failed'
        ? 'failed'
        : job?.status === 'unconfirmed'
          ? 'unconfirmed'
          : job?.status === 'scheduled'
            ? 'scheduled'
            : 'published'
    return { target, job, code: error ?? job?.errorCode ?? null, outcome, retrying: retry, format: job && formatOfJob(job) }
  })
  const count = (outcome: Outcome) => rows.filter((r) => r.outcome === outcome).length

  /** A new job for one account on the same post: like its failed job, or, for an account that got none, the post again. */
  async function retry(target: PublishTarget, job: JobView | null) {
    const id = target.accountId
    const jobId = crypto.randomUUID()
    if (!job?.postId && !retryMissing) return onCompose()
    setRetrying((now) => [...now, id])
    const posted = await (job?.postId ? retryPost({ data: { postId: job.postId, accountId: id, jobId } }) : retryMissing!(target, jobId)).catch(() => null)
    setRetrying((now) => now.filter((a) => a !== id))
    if (posted?.ok) setJobs((now) => [...now.filter((j) => j.accountId !== id), posted.job])
    // not_failed: the job moved on since the sheet last looked; the poll shows where.
    const error = posted?.ok ? undefined : !posted || posted.error === 'not_failed' ? 'unknown' : posted.error
    setErrors((now) => ({ ...now, [id]: error }))
  }

  /** What a row offers: a spinner while it works, the post once it's up, or how to go on after a failure. */
  function actionOf({ target, job, code, outcome }: RowData) {
    if (outcome === 'live') return <Spinner />
    if (outcome === 'published' && job?.permalink) {
      return (
        <span className="flex shrink-0 flex-col items-end gap-1 text-sm">
          <a href={job.permalink} target="_blank" rel="noreferrer" className={LINK}>
            {t('publishing.viewPost')}
          </a>
          {job.replyTo && (
            <Link to="/replies/new" search={{ connection: job.replyTo.connectionId, media: job.replyTo.mediaId }} className={LINK}>
              {t('publishing.progressReply')}
            </Link>
          )}
        </span>
      )
    }
    if (outcome !== 'failed') return null
    return code === 'needs_reauth' || code === 'missing_scope' ? (
      <a href={reconnectHref(target, brandId)} className={`${buttonClass('secondary', 'sm')} shrink-0`}>
        {t('publishing.reconnect')}
      </a>
    ) : (
      <button type="button" onClick={() => void retry(target, job)} className={`${buttonClass('secondary', 'sm')} shrink-0`}>
        {t('common.retry')}
      </button>
    )
  }

  const live = count('live') > 0
  const stopped = !live && count('failed') + count('unconfirmed') > 0
  const allScheduled = !live && !stopped && count('scheduled') > 0
  const scheduledAt = step.scheduledAt ?? jobs.find((j) => j.scheduledAt)?.scheduledAt ?? null
  const title = live
    ? t(scheduledAt ? 'publishing.progressScheduling' : 'publishing.posting')
    : count('failed')
      ? t('publishing.progressSomeFailed', { count: count('failed') })
      : stopped
        ? t('publishing.progressCheckFirst')
        : allScheduled && scheduledAt
          ? t('publishing.progressScheduledFor', { when: scheduledFormat.format(scheduledAt) })
          : t(LIVE[noun][step.first ? 'first' : 'later'])
  return (
    <Progress
      mood={live ? 'thinking' : stopped ? 'error' : 'happy'}
      title={title}
      confetti={!live && !stopped && !allScheduled && step.first}
      rows={rows.map((row) => (
        <Row key={row.target.accountId} target={row.target} {...statusOf(t, row)} action={actionOf(row)} />
      ))}
    >
      {footer?.(stopped)}
    </Progress>
  )
}
