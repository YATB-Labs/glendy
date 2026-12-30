// The replies an agent wrote for guests, on the video's page: how many wait, the window to read, change and send them, and
// the moments after Send in which Undo still stops them.
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { buttonClass, CHECKBOX, TEXTAREA } from '#/components/ui'
import { Attachments, Moment, Words, type MomentIn } from '#/components/video-comments'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { VideoCommentThread } from '#/server/videos/comments'
import { editVideoReplyFn, sendVideoRepliesFn } from '#/server/videos/functions'

type Reply = VideoCommentThread['replies'][number]
export type Waiting = { reply: Reply; thread: VideoCommentThread; /** What it answers: the last thing a guest wrote. */ to: VideoCommentThread | Reply; lastCommentId: string }

export function waitingIn(thread: VideoCommentThread): Waiting[] {
  const messages = [thread, ...thread.replies.filter((reply) => !reply.unsent)]
  return thread.replies
    .filter((reply) => reply.unsent)
    .map((reply) => ({ reply, thread, to: messages.filter(({ author }) => author.guest).at(-1) ?? thread, lastCommentId: messages.at(-1)!.id }))
}

/** How long Undo stays. Until then nothing has left this page. */
const UNDO_MS = 6000

const REFUSED = {
  not_found: 'videos.replyGone',
  already_sent: 'videos.replyAlreadySent',
  thread_changed: 'videos.replyThreadChanged',
  version_not_ready: 'videos.replyVersionNotReady',
  not_shared: 'videos.replyNotShared',
} as const satisfies Record<Extract<Awaited<ReturnType<typeof sendVideoRepliesFn>>, { ok: false }>['error'], PlainKey>

type Queued = { videoId: string; replies: { commentId: string; body: string; lastCommentId: string }[]; resolve: boolean }

