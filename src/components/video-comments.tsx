// Review comments on the version in the player: a form that pins one to the moment on screen, and the threads.
import { useEffect, useId, useState, type RefObject } from 'react'
import { buttonClass, CHECKBOX, FormError, TEXTAREA } from '#/components/ui'
import { DeleteDialog } from '#/components/videos'
import { useI18n } from '#/i18n/react'
import { ago, clock } from '#/lib/format'
import type { VideoCommentThread } from '#/server/videos/comments'
import { createVideoCommentFn, deleteVideoCommentFn, createVideoCommentReplyFn, setVideoCommentResolvedFn } from '#/server/videos/functions'

/** "0:04" from 4.0 to 4.99 seconds, as the player's own clock counts. */
const moment = (ms: number) => clock(Math.floor(ms / 1000) * 1000)

/** Text not posted yet, by the draft or thread it's for: a finished upload shows the new version in place of its form. */
const unsent = new Map<string, string>()

/** Sends text once: a retry after a lost answer has the same `requestId`, and the text stays until it is saved. */
function useSend(to: string, send: (body: string, requestId: string) => Promise<{ ok: boolean }>, onSaved: () => Promise<void>) {
  const { t } = useI18n()
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [text, showText] = useState(() => unsent.get(to) ?? '')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  function setText(value: string) {
    showText(value)
    unsent.set(to, value)
  }
  async function submit() {
    setSending(true)
    setError(null)
    const result = await send(text, requestId).catch(() => null)
    if (result?.ok) {
      setText('')
      setRequestId(crypto.randomUUID())
      await onSaved()
    } else setError(t('videos.commentFailed'))
    setSending(false)
  }
  return { text, setText, sending, error, submit, ready: text.trim() !== '' && !sending }
}

export function CommentForm({ draft, player, onSaved }: { draft: { id: string; status: string; durationMs: number | null }; player: RefObject<HTMLVideoElement | null>; onSaved: () => Promise<void> }) {
  const { t } = useI18n()
  // Null while the file isn't here, or once the browser can't play it: there is no moment on screen to pin to.
  const [now, setNow] = useState<number | null>(draft.status === 'ready' ? 0 : null)
  const [pinned, setPinned] = useState(true)
  useEffect(() => {
    const video = player.current
    if (!video) return
    const update = () => setNow(Math.min(Math.round(video.currentTime * 1000), draft.durationMs ?? Infinity))
    const broken = () => setNow(null)
    video.addEventListener('timeupdate', update)
    video.addEventListener('seeking', update)
    video.addEventListener('error', broken)
    return () => {
      video.removeEventListener('timeupdate', update)
      video.removeEventListener('seeking', update)
      video.removeEventListener('error', broken)
    }
  }, [player, draft.durationMs])
  const { text, setText, sending, error, submit, ready } = useSend(
    draft.id,
    (body, requestId) => createVideoCommentFn({ data: { draftId: draft.id, body, timeMs: pinned ? now : null, requestId } }),
    () => {
      setPinned(true)
      return onSaved()
    },
  )

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <textarea
        name="comment"
        dir="auto"
        rows={2}
        maxLength={5000}
        aria-label={t('videos.addComment')}
        placeholder={t('videos.addComment')}
        value={text}
        // The moment being written about stays on screen.
        onFocus={() => player.current?.pause()}
        onChange={(e) => setText(e.target.value)}
        className={TEXTAREA}
      />
      <FormError message={error} />
      <div className="flex min-h-11 items-center gap-4">
        {now !== null && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-zinc-700 tabular-nums">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className={CHECKBOX} />
            {t('videos.commentAt', { time: moment(now) })}
          </label>
        )}
        <button type="submit" disabled={!ready} className={`ms-auto ${buttonClass('primary', 'sm')}`}>
          {t(sending ? 'videos.commenting' : 'videos.comment')}
        </button>
      </div>
    </form>
  )
}

