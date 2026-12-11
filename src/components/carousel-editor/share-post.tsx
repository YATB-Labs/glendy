// Post (docs/design/carousel-editor.md, "Export and download"): choose the accounts, write a caption, then one Post click
// saves the edits and makes one server call, which saves a publish job per account. The server draws the slides and
// posts them; the sheet only follows the jobs, so it may close at any time. Reopened, it follows the ones still going.
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { PlatformBadge } from '#/components/platform-badge'
import { TiktokSettingsForm } from '#/components/publish-tiktok'
import {
  BLOCKED,
  ERROR_MESSAGE,
  PLATFORM_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  UNCONFIRMED_NOTE,
  isLive,
  reconnectHref,
  targetName,
  useJobs,
} from '#/components/publish'
import { Button, CARD, TEXTAREA, buttonClass } from '#/components/ui'
import type { Aspect } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import { plural } from '#/lib/format'
import { MAX_CAPTION, type PublishError } from '#/lib/publish'
import { siteConfig } from '#/lib/site'
import { postable, type PostBlock } from '#/lib/share-post'
import { getPublishJobs, getShareTargets, publishCarousel, retryPost } from '#/server/publish/functions'
import type { JobView, PublishTarget } from '#/server/publish/jobs'
import { Confetti } from './confetti'
import { FAILURE_COPY, type Failure } from './share-export'

type Errors = Partial<Record<string, PublishError>>
/** Each account's settings for its platform, by account id: null until the creator makes every required choice. */
export type AccountSettings = Partial<Record<string, unknown | null>>

/** The settings each account posts with. Only TikTok asks for any (TiktokSettingsForm); the others take none. */
const settingsOf = (account: PublishTarget, settings: AccountSettings) => (account.platform === 'tiktok' ? (settings[account.accountId] ?? null) : {})

/** Whether every chosen account has its settings. */
export const settingsReady = (accounts: PublishTarget[], settings: AccountSettings) => accounts.every((a) => settingsOf(a, settings) !== null)

/** What one Post sends, and what a Try again sends again for an account that got no job. */
type PostRequest = { postId: string; carouselId: string; revision: number; ordinals: number[]; caption: string; settings: AccountSettings }

/** Where a Post is: choosing, sending, following its jobs, or stopped before any job. */
export type PostStep =
  | { at: 'compose' }
  | { at: 'sending'; accounts: PublishTarget[] }
  | {
      at: 'posting'
      accounts: PublishTarget[]
      /** The jobs made so far. An account whose job could not be made has an entry in `errors` instead. */
      jobs: JobView[]
      errors: Errors
      /** Null for the posts the sheet found running when it opened. */
      request: PostRequest | null
      /** The brand's first export: the milestone the done state celebrates. */
      first: boolean
    }
  | { at: 'failed'; error: Failure }

type Targets = { at: 'loading' } | { at: 'ready'; targets: PublishTarget[] } | { at: 'failed' }