export function useWaitingReplies(videoId: string, onChange: () => Promise<void>) {
  /** What the creator changed and the server doesn't have yet. It stays when a save or a send fails. */
  const [words, setWords] = useState<Record<string, string>>({})
  const [queued, setQueued] = useState<Queued | null>(null)
  const [leaving, setLeaving] = useState<string[]>([])
  const [error, setError] = useState<PlainKey | null>(null)
  const queue = useRef<Queued | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  function hold(next: Queued | null) {
    clearTimeout(timer.current)
    queue.current = next
    setQueued(next)
    if (next) timer.current = setTimeout(() => void flush(), UNDO_MS)
  }

  async function flush() {
    const batch = queue.current
    if (!batch) return
    hold(null)
    const ids = batch.replies.map((reply) => reply.commentId)
    setLeaving((others) => [...others, ...ids])
    const result = await sendVideoRepliesFn({ data: batch }).catch(() => null)
    if (!result?.ok) {
      setError(result ? REFUSED[result.error] : 'videos.repliesNotSent')
      await save(batch.replies)
    }
    // Reloading with no connection would replace the page with an error.
    if (result) await onChange()
    setLeaving((others) => others.filter((id) => !ids.includes(id)))
  }

  /** Keeps changed words with the replies that wait. */
  async function save(changed: { commentId: string; body: string }[]) {
    if (changed.length === 0) return
    const saved = await Promise.all(changed.map(({ commentId, body }) => editVideoReplyFn({ data: { commentId, body } }).catch(() => null)))
    if (saved.includes(null)) return setError((before) => before ?? 'videos.repliesNotSaved')
    await onChange()
    setWords((all) => Object.fromEntries(Object.entries(all).filter(([id, text]) => !changed.some(({ commentId, body }) => commentId === id && body === text.trim()))))
  }

  const unsafeToLeave = queued !== null || leaving.length > 0
  const leave = useEffectEvent(() => void flush())
  // Going to another page of the app sends what waits here.
  useEffect(() => () => leave(), [videoId])
  useEffect(() => {
    if (!unsafeToLeave) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [unsafeToLeave])

  return {
    queued: queued?.replies.length ?? 0,
    leaving: leaving.length,
    error,
    dismiss: () => setError(null),
    isLeaving: (id: string) => leaving.includes(id) || (queued?.replies.some((reply) => reply.commentId === id) ?? false),
    wordsOf: ({ id, body }: Reply) => words[id] ?? body,
    setWords: (id: string, text: string) => setWords((all) => ({ ...all, [id]: text })),
    save,
    send(replies: Queued['replies'], resolve = false) {
      setError(null)
      // Together with those that can still be undone, so that two in one thread don't get in each other's way.
      if (queue.current && queue.current.resolve !== resolve) void flush()
      hold({ videoId, replies: [...(queue.current?.replies ?? []), ...replies], resolve })
    },
    undo() {
      const undone = queue.current?.replies ?? []
      hold(null)
      void save(undone.filter(({ commentId }) => commentId in words))
    },
  }
}
export type WaitingReplies = ReturnType<typeof useWaitingReplies>

/** "2 replies ready to send". Nothing when none waits. */
export function RepliesReady({ count, onReview }: { count: number; onReview: () => void }) {
  const { t } = useI18n()
  if (count === 0) return null
  return (
    <div className="flex items-center gap-3 rounded-3xl bg-brand-50 py-2 ps-4 pe-2 text-sm font-medium">
      <GlendyMark size={22} animated={false} />
      <p className="min-w-0 flex-1">{t('videos.repliesReady', { count })}</p>
      <button type="button" onClick={onReview} className={buttonClass('primary', 'sm')}>
        {t('videos.reviewReplies')}
      </button>
    </div>
  )
}

/** Reads, changes and sends the replies. Closing it in any way keeps what was changed. */
export function ReviewReplies({ waiting, replies, shown, onClose }: { waiting: Waiting[]; replies: WaitingReplies; shown: { versionNumber: number; status: string }; onClose: () => void }) {
  const { t } = useI18n()
  const heading = useId()
  const [left, setLeft] = useState<string[]>([])
  const [resolve, setResolve] = useState(true)
  const chosen = waiting.filter(({ reply }) => !left.includes(reply.id))
  const bodyOf = ({ reply }: Waiting) => replies.wordsOf(reply).trim()

  function close(sent: Waiting[]) {
    if (sent.length > 0) replies.send(sent.map((one) => ({ commentId: one.reply.id, body: bodyOf(one), lastCommentId: one.lastCommentId })), resolve)
    // Nothing to keep of one that was emptied.
    for (const one of waiting) if (bodyOf(one) === '') replies.setWords(one.reply.id, one.reply.body)
    void replies.save(waiting.filter((one) => !sent.includes(one) && bodyOf(one) !== '' && bodyOf(one) !== one.reply.body).map((one) => ({ commentId: one.reply.id, body: bodyOf(one) })))
    onClose()
  }

  return (
    <Dialog labelledBy={heading} onClose={() => close([])}>
      <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight">
        {t('videos.reviewTitle')}
      </h2>
      <form
        className="mt-3"
        onSubmit={(event) => {
          event.preventDefault()
          close(chosen)
        }}
      >
        <ul className="divide-y divide-zinc-100">
          {waiting.map(({ reply, thread, to }) => {
            const name = to.author.name ?? t('videos.guest')
            return (
              <li key={reply.id} className="flex gap-3 py-4">
                <input
                  type="checkbox"
                  aria-label={t('videos.sendReplyTo', { name })}
                  checked={!left.includes(reply.id)}
                  onChange={(event) => setLeft(event.target.checked ? left.filter((id) => id !== reply.id) : [...left, reply.id])}
                  className={`mt-0.5 ${CHECKBOX}`}
                />
                <div className="min-w-0 flex-1">
                  <Words comment={to}>
                    {thread.versionNumber !== null && thread.timeMs !== null && <Moment at={{ versionNumber: thread.versionNumber, timeMs: thread.timeMs }} shown={shown} />}
                  </Words>
                  <textarea
                    dir="auto"
                    rows={3}
                    maxLength={5000}
                    aria-label={t('videos.replyTo', { name })}
                    value={replies.wordsOf(reply)}
                    onChange={(event) => replies.setWords(reply.id, event.target.value)}
                    className={`mt-2 ${TEXTAREA}`}
                  />
                  <ReplyProof reply={reply} shown={shown} />
                </div>
              </li>
            )
          })}
        </ul>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
          <input type="checkbox" checked={resolve} onChange={(event) => setResolve(event.target.checked)} className={CHECKBOX} />
          {t('videos.resolveReplied', { count: chosen.length })}
        </label>
        <p className="text-sm text-zinc-600">{t('videos.repliesReach')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" disabled={chosen.length === 0 || chosen.some((one) => bodyOf(one) === '')} className={buttonClass('primary')}>
            {t('videos.sendReplies', { count: chosen.length })}
          </button>
          <button type="button" onClick={() => close([])} className={buttonClass('secondary')}>
            {t('videos.keepDrafts')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** The moment a reply points to, and its files, which only the team sees. */
export function ReplyProof({ reply, shown, onShow, onOpenFile = () => {} }: { reply: Reply; shown: { versionNumber: number; status: string }; onShow?: (at: MomentIn) => void; onOpenFile?: () => void }) {
  const { t } = useI18n()
  return (
    <>
      {reply.moment && (
        // Its pill has the colour of the card that a waiting reply is on, so its words line up instead.
        <p className={`mt-1.5 ${reply.unsent && onShow ? '-ms-2.5' : ''}`}>
          <Moment at={reply.moment} shown={shown} onShow={onShow} />
        </p>
      )}
      <Attachments files={reply.attachments} onOpenFile={onOpenFile} />
      {reply.unsent && reply.attachments.length > 0 && <p className="mt-1 text-xs text-zinc-600">{t('videos.filesTeamOnly')}</p>}
    </>
  )
}

/** "Sending 2 replies · Undo", then what went wrong, if anything did. */
export function RepliesToast({ replies: { queued, leaving, error, undo, dismiss } }: { replies: WaitingReplies }) {
  const { t } = useI18n()
  const count = queued || leaving
  if (count === 0 && !error) return null
  const button = 'h-9 cursor-pointer rounded-full px-3 font-semibold text-brand-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand-500'
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-6 z-40 flex justify-center">
      <p role={count > 0 ? 'status' : 'alert'} className="pointer-events-auto flex min-h-12 items-center gap-3 rounded-3xl bg-zinc-900 py-1.5 ps-4 pe-1.5 text-sm text-white shadow-soft">
        <span className="pe-2.5">{count > 0 ? t('videos.sendingReplies', { count }) : t(error!)}</span>
        {queued > 0 && (
          <button type="button" onClick={undo} className={button}>
            {t('videos.undo')}
          </button>
        )}
        {count === 0 && (
          <button type="button" onClick={dismiss} className={button}>
            {t('common.close')}
          </button>
        )}
      </p>
    </div>
  )
}
