// A post's sheet: its files, its caption, and one row per account with what happened there, Try again and Reconnect.
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { localTimeZoneShort, postTime, toLocalDateTimeInput } from '#/lib/calendar'
import type { PublishError } from '#/lib/publish'
import { noticesFor } from '#/lib/publish-rules'
import type { PostDetail, PostView } from '#/server/publish/posts'
import { cancelScheduledPostFn, getPublishPost, publishScheduledNow, rescheduleScheduledPost, retryPost } from '#/server/publish/functions'
import { FileThumb, FileViewer } from '../file-viewer'
import { GlendyMark } from '../glendy-mark'
import { PlatformBadge } from '../platform-badge'
import { ERROR_MESSAGE, PLATFORM_LABEL, STATUS_LABEL, STATUS_TONE, UNCONFIRMED_NOTE, isLive } from '../publish'
import { PostNotices } from '../publish-notice'
import { Sheet, SheetHeader } from '../sheet'
import { buttonClass, Field } from '../ui'
import { SOURCE_LABEL, Thumb, accountName, titleOf } from './views'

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
  const { t, locale } = useI18n()
  const when = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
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
  const [scheduleError, setScheduleError] = useState<PlainKey | null>(null)
  const [copied, setCopied] = useState(false)
  const [opened, setOpened] = useState<string | null>(null)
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
      setScheduleError('publishing.sheetPastTime')
      return
    }
    setBusy('reschedule')
    setScheduleError(null)
    try {
      const result = await reschedule({ data: { postId: post.id, scheduledAt: next } }).catch(() => null)
      if (!result) return setScheduleError('publishing.sheetUpdateFailed')
      if (!result.ok) {
        if (result.error === 'invalid_schedule') return setScheduleError('publishing.sheetPastTime')
        if (result.error === 'already_started') setScheduleError('publishing.sheetAlreadyStarted')
        else setScheduleError('publishing.sheetGone')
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
      if (!result) return setScheduleError('publishing.sheetStartFailed')
      if (!result.ok) {
        setScheduleError(result.error === 'already_started' ? 'publishing.sheetAlreadyStarted' : 'publishing.sheetGone')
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
      if (!result) return setScheduleError('publishing.sheetCancelFailed')
      if (!result.ok) {
        setScheduleError(result.error === 'already_started' ? 'publishing.sheetAlreadyStarted' : 'publishing.sheetGone')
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

  const files = (detail?.media ?? []).map(({ id, kind, sizeBytes }, i) => {
    const src = `/api/media/${id}/file`
    const name = t(kind === 'video' ? 'publishing.sheetFileVideo' : 'publishing.sheetFile', { number: i + 1 })
    return { id, name, kind, sizeBytes, src, poster: kind === 'video' ? `/api/media/${id}/poster` : undefined, download: `${src}?download=1` }
  })
  const total = shown.accounts.length
  const missed = shown.accounts.filter((a) => a.status !== 'published').length
  const summary = {
    scheduled: { mood: 'idle', text: shown.scheduledAt ? t('publishing.sheetScheduledFor', { when: when.format(shown.scheduledAt) }) : t('publishing.statusScheduled') },
    posting: { mood: 'thinking', text: t('publishing.posting') },
    published: { mood: 'happy', text: t('publishing.sheetPostedTo', { count: total }) },
    partial: { mood: 'error', text: t('publishing.sheetSomeMissed', { count: missed, total }) },
    unconfirmed: { mood: 'idle', text: t('publishing.sheetNotConfirmed') },
    failed: { mood: 'error', text: total > 1 ? t('publishing.sheetNoneOf', { total }) : t('publishing.sheetDidNotGoOut') },
  }[shown.status] as { mood: 'thinking' | 'happy' | 'error' | 'idle'; text: string }
  const single = detail?.media.length === 1 ? detail.media[0] : null
  const download =
    shown.source === 'carousel' && shown.carouselExportId ? `/api/exports/${shown.carouselExportId}/zip` : single ? `/api/media/${single.id}/file?download=1` : null
  const currentSchedule = shown.scheduledAt ? toLocalDateTimeInput(shown.scheduledAt) : ''
  const scheduleDirty = scheduleInput !== '' && scheduleInput !== currentSchedule
  const tz = shown.scheduledAt ? localTimeZoneShort(shown.scheduledAt, locale) : ''

  return (
    <>
      <SheetHeader id="post-title" eyebrow={<><bdi>{when.format(postTime(shown))}</bdi> · {t(SOURCE_LABEL[shown.source])}</>} title={titleOf(t, shown)} onClose={onClose} />
      <div className="flex-1 px-6 pb-6">
        <ol aria-label={t('publishing.sheetFiles')} className="-mx-6 mt-4 flex gap-3 overflow-x-auto px-6 pb-2">
          {files.length ? (
            files.map((file, i) => (
              <li key={file.id} className="flex-none text-center text-xs text-zinc-500">
                <button type="button" aria-label={t('media.open', { name: file.name })} onClick={() => setOpened(file.id)} className="relative block h-28 w-22 cursor-pointer overflow-hidden rounded-2xl transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-brand-500 sm:h-36 sm:w-28">
                  <FileThumb file={file} />
                  {file.kind === 'video' && (
                    <span className="absolute inset-0 m-auto grid size-10 place-items-center rounded-full bg-black/60 text-white">
                      <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-current">
                        <path d="M8 5v14l11-7Z" />
                      </svg>
                    </span>
                  )}
                </button>
                {files.length > 1 && <span className="mt-1 block">{String(i + 1).padStart(2, '0')}</span>}
              </li>
            ))
          ) : (
            <li>
              <Thumb post={post} className="h-28 w-22 rounded-2xl sm:h-36 sm:w-28" />
            </li>
          )}
        </ol>
        {opened && <FileViewer files={files} id={opened} onGo={setOpened} onClose={() => setOpened(null)} />}

        {shown.caption && (
          <div className="mt-4 rounded-3xl bg-zinc-50 px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-zinc-700">{t('publishing.caption')}</span>
              <button
                type="button"
                onClick={() => void navigator.clipboard.writeText(shown.caption).then(() => setCopied(true))}
                className="h-8 cursor-pointer rounded-full bg-white px-3 text-sm font-medium text-zinc-900 shadow-soft hover:bg-zinc-100"
              >
                {t(copied ? 'common.copied' : 'common.copy')}
              </button>
            </div>
            <p dir="auto" className="mt-1.5 text-sm/relaxed whitespace-pre-line text-zinc-700">{shown.caption}</p>
          </div>
        )}

        {shown.status === 'scheduled' && (
          <PostNotices notices={[...new Set(shown.accounts.flatMap((a) => noticesFor(a.platform, a.format)))]}>
            {download && (
              <a href={download} download className={buttonClass('secondary', 'sm')}>
                {t('editorPanels.shareDownloadInstead')}
              </a>
            )}
          </PostNotices>
        )}
        {shown.status === 'scheduled' && (
          <div className="mt-5 rounded-3xl border border-zinc-100 bg-zinc-50 px-5 py-4">
            <Field
              id="sheet-schedule-at"
              label={tz ? t('publishing.sheetScheduleLabelZone', { zone: tz }) : t('publishing.sheetScheduleLabel')}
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
                {t(scheduleError)}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {scheduleDirty && (
                <button type="button" disabled={busy !== null} onClick={() => void saveSchedule()} className={buttonClass('primary', 'sm')}>
                  {t(busy === 'reschedule' ? 'common.saving' : 'publishing.sheetSaveTime')}
                </button>
              )}
              <button type="button" disabled={busy !== null} onClick={() => void releaseNow()} className={buttonClass('secondary', 'sm')}>
                {t(busy === 'post_now' ? 'publishing.posting' : 'publishing.postNow')}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => void cancelPost()} className={buttonClass('dangerSoft', 'sm')}>
                {t(busy === 'cancel' ? 'publishing.sheetCancelling' : 'publishing.sheetCancelPost')}
              </button>
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center gap-3">
          <GlendyMark size={40} mood={summary.mood} />
          <h3 className="font-semibold">{summary.text}</h3>
        </div>
        <ul aria-label={t('publishing.sheetAccounts')} className="mt-3 divide-y divide-zinc-100 rounded-3xl border border-zinc-100 shadow-soft">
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
                    <bdi>{accountName(a)}</bdi> <span className="font-normal text-zinc-500">· {PLATFORM_LABEL[a.platform]}</span>
                  </p>
                  <p role="status" className={`mt-0.5 text-xs ${a.status === 'failed' || errors[a.accountId] ? 'text-red-700' : STATUS_TONE[a.status]}`}>
                    {t(error ? ERROR_MESSAGE[error] : STATUS_LABEL[a.status])}
                    {a.status === 'unconfirmed' && ` ${t(UNCONFIRMED_NOTE)}`}
                  </p>
                </div>
                {a.permalink && (
                  <a href={a.permalink} target="_blank" rel="noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
                    {t('publishing.viewPost')}
                  </a>
                )}
                {a.status === 'failed' &&
                  (reconnect ? (
                    <button type="button" onClick={onReconnect} className={buttonClass('secondary', 'sm')}>
                      {t('publishing.reconnect')}
                    </button>
                  ) : (
                    <button type="button" disabled={busy !== null} onClick={() => void tryAgain(a.accountId)} className={buttonClass('secondary', 'sm')}>
                      {t(busy === a.accountId ? 'publishing.sheetTrying' : 'common.retry')}
                    </button>
                  ))}
              </li>
            )
          })}
        </ul>
      </div>
      <div className="flex flex-none flex-wrap gap-2 border-t border-zinc-100 px-6 py-4">
        <button type="button" disabled={!detail?.media.length} onClick={() => detail && onPostAgain(detail)} className={buttonClass('secondary')}>
          {t('publishing.sheetPostAgain')}
        </button>
        {post.source === 'carousel' && post.conversionId && post.carouselId && (
          <Link to="/carousels/$conversionId/$carouselId" params={{ conversionId: post.conversionId, carouselId: post.carouselId }} className={buttonClass('secondary')}>
            {t('publishing.sheetOpenEditor')}
          </Link>
        )}
        {download && (
          <a href={download} download className={buttonClass('secondary')}>
            {t('publishing.sheetDownload')}
          </a>
        )}
      </div>
    </>
  )
}
