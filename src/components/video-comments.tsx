// Review comments on the version in the player: a form that pins one to the moment on screen, the threads with the files
// attached to them, those still open on earlier versions, and the prompt that has the creator's agent address them.
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { PromptToPaste, WhenConnected } from '#/components/agent-handoff'
import { FileThumb, FileViewer, type ViewerFile } from '#/components/file-viewer'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { buttonClass, CHECKBOX, FormError, Picker, TEXTAREA } from '#/components/ui'
import { moment, useVideo } from '#/components/video-player'
import { DeleteDialog, VersionBadge } from '#/components/videos'
import { ReplyProof, waitingIn, type Waiting, type WaitingReplies } from '#/components/waiting-replies'
import { useI18n } from '#/i18n/react'
import { videoCommentsPrompt } from '#/lib/agent-handoff'
import { fileKind } from '#/lib/file-kind'
import { ago, fileSize } from '#/lib/format'
import { commentFilePath } from '#/lib/videos'
import type { VideoCommentFile, VideoCommentThread } from '#/server/videos/comments'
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

/** Who can see what is being written. */
function Audience({ teamOnly, emailsGuests = false, onChange }: { teamOnly: boolean; emailsGuests?: boolean; onChange: (teamOnly: boolean) => void }) {
  const { t } = useI18n()
  return (
    <Picker
      label={t('videos.whoSees')}
      hideLabel
      compact
      value={teamOnly ? 'team' : 'everyone'}
      options={[
        { value: 'team', label: t('videos.teamOnly') },
        { value: 'everyone', label: t('videos.everyone'), detail: t(emailsGuests ? 'videos.everyoneEmailsGuests' : 'videos.everyoneDetail') },
      ]}
      onChange={(value) => onChange(value === 'team')}
    />
  )
}

/** What isn't posted yet, by the draft or thread it's for: a finished upload shows the new version in place of its form. */
const unsent = new Map<string, { text: string; requestId: string; teamOnly?: boolean }>()

/** What came of sending it. Without a `message` it says to check the connection, and with null it says nothing. */
export type Sent = { ok: boolean; message?: string | null }

/**
 * Sends text once: a retry after a lost answer has the same `requestId`, also from a form opened again, and the text stays
 * until it is saved. Other words get another id, because the server puts what comes with the same one in place of the first.
 */
function useSend(to: string, send: (body: string, requestId: string) => Promise<Sent>, onSaved: () => Promise<void>) {
  const { t } = useI18n()
  const [requestId, setRequestId] = useState(() => unsent.get(to)?.requestId ?? crypto.randomUUID())
  const [text, showText] = useState(() => unsent.get(to)?.text ?? '')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  function setText(value: string, teamOnly?: boolean) {
    const requestId = crypto.randomUUID()
    setRequestId(requestId)
    showText(value)
    if (value.trim()) unsent.set(to, { text: value, requestId, teamOnly })
    else unsent.delete(to)
  }
  async function submit() {
    setSending(true)
    setError(null)
    const result = await send(text, requestId).catch(() => null)
    if (result?.ok) {
      showText('')
      // Unless the form was opened again meanwhile, for other words.
      if (unsent.get(to)?.requestId === requestId) unsent.delete(to)
      setRequestId(crypto.randomUUID())
      await onSaved()
    } else setError(result?.message === undefined ? t('videos.commentFailed') : result.message)
    setSending(false)
  }
  return { text, setText, sending, error, submit, ready: text.trim() !== '' && !sending }
}

type NewComment = { draftId: string; body: string; timeMs: number | null; teamOnly: boolean; requestId: string }

