// A post's sheet: its files, its caption, and one row per account with what happened there, Try again and Reconnect.
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { localTimeZoneShort, postTime, toLocalDateTimeInput } from '#/lib/calendar'
import { plural } from '#/lib/format'
import type { PublishError } from '#/lib/publish'
import type { PostDetail, PostView } from '#/server/publish/posts'
import { cancelScheduledPostFn, getPublishPost, publishScheduledNow, rescheduleScheduledPost, retryPost } from '#/server/publish/functions'
import { GlendyMark } from '../glendy-mark'
import { PlatformBadge } from '../platform-badge'
import { ERROR_MESSAGE, PLATFORM_LABEL, STATUS_LABEL, STATUS_TONE, UNCONFIRMED_NOTE, isLive } from '../publish'
import { Sheet, SheetHeader } from '../sheet'
import { buttonClass, Field } from '../ui'
import { SOURCE_LABEL, Thumb, accountName, titleOf } from './views'

const when = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const RECONNECT: ReadonlySet<PublishError> = new Set(['needs_reauth', 'missing_scope'])

/** The sheet over the calendar. `post` shows at once; its files and accounts follow, and stay current while any account
 *  is still posting. */
type Props = { post: PostView | null; onClose: () => void; onReconnect: () => void; onPostAgain: (post: PostDetail) => void }

export function PostSheet({ post, ...rest }: Props) {
  return (
    <Sheet open={post !== null} onClose={rest.onClose} labelledBy="post-title" wide>
      {post && <Detail key={post.id} post={post} {...rest} />}
    </Sheet>
  )
}

