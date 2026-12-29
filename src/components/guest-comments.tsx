// The comments beside a shared video, for whoever opened its link. Someone who hasn't confirmed their email writes first,
// and what they wrote waits, under their eyes, until the code from the email posts it.
import { useRouter } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { CodeForm, SendCodeForm } from '#/components/auth-forms'
import { Button, buttonClass, Field, FormError, TEXTAREA } from '#/components/ui'
import { CommentForm, LINK, Moment, Place, ReplyForm, Words, type MomentIn, type Sent } from '#/components/video-comments'
import { DeleteDialog } from '#/components/videos'
import { useI18n } from '#/i18n/react'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import type { SharedCommentThread } from '#/server/videos/comments'
import { deleteSharedCommentFn, editSharedCommentFn, postSharedCommentFn, replyToSharedCommentFn } from '#/server/videos/functions'
import type { SharedVideo } from '#/server/videos/share'

type Who = { email: string; name?: string }
type At = { versionNumber: number; timeMs: number | null }
type Shown = { versionNumber: number; status: string }
/** Something written, and how to post it. `to` is the thread it answers, or null for a new one. */
type Unposted = { to: string | null; words: string; at: At | null; post: (who: Who) => Promise<{ ok: true } | { ok: false; error: string }> }
/** It waits for an email, or only for a name from the person with this one. */
type Waiting = Unposted & { email: string | null; settle: (sent: Sent) => void }

/** Posts as the person signed in. Anyone else confirms their email first, and it posts after that. */
function useGuestPost(email: string | null, named: boolean) {
  const { t } = useI18n()
  const router = useRouter()
  const [waiting, setWaiting] = useState<Waiting | null>(null)
  // Who confirmed here, until the page has read it.
  const [confirmed, setConfirmed] = useState<Who | null>(null)

  const ask = (unposted: Unposted, email: string | null) => new Promise<Sent>((settle) => setWaiting({ ...unposted, email, settle }))
  async function send(unposted: Unposted, who: Who): Promise<Sent> {
    const result = await unposted.post(who).catch(() => null)
    if (result?.ok) return result
    if (result?.error === 'signed_out') return ask(unposted, null)
    if (result?.error === 'name_needed') return ask(unposted, who.email)
    if (result?.error === 'too_fast') return { ok: false, message: t('videos.tooFast') }
    // The link, or what it shows, changed since this page opened. It shows how it is now.
    if (result) await router.invalidate()
    return { ok: false }
  }
  function post(unposted: Unposted) {
    if (email ? named : confirmed) return send(unposted, email ? { email } : confirmed!)
    return ask(unposted, email)
  }
  async function confirm(who: Who) {
    if (!waiting) return
    setConfirmed(who)
    const sent = await send(waiting, who)
    setWaiting(null)
    waiting.settle(sent)
  }
  function cancel() {
    setWaiting(null)
    waiting?.settle({ ok: false, message: null })
  }
  return { waiting, post, confirm, cancel }
}