/** `shared`: people outside the team can open the link, so the author chooses who sees it. */
export function CommentForm({
  draft,
  player,
  shared,
  busy = false,
  send = (data) => createVideoCommentFn({ data }),
  onSaved,
}: {
  draft: { id: string; status: string; durationMs: number | null }
  player: RefObject<HTMLVideoElement | null>
  shared: boolean
  /** Something else is being sent, and this has to wait. */
  busy?: boolean
  send?: (comment: NewComment) => Promise<Sent>
  onSaved: () => Promise<void>
}) {
  const { t } = useI18n()
  // Null while the file isn't here, or once the browser can't play it: there is no moment on screen to pin to.
  const second = useVideo(player, (video) => (video.error ? null : Math.floor(video.currentTime)), draft.status === 'ready' ? 0 : null)
  const [pinned, setPinned] = useState(true)
  const [teamOnly, setTeamOnly] = useState(true)
  const onScreen = () => (player.current && second !== null ? Math.min(Math.round(player.current.currentTime * 1000), draft.durationMs ?? Infinity) : null)
  const { text, setText, sending, error, submit, ready } = useSend(
    draft.id,
    (body, requestId) => send({ draftId: draft.id, body, timeMs: pinned ? onScreen() : null, teamOnly: !shared || teamOnly, requestId }),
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
        readOnly={sending}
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
          <button type="submit" disabled={!ready || busy} className={buttonClass('primary', 'sm')}>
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
  /** Null on the review page, where nobody can send: the agent has its key. */
  replies: WaitingReplies | null
  /** Opens the window that changes a reply or new comment that waits. */
  onEdit: (commentId: string) => void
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
  const discards = goes[0]?.unsent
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
          title={t(discards ? 'videos.discardDraftTitle' : 'videos.deleteCommentTitle')}
          warning={t(discards && goes.length === 1 ? 'videos.discardWarning' : goes.some((comment) => comment.attachments.length > 0) ? 'videos.deleteKeepsFilesWarning' : goes.length > 1 ? 'videos.deleteThreadWarning' : 'videos.deleteCommentWarning')}
          confirm={t(discards ? 'videos.discard' : 'videos.deleteComment')}
          onDelete={async () => {
            const result = await deleteVideoCommentFn({ data: { commentId: deleting, onlyUnsent: discards } })
            return !result.ok && result.error === 'not_waiting' ? t('videos.commentAlreadySent') : result
          }}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            await list.onChange()
            for (const { id } of goes) list.replies?.setWords(id)
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}

export const LINK =
  'inline-flex min-h-11 cursor-pointer items-center rounded-full text-sm font-medium text-zinc-600 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9'

const TIME = 'inline-flex min-h-6 flex-none items-center rounded-full bg-brand-50 px-2.5 text-xs font-semibold text-brand-700 tabular-nums'

/** Moves the player to a moment, in another version when it isn't in the one shown. Without `onShow` it only says which. */
export function Moment({ at, shown, onShow }: { at: MomentIn; onShow?: ListProps['onShow'] } & Pick<ListProps, 'shown'>) {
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
export function Place({ at: { versionNumber, timeMs }, shown, onShow }: { at: { versionNumber: number; timeMs: number | null }; onShow?: ListProps['onShow'] } & Pick<ListProps, 'shown'>) {
  if (timeMs !== null) return <Moment at={{ versionNumber, timeMs }} shown={shown} onShow={onShow} />
  return versionNumber === shown.versionNumber ? null : <VersionBadge number={versionNumber} />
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
            {versionNumber !== null && <Place at={{ versionNumber, timeMs }} shown={shown} onShow={onShow} />}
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
export function Attachments({ files, onOpenFile }: { files: VideoCommentFile[] } & Pick<ListProps, 'onOpenFile'>) {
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

function Thread({ thread, shown, onShow, onOpenFile, now, shared, replies, onEdit, onChange, onDelete }: ListProps & { thread: VideoCommentThread; onDelete: (commentId: string) => void }) {
  const { t } = useI18n()
  const [replying, setReplying] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { timeMs, versionNumber, resolvedAt } = thread
  const waiting = waitingIn(thread)
  /** The card of a reply or new comment that waits. */
  const card = (comment: Waiting['reply']) => {
    const waits = waiting.find((one) => one.reply === comment)
    return (
      waits && (
        <WaitingComment waiting={waits} replies={replies} shared={shared} onEdit={onEdit} onDiscard={onDelete}>
          <ReplyProof reply={comment} shown={shown} onShow={onShow} onOpenFile={onOpenFile} />
        </WaitingComment>
      )
    )
  }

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
        {card(thread) ?? <Words comment={named(thread)} now={now} resolved={resolvedAt !== null} teamOnly={shared && thread.teamOnly} />}
      </div>
      {!thread.unsent && <Attachments files={thread.attachments} onOpenFile={onOpenFile} />}
      {thread.replies.length > 0 && (
        <ul className="mt-3 space-y-3 border-s-2 border-zinc-100 ps-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              {card(reply) ?? (
                <>
                  <Words comment={named(reply)} now={now} teamOnly={shared && reply.teamOnly && !thread.teamOnly} />
                  <ReplyProof reply={reply} shown={shown} onShow={onShow} onOpenFile={onOpenFile} />
                  <button type="button" aria-label={t('videos.deleteReply')} onClick={() => onDelete(reply.id)} className={LINK}>
                    {t('common.delete')}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <FormError message={error} />
      <div className="flex gap-4">
        <button type="button" aria-expanded={replying} onClick={() => setReplying(!replying)} className={LINK}>
          {t('videos.reply')}
        </button>
        {/* One that waits has Send and Discard instead. */}
        {!thread.unsent && (
          <>
            <button type="button" disabled={saving} onClick={() => void resolve()} className={LINK}>
              {t(resolvedAt ? 'videos.reopen' : 'videos.resolve')}
            </button>
            <button type="button" aria-label={t('videos.deleteComment')} onClick={() => onDelete(thread.id)} className={LINK}>
              {t('common.delete')}
            </button>
          </>
        )}
      </div>
      {replying && (
        <ReplyForm
          commentId={thread.id}
          shared={shared && !thread.teamOnly}
          toGuest={[thread, ...thread.replies].some(({ author }) => author.guest)}
          onSaved={async () => {
            await onChange()
            setReplying(false)
          }}
        />
      )}
    </li>
  )
}

/** A reply or new comment an agent wrote for guests. It waits here until someone in the team sends or discards it. */
function WaitingComment({
  waiting: { reply, to, last },
  replies,
  shared,
  onEdit,
  onDiscard,
  children,
}: { waiting: Waiting; onDiscard: (commentId: string) => void; children: ReactNode } & Pick<ListProps, 'replies' | 'shared' | 'onEdit'>) {
  const { t } = useI18n()
  const body = replies?.wordsOf(reply) ?? reply.body
  return (
    <div className="min-w-0 flex-1 rounded-2xl bg-brand-50 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 leading-6">
        <span className="font-medium">{to ? t('videos.replyTo', { name: to.author.name ?? t('videos.guest') }) : t('videos.newComment')}</span>
        <span className="rounded-full bg-white px-2 text-xs/6 font-medium text-brand-700">{t('videos.aiDraft')}</span>
      </p>
      <p dir="auto" className="break-words whitespace-pre-wrap text-zinc-700">
        {body}
      </p>
      {children}
      {replies?.isLeaving(reply.id) ? (
        <p className="mt-2 flex min-h-11 items-center text-zinc-600 sm:min-h-9">{t('videos.replying')}</p>
      ) : (
        replies && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            {/* Nobody outside the team could read it while the video is only theirs. */}
            {shared && (
              <>
                <button type="button" disabled={body.trim() === ''} onClick={() => replies.send([{ commentId: reply.id, body: body.trim(), lastCommentId: last?.id ?? null }])} className={buttonClass('primary', 'sm')}>
                  {t('videos.send')}
                </button>
                <button type="button" onClick={() => onEdit(reply.id)} className={LINK}>
                  {t('common.edit')}
                </button>
              </>
            )}
            <button type="button" onClick={() => onDiscard(reply.id)} className={LINK}>
              {t('videos.discard')}
            </button>
          </div>
        )
      )}
    </div>
  )
}

const LABEL = 'rounded-full bg-zinc-100 px-2 text-xs/6 font-medium text-zinc-700'

/** Once an agent's words are sent, they are of the person who approved them. */
export const named = <C extends { agent: string | null; teamOnly: boolean }>(comment: C) => (comment.teamOnly ? comment : { ...comment, agent: null })

type Written = { body: string; agent?: string | null; author: { name: string | null; you: boolean; guest: boolean }; createdAt: Date }

/** `children` go beside the name. Without `now` it doesn't say when. */
export function Words({ comment, now, resolved, teamOnly, children }: { comment: Written; now?: number; resolved?: boolean; teamOnly?: boolean; children?: ReactNode }) {
  const { t, locale } = useI18n()
  const { agent, author } = comment
  return (
    <div className="min-w-0 flex-1 text-sm">
      <p className="flex flex-wrap gap-x-2 leading-6 text-zinc-500">
        <bdi className="font-medium text-zinc-900">{agent ?? (author.you ? t('videos.you') : (author.name ?? t(author.guest ? 'videos.guest' : 'videos.teamMember')))}</bdi>
        {now !== undefined && ago(comment.createdAt, locale, now)}
        {children}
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

/** `shared`: people outside the team see the thread, so they see the reply too, unless its author keeps it for the team. */
export function ReplyForm({
  commentId,
  shared,
  toGuest = false,
  busy = false,
  send = (data) => createVideoCommentReplyFn({ data }),
  onSaved,
}: {
  commentId: string
  shared: boolean
  /** A guest wrote in the thread, and gets an email about a reply they can see. */
  toGuest?: boolean
  busy?: boolean
  send?: (reply: Omit<NewComment, 'draftId' | 'timeMs'> & { commentId: string }) => Promise<Sent>
  onSaved: () => Promise<void>
}) {
  const { t } = useI18n()
  // Kept with the words, which would otherwise come back as words for everyone. Those typed while only the team sees the
  // thread stay with the team when others can see it again.
  const [teamOnly, setTeamOnly] = useState(() => unsent.get(commentId)?.teamOnly ?? false)
  const { text, setText, sending, error, submit, ready } = useSend(commentId, (body, requestId) => send({ commentId, body, teamOnly: !shared || teamOnly, requestId }), onSaved)
  function write(value: string) {
    const forTeam = !shared || teamOnly
    setTeamOnly(forTeam)
    setText(value, forTeam)
  }
  // With the same id, because the words may have been saved already, and only their answer lost.
  function choose(forTeam: boolean) {
    setTeamOnly(forTeam)
    const kept = unsent.get(commentId)
    if (kept) unsent.set(commentId, { ...kept, teamOnly: forTeam })
  }
  return (
    <form
      className="mt-1 space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <textarea name="reply" dir="auto" rows={2} maxLength={5000} autoFocus aria-label={t('videos.yourReply')} value={text} readOnly={sending} onChange={(e) => write(e.target.value)} className={TEXTAREA} />
      <FormError message={error} />
      <div className="flex items-center gap-2">
        {shared && <Audience teamOnly={teamOnly} emailsGuests={toGuest} onChange={choose} />}
        <button type="submit" disabled={!ready || busy} className={buttonClass('primary', 'sm')}>
          {t(sending ? 'videos.replying' : 'videos.sendReply')}
        </button>
      </div>
    </form>
  )
}
