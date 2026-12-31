// What an agent wrote for guests, replies and new comments, on the video's page: how many wait, the window to read, change
// and send them, and the moments after Send in which Undo still stops them.
import { useBlocker } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { buttonClass, CHECKBOX, TEXTAREA } from '#/components/ui'
import { Attachments, Moment, named, Words, type MomentIn } from '#/components/video-comments'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { MAX_REPLIES_SENT } from '#/lib/videos'
import type { VideoCommentThread } from '#/server/videos/comments'
import { editVideoReplyFn, sendVideoRepliesFn } from '#/server/videos/functions'

type Reply = VideoCommentThread['replies'][number]
type Message = VideoCommentThread | Reply
export type Waiting = {
  /** What waits: a reply, or a new comment, which is the `thread` itself. */
  reply: Message
  thread: VideoCommentThread
  /** What a reply answers: the last thing a guest wrote. */
  to: Message | null
  /** The newest message in the thread. Whoever sends this has to have read it. */
  last: Message | null
}

export function waitingIn(thread: VideoCommentThread): Waiting[] {
  const messages = [thread, ...thread.replies]
  const said = messages.filter((message) => !message.unsent)
  return messages
    .filter((message) => message.unsent)
    .map((reply) => ({ reply, thread, to: reply === thread ? null : (said.filter(({ author }) => author.guest).at(-1) ?? thread), last: said.at(-1) ?? null }))
}

/** How long Undo stays. Until then nothing has left this page. */
const UNDO_MS = 6000

const REFUSED = {
  not_found: 'videos.commentGone',
  already_sent: 'videos.commentsAlreadySent',
  thread_changed: 'videos.replyThreadChanged',
  version_not_ready: 'videos.commentVersionNotReady',
  not_shared: 'videos.replyNotShared',
} as const satisfies Record<Extract<Awaited<ReturnType<typeof sendVideoRepliesFn>>, { ok: false }>['error'], PlainKey>

type Queued = { commentId: string; body: string; lastCommentId: string | null; resolve?: boolean }[]

/** What the creator changed and the server doesn't have yet, and what went wrong. It stays when a save or a send fails. */
type Kept = { words: Record<string, string | undefined>; error: PlainKey | null }
const NOTHING: Kept = { words: {}, error: null }
const isWritten = ([, text]: [string, string | undefined]) => text !== undefined && text.trim() !== ''

