// Review comments on the version in the player: a form that pins one to the moment on screen, the threads with the files
// attached to them, those still open on earlier versions, and the prompt that has the creator's agent address them.
import { useId, useState, type RefObject } from 'react'
import { PromptToPaste, WhenConnected } from '#/components/agent-handoff'
import { FileThumb, FileViewer, type ViewerFile } from '#/components/file-viewer'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { buttonClass, CHECKBOX, FormError, TEXTAREA } from '#/components/ui'
import { moment, useVideo } from '#/components/video-player'
import { DeleteDialog, VersionBadge } from '#/components/videos'
import { useI18n } from '#/i18n/react'
import { videoCommentsPrompt } from '#/lib/agent-handoff'
import { fileKind } from '#/lib/file-kind'
import { ago, fileSize } from '#/lib/format'
import { commentFilePath } from '#/lib/videos'
import type { VideoCommentFile, VideoCommentThread } from '#/server/videos/comments'
import { createVideoCommentFn, deleteVideoCommentFn, createVideoCommentReplyFn, setVideoCommentResolvedFn } from '#/server/videos/functions'

export type MomentIn = { versionNumber: number; timeMs: number }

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
  const second = useVideo(player, (video) => (video.error ? null : Math.floor(video.currentTime)), draft.status === 'ready' ? 0 : null)
  const [pinned, setPinned] = useState(true)
  const onScreen = () => (player.current && second !== null ? Math.min(Math.round(player.current.currentTime * 1000), draft.durationMs ?? Infinity) : null)
  const { text, setText, sending, error, submit, ready } = useSend(
    draft.id,
    (body, requestId) => createVideoCommentFn({ data: { draftId: draft.id, body, timeMs: pinned ? onScreen() : null, requestId } }),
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
        {second !== null && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-zinc-700 tabular-nums">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className={CHECKBOX} />
            {t('videos.commentAt', { time: moment(second * 1000) })}
          </label>
        )}
        <button type="submit" disabled={!ready} className={`ms-auto ${buttonClass('primary', 'sm')}`}>
          {t(sending ? 'videos.commenting' : 'videos.comment')}
        </button>
      </div>
    </form>
  )
}

/** The prompt for the creator's agent, while a comment on any version waits for its answer. */
export function AddressWithAi({ videoId, threads, review }: { videoId: string; threads: VideoCommentThread[]; review: boolean }) {
  const { t } = useI18n()
  const heading = useId()
  const [open, setOpen] = useState(false)
  const waiting = threads.filter((thread) => !thread.resolvedAt && (thread.replies.at(-1) ?? thread).agent === null).length
  const prompt = <PromptToPaste label={t('videos.pastePrompt')} prompt={videoCommentsPrompt(videoId)} />
  return (
    <>
      {waiting > 0 && (
        <button type="button" onClick={() => setOpen(true)} className={`w-full ${buttonClass('secondary', 'sm')}`}>
          <GlendyMark size={20} animated={false} />
          {t('comments.address', { count: waiting })}
        </button>
      )}
      {open && (
        <Dialog labelledBy={heading} onClose={() => setOpen(false)}>
          <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight">
            {t('comments.addressTitle')}
          </h2>
          {/* An agent opened the review page, so there is one. */}
          <div className="mt-5 space-y-5">{review ? prompt : <WhenConnected>{prompt}</WhenConnected>}</div>
        </Dialog>
      )}
    </>
  )
}

type ListProps = {
  /** The version in the player. */
  shown: { versionNumber: number; status: string }
  onShow: (at: MomentIn) => void
  onOpenFile: () => void
  now: number
  onChange: () => Promise<void>
}

