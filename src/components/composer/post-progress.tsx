// After Post: one row per account as its job moves, Try again or Reconnect where one didn't go out, and the post once
// it's up. The server owns the post, so the dialog may close at any time. Shared by the composer and the Share sheet.
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { PlatformBadge } from '#/components/platform-badge'
import { ERROR_MESSAGE, PLATFORM_LABEL, STATUS_LABEL, STATUS_TONE, UNCONFIRMED_NOTE, isLive, reconnectHref, targetName, useJobs } from '#/components/publish'
import { buttonClass, CARD } from '#/components/ui'
import { Confetti } from '#/components/carousel-editor/confetti'
import { plural } from '#/lib/format'
import type { PublishError } from '#/lib/publish'
import { formatOf, type PostFormat } from '#/lib/publish-rules'
import { retryPost } from '#/server/publish/functions'
import type { JobResult, JobView, PublishTarget } from '#/server/publish/jobs'
import { FORMAT_LABEL } from './composer-state'

type Errors = Partial<Record<string, PublishError>>

const scheduledFormat = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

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
  return (
    <span className="relative flex size-9 shrink-0">
      {target.avatarUrl ? (
        <img src={target.avatarUrl} alt="" referrerPolicy="no-referrer" className={`size-9 rounded-full bg-zinc-100 object-cover ${dim ? 'opacity-50 grayscale' : ''}`} />
      ) : (
        <span className={`flex size-9 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-600 uppercase ${dim ? 'opacity-50' : ''}`}>
          {targetName(target).replace('@', '').charAt(0)}
        </span>
      )}
      <PlatformBadge platform={target.platform} />
    </span>
  )
}

export const LINK = 'font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500'

const Spinner = () => <span aria-hidden className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />

function Row({ target, text, tone, action }: { target: PublishTarget; text: string; tone: string; action: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Avatar target={target} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-zinc-900">{targetName(target)}</p>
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
      <ul className={`mt-6 w-full divide-y divide-zinc-100 overflow-hidden text-left ${CARD}`}>{rows}</ul>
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
  if (step.at === 'sending') {
    return (
      <Progress
        mood="thinking"
        title={step.scheduledAt ? 'Scheduling…' : 'Posting…'}
        rows={step.accounts.map((target) => (
          <Row key={target.accountId} target={target} text={rest.noun === 'carousel' ? STATUS_LABEL.preparing : 'Getting ready'} tone={STATUS_TONE.preparing} action={<Spinner />} />
        ))}
      />
    )
  }
  return <Posting step={step} {...rest} />
}

type Outcome = 'live' | 'scheduled' | 'published' | 'failed' | 'unconfirmed'
type RowData = { target: PublishTarget; job: JobView | null; code: PublishError | null; outcome: Outcome; retrying: boolean; format: PostFormat | null }

/** TikTok's guidelines require saying this once a post is sent. */
const TIKTOK_DELAY = 'It can take a few minutes to show on your profile.'

/** What an account's row says. */
function statusOf({ target, job, code, outcome, retrying, format }: RowData) {
  if (retrying) return { text: 'Posting…', tone: STATUS_TONE.queued }
  const delayed = (text: string) => (target.platform === 'tiktok' ? `${text}. ${TIKTOK_DELAY}` : text)
  switch (outcome) {
    case 'scheduled':
      return { text: STATUS_LABEL.scheduled, tone: STATUS_TONE.scheduled }
    case 'published':
      return { text: delayed(format ? `${STATUS_LABEL.published} · ${FORMAT_LABEL[format]}` : STATUS_LABEL.published), tone: STATUS_TONE.published }
    case 'live': {
      const status = job?.status ?? 'queued'
      const files = job && job.mediaCount > 1 ? plural(job.mediaCount, 'file') : job?.mediaKind === 'video' ? 'the video' : 'the photo'
      return { text: status === 'processing' ? delayed(`${PLATFORM_LABEL[target.platform]} is processing ${files}`) : STATUS_LABEL[status], tone: STATUS_TONE[status] }
    }
    case 'failed':
      return { text: ERROR_MESSAGE[code ?? 'unknown'], tone: STATUS_TONE.failed }
    case 'unconfirmed':
      return { text: [code && ERROR_MESSAGE[code], UNCONFIRMED_NOTE].filter(Boolean).join(' '), tone: STATUS_TONE.unconfirmed }
  }
}

function Posting({ step, brandId, noun, retryMissing, onCompose, footer }: Omit<Props, 'step'> & { step: Extract<PostStep, { at: 'posting' }> }) {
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
    return { target, job, code: error ?? job?.errorCode ?? null, outcome, retrying: retry, format: job && formatOf(target.platform, Array.from({ length: job.mediaCount }, () => job.mediaKind)) }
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
            View post ↗
          </a>
          {job.replyTo && (
            <Link to="/replies/new" search={{ connection: job.replyTo.connectionId, media: job.replyTo.mediaId }} className={LINK}>
              Reply to comments
            </Link>
          )}
        </span>
      )
    }
    if (outcome !== 'failed') return null
    return code === 'needs_reauth' || code === 'missing_scope' ? (
      <a href={reconnectHref(target, brandId)} className={`${buttonClass('secondary', 'sm')} shrink-0`}>
        Reconnect
      </a>
    ) : (
      <button type="button" onClick={() => void retry(target, job)} className={`${buttonClass('secondary', 'sm')} shrink-0`}>
        Try again
      </button>
    )
  }

  const live = count('live') > 0
  const stopped = !live && count('failed') + count('unconfirmed') > 0
  const allScheduled = !live && !stopped && count('scheduled') > 0
  const scheduledAt = step.scheduledAt ?? jobs.find((j) => j.scheduledAt)?.scheduledAt ?? null
  const title = live
    ? scheduledAt
      ? 'Scheduling…'
      : 'Posting…'
    : count('failed')
      ? `${plural(count('failed'), 'post')} didn't go out`
      : stopped
        ? 'Check before you post again'
        : allScheduled && scheduledAt
          ? `Scheduled for ${scheduledFormat.format(scheduledAt)}`
          : `Your ${step.first ? 'first ' : ''}${noun} is live`
  return (
    <Progress
      mood={live ? 'thinking' : stopped ? 'error' : 'happy'}
      title={title}
      confetti={!live && !stopped && !allScheduled && step.first}
      rows={rows.map((row) => (
        <Row key={row.target.accountId} target={row.target} {...statusOf(row)} action={actionOf(row)} />
      ))}
    >
      {footer?.(stopped)}
    </Progress>
  )
}