export function useWaitingReplies(videoId: string, comments: VideoCommentThread[], onChange: () => Promise<void>) {
  const [{ words, error }, setKept] = useState(NOTHING)
  /** The same, for a write that runs later than the render it began in. */
  const kept = useRef(NOTHING)
  const [queued, setQueued] = useState<Queued>([])
  const [leaving, setLeaving] = useState<string[]>([])
  const [writing, setWriting] = useState(0)
  const queue = useRef<Queued>([])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const writes = useRef(Promise.resolve())
  const failures = useRef(0)
  /** For the newest message of a thread, the reply that this page sent after it. */
  const sentAfter = useRef(new Map<string | null, string>())

  // In the tab's storage too: with no connection, Back replaces the page with an error, and then only a reload helps.
  const storageKey = `glendy:waiting-replies:${videoId}`
  function keep(next: Partial<Kept>) {
    kept.current = { ...kept.current, ...next }
    setKept(kept.current)
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(kept.current))
    } catch {
      // Storage is off or full. The words are still on the page.
    }
  }
  useEffect(() => {
    try {
      const { words: before, error: told }: Kept = { ...NOTHING, ...JSON.parse(sessionStorage.getItem(storageKey) ?? '{}') }
      kept.current = { words: Object.fromEntries(Object.entries(before).filter(isWritten)), error: told }
      setKept(kept.current)
    } catch {
      // As above.
    }
  }, [storageKey])

  function hold(next: Queued) {
    clearTimeout(timer.current)
    queue.current = next
    setQueued(next)
    if (next.length > 0) timer.current = setTimeout(() => void flush(), UNDO_MS)
  }

  function fail(error: PlainKey) {
    failures.current++
    keep({ error })
  }

  /** One after the other, so that an older save never lands on top of a newer one. */
  function inOrder(write: () => Promise<void>) {
    setWriting((count) => count + 1)
    writes.current = writes.current.then(write, write).finally(() => setWriting((count) => count - 1))
    return writes.current
  }

  // An untouched one may have newer words on the server, from a teammate or another tab.
  const changedOf = (replies: { commentId: string; body: string }[]) => replies.filter(({ commentId }) => kept.current.words[commentId] !== undefined)

  function flush() {
    const batch = queue.current
    if (batch.length === 0) return writes.current
    hold([])
    const ids = batch.map((reply) => reply.commentId)
    setLeaving((others) => [...others, ...ids])
    return inOrder(async () => {
      // One's own reply, sent since these were read, is no news in the thread, unless it was deleted again.
      const newest = (id: string | null): string | null => {
        const next = id && sentAfter.current.get(id)
        return next && comments.some(({ replies }) => replies.some((reply) => reply.id === next)) ? newest(next) : id
      }
      const replies = batch.map((reply) => ({ ...reply, lastCommentId: newest(reply.lastCommentId) }))
      const result = await sendVideoRepliesFn({ data: { videoId, replies } }).catch(() => null)
      if (result?.ok) for (const { commentId, lastCommentId } of replies) sentAfter.current.set(lastCommentId, commentId)
      else {
        await write(changedOf(batch))
        // Last, because that nothing was sent matters more than that a change wasn't saved.
        fail(result ? REFUSED[result.error] : 'videos.repliesNotSent')
      }
      // Reloading with no connection would replace the page with an error.
      if (result) await onChange()
      if (result?.ok) keep({ words: Object.fromEntries(Object.entries(kept.current.words).filter(([id]) => !ids.includes(id))) })
      setLeaving((others) => others.filter((id) => !ids.includes(id)))
    })
  }

  async function write(changed: { commentId: string; body: string }[]) {
    if (changed.length === 0) return
    const saved = await Promise.all(changed.map(({ commentId, body }) => editVideoReplyFn({ data: { commentId, body } }).catch(() => null)))
    if (saved.includes(null)) return fail('videos.repliesNotSaved')
    if (saved.some((result) => !result?.ok)) fail('videos.commentTaken')
    else if (kept.current.error === 'videos.repliesNotSaved') keep({ error: null })
    await onChange()
    keep({ words: Object.fromEntries(Object.entries(kept.current.words).filter(([id, text]) => !changed.some(({ commentId, body }) => commentId === id && body === text?.trim()))) })
  }

  /** Keeps changed words with the replies that wait. */
  function save(replies: { commentId: string; body: string }[]) {
    const changed = changedOf(replies)
    if (changed.length > 0) void inOrder(() => write(changed))
  }

  const isLeaving = (id: string) => leaving.includes(id) || queued.some((reply) => reply.commentId === id)
  const onItsWay = queued.length > 0 || writing > 0
  const unsaved = Object.entries(words).filter((entry) => isWritten(entry) && !isLeaving(entry[0]))
  useBlocker({
    disabled: !onItsWay && unsaved.length === 0,
    // Another page of the app waits for what is on its way, which goes at once. When that fails, this page stays to say so.
    // Words typed in a window that Back closes are saved too, and are still in this tab when that fails.
    shouldBlockFn: async ({ current, next }) => {
      if (current.pathname === next.pathname) return false
      const before = failures.current
      save(unsaved.map(([commentId, text]) => ({ commentId, body: text!.trim() })))
      await flush()
      return onItsWay && failures.current > before
    },
    enableBeforeUnload: true,
  })

  return {
    queued: queued.length,
    leaving: leaving.length,
    error,
    dismiss: () => keep({ error: null }),
    isLeaving,
    wordsOf: ({ id, body }: Message) => words[id] ?? body,
    /** Without `text`, those the server has. */
    setWords: (id: string, text?: string) => keep({ words: { ...kept.current.words, [id]: text } }),
    save,
    send(replies: Queued) {
      keep({ error: null })
      if (queue.current.length + replies.length > MAX_REPLIES_SENT) void flush()
      // Together with those that can still be undone, so that Undo stops all, and two in one thread don't get in each other's way.
      hold([...queue.current, ...replies])
    },
    undo() {
      const undone = queue.current
      hold([])
      save(undone)
    },
  }
}
export type WaitingReplies = ReturnType<typeof useWaitingReplies>

/** "2 comments ready to send". Nothing when none waits. */
export function RepliesReady({ count, onReview }: { count: number; onReview: () => void }) {
  const { t } = useI18n()
  if (count === 0) return null
  return (
    <div className="flex items-center gap-3 rounded-3xl bg-brand-50 py-2 ps-4 pe-2 text-sm font-medium">
      <GlendyMark size={22} animated={false} />
      <p className="min-w-0 flex-1">{t('videos.commentsReady', { count })}</p>
      <button type="button" onClick={onReview} className={buttonClass('primary', 'sm')}>
        {t('videos.reviewReplies')}
      </button>
    </div>
  )
}