function Detail({ post, onClose, onReconnect, onPostAgain }: Props & { post: PostView }) {
  const router = useRouter()
  const fetchPost = useServerFn(getPublishPost)
  const retry = useServerFn(retryPost)
  const reschedule = useServerFn(rescheduleScheduledPost)
  const postNow = useServerFn(publishScheduledNow)
  const cancelScheduled = useServerFn(cancelScheduledPostFn)
  const [detail, setDetail] = useState<PostDetail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Partial<Record<string, PublishError>>>({})
  const [scheduleInput, setScheduleInput] = useState(() => (post.scheduledAt ? toLocalDateTimeInput(post.scheduledAt) : ''))
  const [scheduleError, setScheduleError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const shown = detail ?? post
  const live = shown.accounts.some((a) => isLive(a.status))

  useEffect(() => {
    let current = true
    const load = () => fetchPost({ data: { postId: post.id } }).then((r) => current && r.ok && setDetail(r.post))
    void load()
    const timer = live ? setInterval(load, 3000) : undefined
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [post.id, live, fetchPost])

  async function tryAgain(accountId: string) {
    setBusy(accountId)
    setErrors((e) => ({ ...e, [accountId]: undefined }))
    try {
      const result = await retry({ data: { postId: post.id, accountId, jobId: crypto.randomUUID() } }).catch(() => ({ ok: false as const, error: 'unknown' as const }))
      if (!result.ok && result.error !== 'not_failed') setErrors((e) => ({ ...e, [accountId]: result.error as PublishError }))
      const fresh = await fetchPost({ data: { postId: post.id } })
      if (fresh.ok) setDetail(fresh.post)
    } finally {
      setBusy(null)
      void router.invalidate()
    }
  }

  async function saveSchedule() {
    const next = new Date(scheduleInput)
    if (!Number.isFinite(next.getTime()) || next.getTime() <= Date.now()) {
      setScheduleError('Pick a time in the future.')
      return
    }
    setBusy('reschedule')
    setScheduleError(null)
    try {
      const result = await reschedule({ data: { postId: post.id, scheduledAt: next } }).catch(() => null)
      if (!result) return setScheduleError("Couldn't update the time. Try again.")
      if (!result.ok) {
        if (result.error === 'invalid_schedule') return setScheduleError('Pick a time in the future.')
        if (result.error === 'already_started') setScheduleError("It's already going out.")
        else setScheduleError('This post is no longer available.')
        const fresh = await fetchPost({ data: { postId: post.id } }).catch(() => null)
        if (fresh?.ok) setDetail(fresh.post)
        return
      }
      setDetail(result.post)
      if (result.post.scheduledAt) setScheduleInput(toLocalDateTimeInput(result.post.scheduledAt))
      void router.invalidate()
    } finally {
      setBusy(null)
    }
  }

  async function releaseNow() {
    setBusy('post_now')
    setScheduleError(null)
    try {
      const result = await postNow({ data: { postId: post.id } }).catch(() => null)
      if (!result) return setScheduleError("Couldn't start the post. Try again.")
      if (!result.ok) {
        setScheduleError(result.error === 'already_started' ? "It's already going out." : 'This post is no longer available.')
      } else {
        setDetail(result.post)
      }
      void router.invalidate()
    } finally {
      setBusy(null)
    }
  }

  async function cancelPost() {
    setBusy('cancel')
    setScheduleError(null)
    try {
      const result = await cancelScheduled({ data: { postId: post.id } }).catch(() => null)
      if (!result) return setScheduleError("Couldn't cancel the post. Try again.")
      if (!result.ok) {
        setScheduleError(result.error === 'already_started' ? "It's already going out." : 'This post is no longer available.')
        const fresh = await fetchPost({ data: { postId: post.id } }).catch(() => null)
        if (fresh?.ok) setDetail(fresh.post)
        return
      }
      void router.invalidate()
      onClose()
    } finally {
      setBusy(null)
    }
  }

  const total = shown.accounts.length
  const missed = shown.accounts.filter((a) => a.status !== 'published').length
  const summary = {
    scheduled: { mood: 'idle', text: shown.scheduledAt ? `Scheduled for ${when.format(shown.scheduledAt)}` : 'Scheduled' },
    posting: { mood: 'thinking', text: 'Posting…' },
    published: { mood: 'happy', text: `Posted to ${plural(total, 'account')}` },
    partial: { mood: 'error', text: `${missed} of ${total} didn't go out` },
    unconfirmed: { mood: 'idle', text: 'Not confirmed yet' },
    failed: { mood: 'error', text: total > 1 ? `None of ${total} went out` : "Didn't go out" },
  }[shown.status] as { mood: 'thinking' | 'happy' | 'error' | 'idle'; text: string }
  const single = detail?.media.length === 1 ? detail.media[0] : null
  const download =
    shown.source === 'carousel' && shown.carouselExportId ? `/api/exports/${shown.carouselExportId}/zip` : single ? `/api/media/${single.id}/file?download=1` : null
  const currentSchedule = shown.scheduledAt ? toLocalDateTimeInput(shown.scheduledAt) : ''
  const scheduleDirty = scheduleInput !== '' && scheduleInput !== currentSchedule
  const tz = shown.scheduledAt ? localTimeZoneShort(shown.scheduledAt) : ''

  return (
    <>
      <SheetHeader id="post-title" eyebrow={`${when.format(postTime(shown))} · ${SOURCE_LABEL[shown.source]}`} title={titleOf(shown)} onClose={onClose} />
      <div className="flex-1 px-6 pb-6">
        <ol aria-label="Files in order" className="-mx-6 mt-4 flex gap-3 overflow-x-auto px-6 pb-2">
          {detail?.media.length ? (
            detail.media.map((file, i) => (
              <li key={file.id} className="flex-none text-center text-xs text-zinc-500">
                {file.kind === 'video' ? (
                  <video src={`/api/media/${file.id}/file`} poster={`/api/media/${file.id}/poster`} controls preload="metadata" playsInline aria-label={`File ${i + 1}, a video`} className="h-56 rounded-2xl bg-zinc-900" />
                ) : (
                  <img src={`/api/media/${file.id}/file`} alt={`File ${i + 1}`} className="h-28 w-22 rounded-2xl bg-zinc-100 object-cover sm:h-36 sm:w-28" />
                )}
                {detail.media.length > 1 && <span className="mt-1 block">{String(i + 1).padStart(2, '0')}</span>}
              </li>
            ))
          ) : (
            <li>
              <Thumb post={post} className="h-28 w-22 rounded-2xl sm:h-36 sm:w-28" />
            </li>
          )}
        </ol>

        {shown.caption && (
          <div className="mt-4 rounded-3xl bg-zinc-50 px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-zinc-700">Caption</span>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(shown.caption).then(() => setCopied(true))}
                className="h-8 cursor-pointer rounded-full bg-white px-3 text-sm font-medium text-zinc-900 shadow-soft hover:bg-zinc-100"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="mt-1.5 text-sm/relaxed whitespace-pre-line text-zinc-700">{shown.caption}</p>
          </div>
        )}

        {shown.status === 'scheduled' && (
          <div className="mt-5 rounded-3xl border border-zinc-100 bg-zinc-50 px-5 py-4">
            <Field
              id="sheet-schedule-at"
              label={tz ? `Scheduled for (${tz})` : 'Scheduled for'}
              type="datetime-local"
              value={scheduleInput}
              disabled={busy !== null}
              onChange={(e) => {
                setScheduleInput(e.target.value)
                setScheduleError(null)
              }}
            />
            {scheduleError && (
              <p role="alert" className="mt-1.5 text-xs text-red-700">
                {scheduleError}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {scheduleDirty && (
                <button type="button" disabled={busy !== null} onClick={() => void saveSchedule()} className={buttonClass('primary', 'sm')}>
                  {busy === 'reschedule' ? 'Saving…' : 'Save time'}
                </button>
              )}
              <button type="button" disabled={busy !== null} onClick={() => void releaseNow()} className={buttonClass('secondary', 'sm')}>
                {busy === 'post_now' ? 'Posting…' : 'Post now'}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => void cancelPost()} className={buttonClass('dangerSoft', 'sm')}>
                {busy === 'cancel' ? 'Cancelling…' : 'Cancel post'}
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center gap-3">
          <GlendyMark size={40} mood={summary.mood} />
          <h3 className="font-semibold">{summary.text}</h3>
        </div>
        <ul aria-label="Accounts" className="mt-3 divide-y divide-zinc-100 rounded-3xl border border-zinc-100 shadow-soft">
          {shown.accounts.map((a) => {
            const error = errors[a.accountId] ?? a.errorCode
            const reconnect = error !== null && RECONNECT.has(error)
            return (
              <li key={a.accountId} aria-label={accountName(a)} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
                <span className="relative inline-flex size-9 flex-none">
                  {a.avatarUrl ? <img src={a.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-9 rounded-full bg-zinc-100 object-cover" /> : <span className="size-9 rounded-full bg-brand-100" />}
                  <PlatformBadge platform={a.platform} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {accountName(a)} <span className="font-normal text-zinc-500">· {PLATFORM_LABEL[a.platform]}</span>
                  </p>
                  <p role="status" className={`mt-0.5 text-xs ${a.status === 'failed' || errors[a.accountId] ? 'text-red-700' : STATUS_TONE[a.status]}`}>
                    {error ? ERROR_MESSAGE[error] : STATUS_LABEL[a.status]}
                    {a.status === 'unconfirmed' && ` ${UNCONFIRMED_NOTE}`}
                  </p>
                </div>
                {a.permalink && (
                  <a href={a.permalink} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
                    View post ↗
                  </a>
                )}
                {a.status === 'failed' &&
                  (reconnect ? (
                    <button type="button" onClick={onReconnect} className={buttonClass('secondary', 'sm')}>
                      Reconnect
                    </button>
                  ) : (
                    <button type="button" disabled={busy !== null} onClick={() => void tryAgain(a.accountId)} className={buttonClass('secondary', 'sm')}>
                      {busy === a.accountId ? 'Trying…' : 'Try again'}
                    </button>
                  ))}
              </li>
            )
          })}
        </ul>
      </div>
      <div className="flex flex-none flex-wrap gap-2 border-t border-zinc-100 px-6 py-4">
        <button type="button" disabled={!detail?.media.length} onClick={() => detail && onPostAgain(detail)} className={buttonClass('secondary')}>
          Post again
        </button>
        {post.source === 'carousel' && post.conversionId && post.carouselId && (
          <Link to="/carousels/$conversionId/$carouselId" params={{ conversionId: post.conversionId, carouselId: post.carouselId }} className={buttonClass('secondary')}>
            Open in editor
          </Link>
        )}
        {download && (
          <a href={download} download className={buttonClass('secondary')}>
            Download
          </a>
        )}
      </div>
    </>
  )
}