export function VideoComments({ threads, onShow, now, onChange }: { threads: VideoCommentThread[]; onShow?: (ms: number) => void; now: number; onChange: () => Promise<void> }) {
  const { t } = useI18n()
  const heading = useId()
  const [showResolved, setShowResolved] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const open = threads.filter((thread) => !thread.resolvedAt)
  const resolved = threads.length - open.length
  const listed = showResolved ? threads : open

  return (
    <section aria-labelledby={heading}>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h3 id={heading} className="text-sm font-semibold">
          {t('videos.comments')}
        </h3>
        {resolved > 0 && (
          <button type="button" aria-pressed={showResolved} onClick={() => setShowResolved(!showResolved)} className={LINK}>
            {showResolved ? t('videos.hideResolved') : t('videos.showResolved', { count: resolved })}
          </button>
        )}
      </div>
      {listed.length === 0 ? (
        <p className="text-sm text-zinc-500">{t(resolved > 0 ? 'videos.allResolved' : 'videos.noComments')}</p>
      ) : (
        <ul aria-labelledby={heading} className="divide-y divide-zinc-100 lg:max-h-[36rem] lg:overflow-y-auto">
          {listed.map((thread) => (
            <Thread key={thread.id} thread={thread} onShow={onShow} now={now} onChange={onChange} onDelete={setDeleting} />
          ))}
        </ul>
      )}
      {deleting && (
        <DeleteDialog
          title={t('videos.deleteCommentTitle')}
          warning={t(threads.some((thread) => thread.id === deleting && thread.replies.length > 0) ? 'videos.deleteThreadWarning' : 'videos.deleteCommentWarning')}
          confirm={t('videos.deleteComment')}
          onDelete={() => deleteVideoCommentFn({ data: { commentId: deleting } })}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            await onChange()
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}

const LINK =
  'inline-flex min-h-11 cursor-pointer items-center rounded-full text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9'

const TIME = 'inline-flex min-h-6 flex-none items-center rounded-full bg-brand-50 px-2.5 text-xs font-semibold text-brand-700 tabular-nums'

function Thread({ thread, onShow, now, onChange, onDelete }: { thread: VideoCommentThread; onShow?: (ms: number) => void; now: number; onChange: () => Promise<void>; onDelete: (commentId: string) => void }) {
  const { t } = useI18n()
  const [replying, setReplying] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { timeMs, resolvedAt } = thread

  async function resolve() {
    setSaving(true)
    setError(null)
    const result = await setVideoCommentResolvedFn({ data: { commentId: thread.id, resolved: !resolvedAt } }).catch(() => null)
    if (result?.ok) await onChange()
    else setError(t('videos.saveFailed'))
    setSaving(false)
  }

  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        {timeMs !== null &&
          (onShow ? (
            <button type="button" aria-label={t('videos.showMoment', { time: moment(timeMs) })} onClick={() => onShow(timeMs)} className={`cursor-pointer hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-500 ${TIME}`}>
              {moment(timeMs)}
            </button>
          ) : (
            <span className={TIME}>{moment(timeMs)}</span>
          ))}
        <Words comment={thread} now={now} resolved={resolvedAt !== null} />
      </div>
      {thread.replies.length > 0 && (
        <ul className="mt-3 space-y-3 border-s-2 border-zinc-100 ps-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              <Words comment={reply} now={now} />
              <button type="button" aria-label={t('videos.deleteReply')} onClick={() => onDelete(reply.id)} className={LINK}>
                {t('common.delete')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <FormError message={error} />
      <div className="flex gap-4">
        <button type="button" aria-expanded={replying} onClick={() => setReplying(!replying)} className={LINK}>
          {t('videos.reply')}
        </button>
        <button type="button" disabled={saving} onClick={() => void resolve()} className={LINK}>
          {t(resolvedAt ? 'videos.reopen' : 'videos.resolve')}
        </button>
        <button type="button" aria-label={t('videos.deleteComment')} onClick={() => onDelete(thread.id)} className={LINK}>
          {t('common.delete')}
        </button>
      </div>
      {replying && (
        <ReplyForm
          commentId={thread.id}
          onSaved={async () => {
            await onChange()
            setReplying(false)
          }}
        />
      )}
    </li>
  )
}

function Words({ comment, now, resolved }: { comment: { body: string; agent: string | null; createdAt: Date }; now: number; resolved?: boolean }) {
  const { t, locale } = useI18n()
  return (
    <div className="min-w-0 flex-1 text-sm">
      <p className="flex flex-wrap gap-x-2 leading-6 text-zinc-500">
        <bdi className="font-medium text-zinc-900">{comment.agent ?? t('videos.you')}</bdi>
        {ago(comment.createdAt, locale, now)}
        {resolved && <span className="text-green-700">{t('videos.resolved')}</span>}
      </p>
      <p dir="auto" className="break-words whitespace-pre-wrap text-zinc-700">
        {comment.body}
      </p>
    </div>
  )
}

function ReplyForm({ commentId, onSaved }: { commentId: string; onSaved: () => Promise<void> }) {
  const { t } = useI18n()
  const { text, setText, sending, error, submit, ready } = useSend(commentId, (body, requestId) => createVideoCommentReplyFn({ data: { commentId, body, requestId } }), onSaved)
  return (
    <form
      className="mt-1 space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <textarea name="reply" dir="auto" rows={2} maxLength={5000} autoFocus aria-label={t('videos.yourReply')} value={text} onChange={(e) => setText(e.target.value)} className={TEXTAREA} />
      <FormError message={error} />
      <button type="submit" disabled={!ready} className={buttonClass('primary', 'sm')}>
        {t(sending ? 'videos.replying' : 'videos.sendReply')}
      </button>
    </form>
  )
}