export function GuestComments({
  link,
  video: { comments, drafts, role, team, you },
  email,
  shown,
  player,
  now,
  onShow,
}: {
  link: string
  video: SharedVideo
  email: string | null
  shown: SharedVideo['drafts'][number]
  player: RefObject<HTMLVideoElement | null>
  now: number
  onShow: (at: MomentIn) => void
}) {
  const { t } = useI18n()
  const router = useRouter()
  const heading = useRef<HTMLHeadingElement>(null)
  const headingId = useId()
  const { waiting, post, confirm, cancel } = useGuestPost(email, Boolean(you?.name))
  const [posted, setPosted] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  // The team writes in the app, where it also chooses who sees it.
  const mayWrite = role === 'comment' && !team
  const at: Shown = { versionNumber: shown.versionNumber, status: 'ready' }

  async function saved() {
    await router.invalidate()
    setPosted(true)
  }
  async function confirmed(who: Who) {
    await confirm(who)
    // The form that had the focus is gone.
    heading.current?.focus()
  }
  const confirming = waiting && <Confirm key={waiting.email} waiting={waiting} shown={at} onConfirm={confirmed} onCancel={cancel} />

  return (
    <section aria-labelledby={headingId}>
      <h2 ref={heading} id={headingId} tabIndex={-1} className="mb-3 text-lg font-semibold tracking-tight outline-none">
        {t('videos.comments')}
      </h2>
      <p role="status" className="sr-only">{posted && !waiting ? t('videos.commentPosted') : null}</p>
      {mayWrite && (
        <div className="mb-4">
          <div hidden={waiting?.to === null}>
            <CommentForm
              key={shown.id}
              draft={{ ...shown, status: 'ready' }}
              player={player}
              shared={false}
              send={({ draftId, body, timeMs, requestId }) => {
                setPosted(false)
                return post({ to: null, words: body, at: { versionNumber: shown.versionNumber, timeMs }, post: (who) => postSharedCommentFn({ data: { ...who, link, draftId, body, timeMs, requestId } }) })
              }}
              onSaved={saved}
            />
          </div>
          {waiting?.to === null && confirming}
        </div>
      )}
      <ul aria-labelledby={headingId}>
        {comments.map((thread) => (
          <Thread
            key={thread.id}
            thread={thread}
            shown={at}
            // A time in a version the link doesn't show goes nowhere.
            onShow={drafts.some((draft) => draft.versionNumber === thread.versionNumber) ? onShow : undefined}
            onShowReply={onShow}
            now={now}
            mayWrite={mayWrite}
            confirming={waiting?.to === thread.id && confirming}
            onReply={({ body, requestId }) => {
              setPosted(false)
              return post({ to: thread.id, words: body, at: null, post: (who) => replyToSharedCommentFn({ data: { ...who, link, commentId: thread.id, body, requestId } }) })
            }}
            onReplied={saved}
            onEdit={async (commentId, body) => {
              const result = await editSharedCommentFn({ data: { email: email ?? '', link, commentId, body } }).catch(() => null)
              if (result) await router.invalidate()
              return result?.ok ?? false
            }}
            onDelete={setDeleting}
          />
        ))}
      </ul>
      {deleting && (
        <DeleteDialog
          title={t('videos.deleteCommentTitle')}
          warning={t('videos.deleteCommentWarning')}
          confirm={t('videos.deleteComment')}
          onDelete={async () => {
            const result = await deleteSharedCommentFn({ data: { email: email ?? '', link, commentId: deleting } })
            return !result.ok && result.error === 'cannot_delete' ? t('videos.cannotDelete') : result
          }}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            await router.invalidate()
            setDeleting(null)
            heading.current?.focus()
          }}
        />
      )}
    </section>
  )
}

/** What waits to be posted, and what it waits for: an email and its code, or only a name. */
function Confirm({ waiting: { words, at, email }, shown, onConfirm, onCancel }: { waiting: Waiting; shown: Shown; onConfirm: (who: Who) => Promise<void>; onCancel: () => void }) {
  const { t } = useI18n()
  const heading = useRef<HTMLHeadingElement>(null)
  const headingId = useId()
  const [sentTo, setSentTo] = useState<Who | null>(null)
  const [posting, setPosting] = useState(false)
  const nameOf = (form: FormData) => String(form.get('name')).trim()
  useEffect(() => heading.current?.focus(), [])

  async function named(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setPosting(true)
    await onConfirm({ email: email!, name: nameOf(new FormData(e.currentTarget)) })
  }
  const name = <Field label={t('team.yourName')} name="name" autoComplete="name" maxLength={80} pattern=".*\S.*" required />

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="rounded-3xl border border-zinc-200 p-4 text-sm">
        <p dir="auto" className="line-clamp-4 break-words whitespace-pre-wrap text-zinc-700">{words}</p>
        <p className="mt-2 flex flex-wrap gap-2">
          {at && <Place at={at} shown={shown} />}
          <span className="rounded-full bg-amber-50 px-2.5 text-xs/6 font-semibold text-amber-800">{t('videos.notPosted')}</span>
        </p>
      </div>
      <h3 ref={heading} id={headingId} tabIndex={-1} className="font-semibold outline-none">
        {t(email ? 'videos.nameToComment' : sentTo ? 'auth.checkEmailTitle' : 'videos.confirmToComment')}
      </h3>
      {email ? (
        <form onSubmit={(e) => void named(e)} className="space-y-4">
          {name}
          <Button type="submit" disabled={posting}>{t(posting ? 'videos.commenting' : 'videos.postComment')}</Button>
        </form>
      ) : sentTo ? (
        <CodeForm
          email={sentTo.email}
          submitLabel={t('videos.postComment')}
          onBack={() => setSentTo(null)}
          onSubmit={async (otp) => {
            const { data, error } = await authClient.signIn.emailOtp({ email: sentTo.email, otp })
            if (error) return authErrorMessage(t, error)
            await onConfirm({ ...sentTo, email: data.user.email })
            return null
          }}
        />
      ) : (
        <>
          <SendCodeForm submitLabel={t('auth.emailCode')} onSent={(to, form) => setSentTo({ email: to, name: nameOf(form) })}>{name}</SendCodeForm>
          {!FEATURE_FLAGS.signUp && <p className="text-center text-sm text-zinc-500">{t('auth.signupsClosed')}</p>}
        </>
      )}
      <button type="button" disabled={posting} onClick={onCancel} className={`w-full ${buttonClass('quiet')}`}>{t('common.back')}</button>
    </section>
  )
}

