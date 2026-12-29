// Review comments on the version in the player: a form that pins one to the moment on screen, the threads with the files
// attached to them, those still open on earlier versions, and the prompt that has the creator's agent address them.
import { useEffect, useEffectEvent, useId, useRef, useState, type RefObject } from 'react'
import { PromptToPaste, WhenConnected } from '#/components/agent-handoff'
import { FileThumb, FileViewer, type ViewerFile } from '#/components/file-viewer'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { buttonClass, CHECKBOX, FormError, Picker, TEXTAREA } from '#/components/ui'
import { moment, useVideo } from '#/components/video-player'
import { DeleteDialog, VersionBadge } from '#/components/videos'
import { useI18n } from '#/i18n/react'
import { videoCommentsPrompt } from '#/lib/agent-handoff'
import { fileKind } from '#/lib/file-kind'
import { ago, fileSize } from '#/lib/format'
import { commentFilePath } from '#/lib/videos'
import type { SharedCommentThread, VideoCommentFile, VideoCommentThread } from '#/server/videos/comments'
import { createVideoCommentFn, deleteVideoCommentFn, createVideoCommentReplyFn, setVideoCommentResolvedFn } from '#/server/videos/functions'

export type MomentIn = { versionNumber: number; timeMs: number }

/** Moves the player to a moment. `onVersion` opens the version it is in first, when another one is `shown`. */
export function useShowMoment(playerRef: RefObject<HTMLVideoElement | null>, shown: number | undefined, onVersion: (versionNumber: number) => void) {
  const next = useRef<MomentIn | null>(null)
  function show(ms: number) {
    if (!playerRef.current) return
    playerRef.current.pause()
    playerRef.current.currentTime = ms / 1000
    playerRef.current.scrollIntoView({ block: 'nearest' })
  }
  const arrived = useEffectEvent((version: number | undefined) => {
    if (next.current?.versionNumber === version && next.current) show(next.current.timeMs)
    next.current = null
  })
  useEffect(() => arrived(shown), [shown])
  return (at: MomentIn) => {
    if (at.versionNumber === shown) return show(at.timeMs)
    next.current = at
    onVersion(at.versionNumber)
  }
}

/** Who can see what is being written: the team, until its author chooses everyone. */
function Audience({ teamOnly, onChange }: { teamOnly: boolean; onChange: (teamOnly: boolean) => void }) {
  const { t } = useI18n()
  return (
    <Picker
      label={t('videos.whoSees')}
      hideLabel
      compact
      value={teamOnly ? 'team' : 'everyone'}
      options={[
        { value: 'team', label: t('videos.teamOnly') },
        { value: 'everyone', label: t('videos.everyone'), detail: t('videos.everyoneDetail') },
      ]}
      onChange={(value) => onChange(value === 'team')}
    />
  )
}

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