/** The brand's accounts, fetched when the sheet opens. */
export function useShareTargets(brandId: string) {
  const [targets, setTargets] = useState<Targets>({ at: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let ignore = false
    getShareTargets({ data: { brandId } })
      .then((result) => !ignore && setTargets(result.ok ? { at: 'ready', targets: result.targets } : { at: 'failed' }))
      .catch(() => !ignore && setTargets({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [brandId, attempt])
  const reload = () => {
    setTargets({ at: 'loading' })
    setAttempt((n) => n + 1)
  }
  return [targets, reload] as const
}

/** This carousel's posts still on their way when the sheet opens, the newest per account, or null until known. */
export function useRunningPosts(brandId: string, carouselId: string) {
  const [running, setRunning] = useState<JobView[] | null>(null)
  useEffect(() => {
    let ignore = false
    getPublishJobs({ data: { brandId, carouselId } })
      .then((result) => {
        const live = result.ok ? result.jobs.filter((job) => isLive(job.status)) : []
        if (!ignore) setRunning(live.filter((job, i) => live.findIndex((j) => j.accountId === job.accountId) === i))
      })
      .catch(() => !ignore && setRunning([]))
    return () => {
      ignore = true
    }
  }, [brandId, carouselId])
  return running
}

/** The sheet's view of posts it found running: one row per account it can still show. */
export function resumedPost(running: JobView[] | null, targets: Targets): PostStep | null {
  if (!running?.length || targets.at !== 'ready') return null
  const accounts = targets.targets.filter((t) => running.some((job) => job.accountId === t.accountId))
  return accounts.length ? { at: 'posting', accounts, jobs: running, errors: {}, request: null, first: false } : null
}

/** An account as the chips show it: why it can't take this carousel, and whether it is picked. Every postable
 *  account is picked until the creator turns it off. */
export type Choice = { target: PublishTarget; block: PostBlock | null; on: boolean }

export function choicesFor(targets: Targets, carousel: { count: number; aspect: Aspect }, off: string[]): Choice[] {
  if (targets.at !== 'ready') return []
  return targets.targets.map((target) => {
    const block = postable(target, carousel)
    return { target, block, on: block === null && !off.includes(target.accountId) }
  })
}

export const postLabel = (accounts: PublishTarget[], count: number) =>
  count === 0 ? 'Pick a slide' : accounts.length === 0 ? 'Post' : accounts.length === 1 ? `Post to ${PLATFORM_LABEL[accounts[0].platform]}` : `Post to ${accounts.length} accounts`

/**
 * One Post click: saves the last edit, then one call. `postId` and `jobIds`, one job id per account filled as accounts
 * need them, belong to this attempt, so a click repeated after a failure asks for the same post and nothing posts twice.
 */
export async function sendPost(p: {
  postId: string
  carouselId: string
  sync: CarouselSync
  picked: number[]
  accounts: PublishTarget[]
  caption: string
  settings: AccountSettings
  jobIds: Record<string, string>
}): Promise<PostStep> {
  try {
    await p.sync.whenSaved()
    const request = { postId: p.postId, carouselId: p.carouselId, revision: p.sync.getState().revision, ordinals: p.picked, caption: p.caption, settings: p.settings }
    const targets = p.accounts.map((a) => ({ accountId: a.accountId, jobId: (p.jobIds[a.accountId] ??= crypto.randomUUID()), settings: settingsOf(a, p.settings) }))
    const result = await publishCarousel({ data: { ...request, targets } })
    if (!result.ok) return { at: 'failed', error: result.error }
    return {
      at: 'posting',
      accounts: p.accounts,
      jobs: result.posts.flatMap((post) => (post.ok ? [post.job] : [])),
      errors: Object.fromEntries(result.posts.flatMap((post) => (post.ok ? [] : [[post.accountId, post.error]]))),
      request,
      first: result.first,
    }
  } catch {
    return { at: 'failed', error: 'unreachable' }
  }
}

function Avatar({ target, dim = false }: { target: PublishTarget; dim?: boolean }) {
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

const LINK = 'font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500'

/** What a reason says about this carousel. The aspect one is about its shape. */
function reasonText(block: PostBlock, aspect: Aspect) {
  switch (block) {
    case 'needs_reauth':
    case 'missing_scope':
    case 'unsupported':
      return BLOCKED[block]
    case 'bad_aspect_ratio':
      return `Instagram carousels can't be ${aspect}. Change the shape at the top of the editor.`
    case 'too_many_files':
      return 'Takes fewer slides. Pick fewer to post here.'
    default:
      return ERROR_MESSAGE[block]
  }
}

export function PostForm({
  brandId,
  targets,
  choices,
  aspect,
  caption,
  failure,
  onToggle,
  onCaption,
  onSettings,
  onReload,
}: {
  brandId: string
  targets: Targets
  choices: Choice[]
  aspect: Aspect
  caption: string
  failure: Failure | null
  onToggle: (accountId: string) => void
  onCaption: (caption: string) => void
  onSettings: (accountId: string, settings: unknown | null) => void
  onReload: () => void
}) {
  const captionId = useId()
  if (targets.at === 'loading') {
    return (
      <p role="status" className="text-sm text-zinc-600">
        Loading your accounts…
      </p>
    )
  }
  if (targets.at === 'failed') {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        {siteConfig.name} couldn't load your accounts.
        <button type="button" onClick={onReload} className={buttonClass('secondary', 'sm')}>
          Try again
        </button>
      </div>
    )
  }
  if (choices.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-8 text-center">
        <GlendyMark size={48} />
        <p className="mt-3 text-sm font-medium text-zinc-900">No accounts to post to yet</p>
        <a href="/posts" className={`mt-4 ${buttonClass('secondary', 'sm')}`}>
          Connect an account
        </a>
      </div>
    )
  }
  const stopped = choices.filter((c) => c.block)
  return (
    <div>
      <div role="group" aria-label="Accounts" className="flex flex-wrap gap-2">
        {choices.map(({ target, block, on }) => (
          <button
            key={target.accountId}
            type="button"
            aria-pressed={on}
            aria-describedby={block ? `reason-${target.accountId}` : undefined}
            disabled={block !== null}
            onClick={() => onToggle(target.accountId)}
            className="inline-flex h-12 max-w-full items-center gap-2.5 rounded-full border border-zinc-200 pr-4 pl-1.5 text-sm text-zinc-900 transition-colors not-disabled:hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:text-zinc-400 aria-pressed:border-brand-500 aria-pressed:bg-brand-50"
          >
            <Avatar target={target} dim={block !== null} />
            <span className="truncate">
              <span className="sr-only">{PLATFORM_LABEL[target.platform]} </span>
              {targetName(target)}
            </span>
            {on && (
              <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                <path d="m3.5 8.5 3 3 6-7" />
              </svg>
            )}
          </button>
        ))}
        <a
          href="/posts"
          className="inline-flex h-12 items-center rounded-full border border-dashed border-zinc-300 px-4 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
        >
          + Connect
        </a>
      </div>
      {stopped.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-zinc-600">
          {stopped.map(({ target, block }) => (
            <li key={target.accountId} id={`reason-${target.accountId}`}>
              <span className="font-medium text-zinc-700">{targetName(target)}</span> · {reasonText(block!, aspect)}{' '}
              {(block === 'needs_reauth' || block === 'missing_scope') && (
                <a href={reconnectHref(target, brandId)} className={LINK}>
                  Reconnect
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={captionId} className="mt-5 block text-sm font-medium text-zinc-700">
        Caption
      </label>
      <textarea
        id={captionId}
        value={caption}
        maxLength={MAX_CAPTION}
        rows={3}
        placeholder="Write a caption"
        onChange={(e) => onCaption(e.target.value)}
        className={`mt-1.5 resize-y ${TEXTAREA}`}
      />
      <p className="mt-1 text-right text-xs text-zinc-400 tabular-nums">
        {caption.length} / {MAX_CAPTION}
      </p>
      {choices
        .filter((c) => c.on && c.target.platform === 'tiktok')
        .map(({ target }) => (
          <TiktokSettings key={target.accountId} brandId={brandId} target={target} onSettings={onSettings} />
        ))}
      {failure && (
        <p role="alert" className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {siteConfig.name} couldn't post your carousel. {FAILURE_COPY[failure]} Your slides are unchanged, so try again.
        </p>
      )}
    </div>
  )
}

/** The slides post to TikTok as photos. */
const PHOTOS = { kind: 'image', durationMs: null } as const

/** What TikTok's guidelines require before a post, for one account: the form reports its settings, null until complete. */
function TiktokSettings({ brandId, target, onSettings }: { brandId: string; target: PublishTarget; onSettings: (accountId: string, settings: unknown | null) => void }) {
  const onChange = useCallback((settings: unknown | null) => onSettings(target.accountId, settings), [onSettings, target.accountId])
  return (
    <div className="mt-5 border-t border-zinc-100 pt-5">
      <TiktokSettingsForm brandId={brandId} target={target} media={PHOTOS} onChange={onChange} />
    </div>
  )
}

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

export function PostProgress({
  step,
  brandId,
  onDownload,
  onCompose,
}: {
  step: Extract<PostStep, { at: 'sending' | 'posting' }>
  brandId: string
  onDownload: () => void
  onCompose: () => void
}) {
  if (step.at === 'sending') {
    return (
      <Progress
        mood="thinking"
        title="Posting…"
        rows={step.accounts.map((target) => (
          <Row key={target.accountId} target={target} text={STATUS_LABEL.preparing} tone={STATUS_TONE.preparing} action={<Spinner />} />
        ))}
      />
    )
  }
  return <Posting step={step} brandId={brandId} onDownload={onDownload} onCompose={onCompose} />
}

type Outcome = 'live' | 'published' | 'failed' | 'unconfirmed'
type RowData = { target: PublishTarget; job: JobView | null; code: PublishError | null; outcome: Outcome; retrying: boolean }

/** TikTok's guidelines require saying this once a post is sent. */
const TIKTOK_DELAY = 'It can take a few minutes to show on your profile.'

/** What an account's row says. */
function statusOf({ target, job, code, outcome, retrying }: RowData) {
  if (retrying) return { text: 'Posting…', tone: STATUS_TONE.queued }
  const delayed = (text: string) => (target.platform === 'tiktok' ? `${text}. ${TIKTOK_DELAY}` : text)
  switch (outcome) {
    case 'published':
      return { text: delayed(STATUS_LABEL.published), tone: STATUS_TONE.published }
    case 'live': {
      const status = job?.status ?? 'queued'
      return {
        text: status === 'processing' ? delayed(`${PLATFORM_LABEL[target.platform]} is processing ${plural(job?.mediaCount ?? 0, 'slide')}`) : STATUS_LABEL[status],
        tone: STATUS_TONE[status],
      }
    }
    case 'failed':
      return { text: ERROR_MESSAGE[code ?? 'unknown'], tone: STATUS_TONE.failed }
    case 'unconfirmed':
      return { text: [code && ERROR_MESSAGE[code], UNCONFIRMED_NOTE].filter(Boolean).join(' '), tone: STATUS_TONE.unconfirmed }
  }
}

function Posting({ step, brandId, onDownload, onCompose }: { step: Extract<PostStep, { at: 'posting' }>; brandId: string; onDownload: () => void; onCompose: () => void }) {
  const [jobs, setJobs] = useJobs(step.jobs)
  const [errors, setErrors] = useState(step.errors)
  const [retrying, setRetrying] = useState<string[]>([])

  // The newest news about an account wins: a job that could not be made came after the job it replaces.
  const rows = step.accounts.map((target): RowData => {
    const job = jobs.find((j) => j.accountId === target.accountId) ?? null
    const error = errors[target.accountId] ?? null
    const retry = retrying.includes(target.accountId)
    const live = retry || (!error && job !== null && isLive(job.status))
    const outcome: Outcome = live ? 'live' : error || job?.status === 'failed' ? 'failed' : job?.status === 'unconfirmed' ? 'unconfirmed' : 'published'
    return { target, job, code: error ?? job?.errorCode ?? null, outcome, retrying: retry }
  })
  const count = (outcome: Outcome) => rows.filter((r) => r.outcome === outcome).length

  /** A new job for one account on the same post: like its failed job, or, for an account that got none, from this
   *  Post's request. Without either, back to the Post tab. */
  async function retry(target: PublishTarget, job: JobView | null) {
    const { request } = step
    const id = target.accountId
    const jobId = crypto.randomUUID()
    if (!job?.postId && !request) return onCompose()
    setRetrying((now) => [...now, id])
    const posted = await (job?.postId
      ? retryPost({ data: { postId: job.postId, accountId: id, jobId } })
      : publishCarousel({ data: { ...request!, targets: [{ accountId: id, jobId, settings: settingsOf(target, request!.settings) }] } }).then((result) =>
          result.ok ? result.posts[0] : null,
        )
    ).catch(() => null)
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
        <a href={job.permalink} target="_blank" rel="noreferrer" className={`${LINK} shrink-0 text-sm`}>
          View post ↗
        </a>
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
  const title = live
    ? 'Posting…'
    : count('failed')
      ? `${plural(count('failed'), 'post')} didn't go out`
      : stopped
        ? 'Check before you post again'
        : step.first
          ? 'Your first carousel is live'
          : 'Your carousel is live'
  return (
    <Progress
      mood={live ? 'thinking' : stopped ? 'error' : 'happy'}
      title={title}
      confetti={!live && !stopped && step.first}
      rows={rows.map((row) => (
        <Row key={row.target.accountId} target={row.target} {...statusOf(row)} action={actionOf(row)} />
      ))}
    >
      {stopped && (
        <Button onClick={onDownload} className="mt-6">
          Download instead
        </Button>
      )}
    </Progress>
  )
}