function Thread({
  thread,
  shown,
  onShow,
  onShowReply,
  now,
  mayWrite,
  confirming,
  onReply,
  onReplied,
  onEdit,
  onDelete,
}: {
  thread: SharedCommentThread
  shown: Shown
  onShow?: (at: MomentIn) => void
  onShowReply: (at: MomentIn) => void
  now: number
  mayWrite: boolean
  confirming: ReactNode
  onReply: (reply: { body: string; requestId: string }) => Promise<Sent>
  onReplied: () => Promise<void>
  onEdit: (commentId: string, body: string) => Promise<boolean>
  onDelete: (commentId: string) => void
}) {
  const { t } = useI18n()
  const [replying, setReplying] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  // What someone wrote while they were in the team isn't theirs to change here.
  const mine = ({ author }: Pick<SharedCommentThread, 'author'>) => mayWrite && author.you && author.guest
  const edit = (comment: { id: string; body: string }) => <EditForm body={comment.body} onSave={(body) => onEdit(comment.id, body)} onClose={() => setEditing(null)} />

  return (
    <li className="border-t border-zinc-100 py-3">
      <div className="flex items-start gap-3">
        <Place at={thread} shown={shown} onShow={onShow} />
        {editing === thread.id ? edit(thread) : <Words comment={thread} now={now} resolved={thread.resolvedAt !== null} />}
      </div>
      {thread.replies.length > 0 && (
        <ul className="mt-3 space-y-3 border-s-2 border-zinc-100 ps-3">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              {editing === reply.id ? edit(reply) : <Words comment={reply} now={now} />}
              {reply.moment && (
                <p className="mt-1.5">
                  <Moment at={reply.moment} shown={shown} onShow={onShowReply} />
                </p>
              )}
              {mine(reply) && editing !== reply.id && (
                <div className="flex gap-4">
                  <button type="button" onClick={() => setEditing(reply.id)} className={LINK}>{t('common.edit')}</button>
                  <button type="button" aria-label={t('videos.deleteReply')} onClick={() => onDelete(reply.id)} className={LINK}>{t('common.delete')}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {mayWrite && (
        <div className="flex gap-4">
          <button type="button" aria-expanded={replying} onClick={() => setReplying(!replying)} className={LINK}>{t('videos.reply')}</button>
          {mine(thread) && editing !== thread.id && (
            <>
              <button type="button" onClick={() => setEditing(thread.id)} className={LINK}>{t('common.edit')}</button>
              {thread.replies.length === 0 && <button type="button" aria-label={t('videos.deleteComment')} onClick={() => onDelete(thread.id)} className={LINK}>{t('common.delete')}</button>}
            </>
          )}
        </div>
      )}
      {mayWrite && replying && (
        <div hidden={Boolean(confirming)}>
          <ReplyForm
            commentId={thread.id}
            shared={false}
            send={onReply}
            onSaved={async () => {
              await onReplied()
              setReplying(false)
            }}
          />
        </div>
      )}
      {confirming && <div className="mt-2">{confirming}</div>}
    </li>
  )
}

function EditForm({ body, onSave, onClose }: { body: string; onSave: (body: string) => Promise<boolean>; onClose: () => void }) {
  const { t } = useI18n()
  const [text, setText] = useState(body)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setFailed(false)
    if (await onSave(text)) return onClose()
    setSaving(false)
    setFailed(true)
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="min-w-0 flex-1 space-y-2">
      <textarea dir="auto" rows={3} maxLength={5000} autoFocus aria-label={t('videos.comment')} value={text} onChange={(e) => setText(e.target.value)} className={TEXTAREA} />
      <FormError message={failed ? t('videos.saveFailed') : null} />
      <div className="flex gap-2">
        <button type="submit" disabled={saving || text.trim() === ''} className={buttonClass('primary', 'sm')}>{t(saving ? 'common.saving' : 'videos.save')}</button>
        <button type="button" disabled={saving} onClick={onClose} className={buttonClass('secondary', 'sm')}>{t('common.cancel')}</button>
      </div>
    </form>
  )
}