/** `shared`: people outside the team can open the link, so the author chooses who sees it. */
export function CommentForm({ draft, player, shared, onSaved }: { draft: { id: string; status: string; durationMs: number | null }; player: RefObject<HTMLVideoElement | null>; shared: boolean; onSaved: () => Promise<void> }) {
  const { t } = useI18n()
  // Null while the file isn't here, or once the browser can't play it: there is no moment on screen to pin to.
  const second = useVideo(player, (video) => (video.error ? null : Math.floor(video.currentTime)), draft.status === 'ready' ? 0 : null)
  const [pinned, setPinned] = useState(true)
  const [teamOnly, setTeamOnly] = useState(true)
  const onScreen = () => (player.current && second !== null ? Math.min(Math.round(player.current.currentTime * 1000), draft.durationMs ?? Infinity) : null)
  const { text, setText, sending, error, submit, ready } = useSend(
    draft.id,
    (body, requestId) => createVideoCommentFn({ data: { draftId: draft.id, body, timeMs: pinned ? onScreen() : null, teamOnly: !shared || teamOnly, requestId } }),
    () => {
      setPinned(true)
      setTeamOnly(true)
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
      <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
        {second !== null && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-zinc-700 tabular-nums">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className={CHECKBOX} />
            {t('videos.commentAt', { time: moment(second * 1000) })}
          </label>
        )}
        {/* A line of their own, from its start, so that the menu has room. */}
        <div className={shared ? 'flex w-full items-center justify-between gap-2' : 'ms-auto'}>
          {shared && <Audience teamOnly={teamOnly} onChange={setTeamOnly} />}
          <button type="submit" disabled={!ready} className={buttonClass('primary', 'sm')}>
            {t(sending ? 'videos.commenting' : 'videos.comment')}
          </button>
        </div>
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
  /** People outside the team can open the link, so what they don't see says so. */
  shared: boolean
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

/** Moves the player to a moment, in another version when it isn't in the one shown. Without `onShow` it only says which. */
function Moment({ at, shown, onShow }: { at: MomentIn; onShow?: ListProps['onShow'] } & Pick<ListProps, 'shown'>) {
  const { t } = useI18n()
  const time = moment(at.timeMs)
  const here = at.versionNumber === shown.versionNumber
  const words = here ? time : t('videos.versionMoment', { number: at.versionNumber, time })
  if (!onShow || (here && shown.status !== 'ready')) return <span className={TIME}>{words}</span>
  return (
    <button
      type="button"
      aria-label={here ? t('videos.showMoment', { time }) : t('videos.showVersionMoment', { number: at.versionNumber, time })}
      onClick={() => onShow(at)}
      className={`cursor-pointer hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-500 ${TIME}`}
    >
      {words}
    </button>
  )
}

/** Where a thread is: its moment, or the version it is about when that isn't the one shown. */
function Place({ at: { versionNumber, timeMs }, shown, onShow }: { at: { versionNumber: number; timeMs: number | null }; onShow?: ListProps['onShow'] } & Pick<ListProps, 'shown'>) {
  if (timeMs !== null) return <Moment at={{ versionNumber, timeMs }} shown={shown} onShow={onShow} />
  return versionNumber === shown.versionNumber ? null : <VersionBadge number={versionNumber} />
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

function Thread({ thread, shown, onShow, onOpenFile, now, shared, onChange, onDelete }: ListProps & { thread: VideoCommentThread; onDelete: (commentId: string) => void }) {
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
        {versionNumber !== null && <Place at={{ versionNumber, timeMs }} shown={shown} onShow={onShow} />}
        <Words comment={thread} now={now} resolved={resolvedAt !== null} teamOnly={shared && thread.teamOnly} />
      </div>
      <Attachments files={thread.attachments} onOpenFile={onOpenFile} />
      {thread.replies.length > 0 && (
        <ul className="mt-3 space-y-3 border-s-2 border-zinc-100 ps-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              <Words comment={reply} now={now} teamOnly={shared && reply.teamOnly && !thread.teamOnly} />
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
          shared={shared && !thread.teamOnly}
          onSaved={async () => {
            await onChange()
            setReplying(false)
          }}
        />
      )}
    </li>
  )
}

const LABEL = 'rounded-full bg-zinc-100 px-2 text-xs/6 font-medium text-zinc-700'

type Written = { body: string; agent?: string | null; author: { name: string | null; you: boolean; guest: boolean }; createdAt: Date }

function Words({ comment, now, resolved, teamOnly }: { comment: Written; now: number; resolved?: boolean; teamOnly?: boolean }) {
  const { t, locale } = useI18n()
  const { agent, author } = comment
  return (
    <div className="min-w-0 flex-1 text-sm">
      <p className="flex flex-wrap gap-x-2 leading-6 text-zinc-500">
        <bdi className="font-medium text-zinc-900">{agent ?? (author.you ? t('videos.you') : (author.name ?? t(author.guest ? 'videos.guest' : 'videos.teamMember')))}</bdi>
        {ago(comment.createdAt, locale, now)}
        {author.guest && !author.you && author.name && <span className={LABEL}>{t('videos.guest')}</span>}
        {teamOnly && <span className={LABEL}>{t('videos.teamOnly')}</span>}
        {resolved && <span className="text-green-700">{t('videos.resolved')}</span>}
      </p>
      <p dir="auto" className="break-words whitespace-pre-wrap text-zinc-700">
        {comment.body}
      </p>
    </div>
  )
}

/** `shared`: people outside the team see the thread, so the author chooses whether they see the reply. */
function ReplyForm({ commentId, shared, onSaved }: { commentId: string; shared: boolean; onSaved: () => Promise<void> }) {
  const { t } = useI18n()
  const [teamOnly, setTeamOnly] = useState(true)
  const { text, setText, sending, error, submit, ready } = useSend(commentId, (body, requestId) => createVideoCommentReplyFn({ data: { commentId, body, teamOnly: !shared || teamOnly, requestId } }), onSaved)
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
      <div className="flex items-center gap-2">
        {shared && <Audience teamOnly={teamOnly} onChange={setTeamOnly} />}
        <button type="submit" disabled={!ready} className={buttonClass('primary', 'sm')}>
          {t(sending ? 'videos.replying' : 'videos.sendReply')}
        </button>
      </div>
    </form>
  )
}

/** What everyone who can open the link sees, for them. `versions` are those it shows: a time in another one goes nowhere. */
export function SharedComments({ threads, versions, shown, now, onShow }: { threads: SharedCommentThread[]; versions: number[] } & Pick<ListProps, 'shown' | 'now' | 'onShow'>) {
  const { t } = useI18n()
  const heading = useId()
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} className="mb-3 text-lg font-semibold tracking-tight">
        {t('videos.comments')}
      </h2>
      <ul aria-labelledby={heading}>
        {threads.map((thread) => (
          <li key={thread.id} className="border-t border-zinc-100 py-3">
            <div className="flex items-start gap-3">
              <Place at={thread} shown={shown} onShow={versions.includes(thread.versionNumber) ? onShow : undefined} />
              <Words comment={thread} now={now} resolved={thread.resolvedAt !== null} />
            </div>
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
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