/** Reads, changes and sends what waits. Closing it in any way keeps what was changed. */
export function ReviewReplies({ waiting, replies, shown, onClose }: { waiting: Waiting[]; replies: WaitingReplies; shown: { versionNumber: number; status: string }; onClose: () => void }) {
  const { t } = useI18n()
  const heading = useId()
  const [left, setLeft] = useState<string[]>([])
  const [resolve, setResolve] = useState(true)
  const chosen = waiting.filter(({ reply }) => !left.includes(reply.id))
  const answered = chosen.filter(({ to }) => to).length
  const bodyOf = ({ reply }: Waiting) => replies.wordsOf(reply).trim()

  function close(sent: Waiting[]) {
    if (sent.length > 0) replies.send(sent.map((one) => ({ commentId: one.reply.id, body: bodyOf(one), lastCommentId: one.last?.id ?? null, resolve })))
    // Nothing to keep of one that was emptied.
    for (const one of waiting) if (bodyOf(one) === '') replies.setWords(one.reply.id)
    replies.save(waiting.filter((one) => !sent.includes(one) && bodyOf(one) !== '').map((one) => ({ commentId: one.reply.id, body: bodyOf(one) })))
    onClose()
  }

  return (
    <Dialog labelledBy={heading} onClose={() => close([])}>
      <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight">
        {t('videos.reviewCommentsTitle')}
      </h2>
      <form
        className="mt-3"
        onSubmit={(event) => {
          event.preventDefault()
          close(chosen)
        }}
      >
        <ul className="divide-y divide-zinc-100">
          {waiting.map(({ reply, thread, to, last }) => {
            const name = to?.author.name ?? t('videos.guest')
            const at = thread.versionNumber !== null && thread.timeMs !== null && <Moment at={{ versionNumber: thread.versionNumber, timeMs: thread.timeMs }} shown={shown} />
            return (
              <li key={reply.id} className="flex gap-3 py-4">
                <input
                  type="checkbox"
                  aria-label={to ? t('videos.sendReplyTo', { name }) : t('videos.sendNewComment')}
                  checked={!left.includes(reply.id)}
                  onChange={(event) => setLeft(event.target.checked ? left.filter((id) => id !== reply.id) : [...left, reply.id])}
                  className={`mt-0.5 ${CHECKBOX}`}
                />
                <div className="min-w-0 flex-1">
                  {to ? (
                    <Words comment={named(to)}>{at}</Words>
                  ) : (
                    <p className="flex flex-wrap gap-x-2 text-sm leading-6 font-medium">
                      {t('videos.newComment')}
                      {at}
                    </p>
                  )}
                  {last && last !== to && <Words comment={named(last)} teamOnly={last.teamOnly} />}
                  <textarea
                    dir="auto"
                    rows={3}
                    maxLength={5000}
                    aria-label={to ? t('videos.replyTo', { name }) : t('videos.newComment')}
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
        {answered > 0 && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input type="checkbox" checked={resolve} onChange={(event) => setResolve(event.target.checked)} className={CHECKBOX} />
            {t('videos.resolveAnswered', { count: answered })}
          </label>
        )}
        <p className="text-sm text-zinc-600">{t('videos.commentsReach')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" disabled={chosen.length === 0 || chosen.some((one) => bodyOf(one) === '')} className={buttonClass('primary')}>
            {t('videos.sendComments', { count: chosen.length })}
          </button>
          <button type="button" onClick={() => close([])} className={buttonClass('secondary')}>
            {t('videos.keepDrafts')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** The moment a reply points to, and the files, which only the team sees. */
export function ReplyProof({ reply, shown, onShow, onOpenFile = () => {} }: { reply: Message; shown: { versionNumber: number; status: string }; onShow?: (at: MomentIn) => void; onOpenFile?: () => void }) {
  const { t } = useI18n()
  return (
    <>
      {'moment' in reply && reply.moment && (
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

/** "Sending 2 comments · Undo", then what went wrong, if anything did. */
export function RepliesToast({ replies: { queued, leaving, error, undo, dismiss } }: { replies: WaitingReplies }) {
  const { t } = useI18n()
  const count = queued || leaving
  const undoButton = useRef<HTMLButtonElement>(null)
  // The button that sent them is gone, and with the keyboard Undo would be too far away to reach in time.
  useEffect(() => undoButton.current?.focus(), [queued])
  if (count === 0 && !error) return null
  const button = 'h-9 cursor-pointer rounded-full px-3 font-semibold text-brand-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand-500'
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-6 z-40 flex justify-center">
      <p role={count > 0 ? 'status' : 'alert'} className="pointer-events-auto flex min-h-12 items-center gap-3 rounded-3xl bg-zinc-900 py-1.5 ps-4 pe-1.5 text-sm text-white shadow-soft">
        <span className="pe-2.5">{count > 0 ? t('videos.sendingComments', { count }) : t(error!)}</span>
        {queued > 0 && (
          <button ref={undoButton} type="button" onClick={undo} className={button}>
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