export function VideoComments({ threads, earlier, ...list }: ListProps & { threads: VideoCommentThread[]; earlier: VideoCommentThread[] }) {
  const { t } = useI18n()
  const heading = useId()
  const earlierHeading = useId()
  const [showResolved, setShowResolved] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const open = threads.filter((thread) => !thread.resolvedAt)
  const resolved = threads.length - open.length
  const listed = showResolved ? threads : open
  const goes = [...threads, ...earlier].flatMap((thread) => (thread.id === deleting ? [thread, ...thread.replies] : thread.replies.filter((reply) => reply.id === deleting)))
  const row = (thread: VideoCommentThread) => <Thread key={thread.id} thread={thread} onDelete={setDeleting} {...list} />

  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} className="sr-only">
        {t('videos.comments')}
      </h2>
      {resolved > 0 && (
        <button type="button" aria-pressed={showResolved} onClick={() => setShowResolved(!showResolved)} className={LINK}>
          {showResolved ? t('videos.hideResolved') : t('videos.showResolved', { count: resolved })}
        </button>
      )}
      {listed.length === 0 ? (
        <p className="text-sm text-zinc-500">{t(resolved > 0 ? 'videos.allResolved' : 'videos.noComments')}</p>
      ) : (
        <ul aria-labelledby={heading} className="grid gap-x-10 @3xl:grid-cols-2">
          {listed.map(row)}
        </ul>
      )}
      {earlier.length > 0 && (
        <>
          <h3 id={earlierHeading} className="mt-6 mb-3 text-sm font-semibold">
            {t('videos.earlier')}
          </h3>
          <ul aria-labelledby={earlierHeading} className="grid gap-x-10 @3xl:grid-cols-2">
            {earlier.map(row)}
          </ul>
        </>
      )}
      {deleting && (
        <DeleteDialog
          title={t('videos.deleteCommentTitle')}
          warning={t(goes.some((comment) => comment.attachments.length > 0) ? 'videos.deleteKeepsFilesWarning' : goes.length > 1 ? 'videos.deleteThreadWarning' : 'videos.deleteCommentWarning')}
          confirm={t('videos.deleteComment')}
          onDelete={() => deleteVideoCommentFn({ data: { commentId: deleting } })}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            await list.onChange()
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

/** Moves the player to a moment, in another version when it isn't in the one shown. */
function Moment({ at, shown, onShow }: { at: MomentIn } & Pick<ListProps, 'shown' | 'onShow'>) {
  const { t } = useI18n()
  const time = moment(at.timeMs)
  const here = at.versionNumber === shown.versionNumber
  if (here && shown.status !== 'ready') return <span className={TIME}>{time}</span>
  return (
    <button
      type="button"
      aria-label={here ? t('videos.showMoment', { time }) : t('videos.showVersionMoment', { number: at.versionNumber, time })}
      onClick={() => onShow(at)}
      className={`cursor-pointer hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-500 ${TIME}`}
    >
      {here ? time : t('videos.versionMoment', { number: at.versionNumber, time })}
    </button>
  )
}

/** The comments an agent was told to address in the version shown. */
export function AddressedComments({ comments, shown, onShow }: { comments: VideoCommentThread[] } & Pick<ListProps, 'shown' | 'onShow'>) {
  const { t } = useI18n()
  const heading = useId()
  return (
    <>
      <h3 id={heading} className="mt-4 text-sm font-medium text-zinc-500">
        {t('videos.addressed', { count: comments.length })}
      </h3>
      <ul aria-labelledby={heading} tabIndex={0} className="mt-2 max-h-64 max-w-2xl space-y-2 overflow-y-auto text-sm focus-visible:outline-2 focus-visible:outline-brand-500">
        {comments.map(({ id, versionNumber, timeMs, body }) => (
          <li key={id} className="flex items-start gap-3">
            {versionNumber !== null && (timeMs !== null ? <Moment at={{ versionNumber, timeMs }} shown={shown} onShow={onShow} /> : <VersionBadge number={versionNumber} />)}
            <p dir="auto" className="min-w-0 flex-1 leading-6 break-words whitespace-pre-wrap text-zinc-700">
              {body}
            </p>
          </li>
        ))}
      </ul>
    </>
  )
}

/** The files attached to a comment. One not here yet has its name only. */
function Attachments({ files, onOpenFile }: { files: VideoCommentFile[] } & Pick<ListProps, 'onOpenFile'>) {
  const { t, locale } = useI18n()
  const toFile = ({ id, fileName: name, contentType, sizeBytes }: VideoCommentFile): ViewerFile => {
    const src = commentFilePath(id)
    return { id, name, kind: fileKind(name, contentType), sizeBytes, src, download: `${src}?download=1`, detail: fileSize(sizeBytes, locale) }
  }
  const [opened, setOpened] = useState<string | null>(null)
  if (files.length === 0) return null
  return (
    <>
      <ul aria-label={t('videos.attachments')} className="mt-2 grid max-w-sm grid-cols-2 gap-2">
        {files.map((asset) => {
          const file = toFile(asset)
          const name = <bdi className="mt-1 block truncate text-xs text-zinc-600">{file.name}</bdi>
          return (
            <li key={file.id} className="min-w-0">
              {asset.status === 'ready' ? (
                <button
                  type="button"
                  aria-label={t('media.open', { name: file.name })}
                  title={file.name}
                  onClick={() => {
                    onOpenFile()
                    setOpened(file.id)
                  }}
                  className="group block w-full cursor-pointer rounded-xl text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  <span className="block aspect-video overflow-hidden rounded-xl transition-opacity group-hover:opacity-85">
                    <FileThumb file={file} />
                  </span>
                  {name}
                </button>
              ) : (
                <>
                  <span className="flex aspect-video items-center justify-center rounded-xl bg-zinc-100 px-2 text-center text-xs text-zinc-600">{t('videos.notUploaded')}</span>
                  {name}
                </>
              )}
            </li>
          )
        })}
      </ul>
      {opened && <FileViewer files={files.filter((asset) => asset.status === 'ready').map(toFile)} id={opened} onGo={setOpened} onClose={() => setOpened(null)} />}
    </>
  )
}

function Thread({ thread, shown, onShow, onOpenFile, now, onChange, onDelete }: ListProps & { thread: VideoCommentThread; onDelete: (commentId: string) => void }) {
  const { t } = useI18n()
  const [replying, setReplying] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { timeMs, versionNumber, resolvedAt } = thread

  async function resolve() {
    setSaving(true)
    setError(null)
    const result = await setVideoCommentResolvedFn({ data: { commentId: thread.id, resolved: !resolvedAt } }).catch(() => null)
    if (result?.ok) await onChange()
    else setError(t('videos.saveFailed'))
    setSaving(false)
  }

  return (
    <li className="border-t border-zinc-100 py-3">
      <div className="flex items-start gap-3">
        {versionNumber !== null &&
          (timeMs !== null ? <Moment at={{ versionNumber, timeMs }} shown={shown} onShow={onShow} /> : versionNumber !== shown.versionNumber && <VersionBadge number={versionNumber} />)}
        <Words comment={thread} now={now} resolved={resolvedAt !== null} />
      </div>
      <Attachments files={thread.attachments} onOpenFile={onOpenFile} />
      {thread.replies.length > 0 && (
        <ul className="mt-3 space-y-3 border-s-2 border-zinc-100 ps-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              <Words comment={reply} now={now} />
              {reply.moment && (
                <p className="mt-1.5">
                  <Moment at={reply.moment} shown={shown} onShow={onShow} />
                </p>
              )}
              <Attachments files={reply.attachments} onOpenFile={onOpenFile} />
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
