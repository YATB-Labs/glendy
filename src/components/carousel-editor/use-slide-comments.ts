// The comments on a carousel (src/lib/slide-comments.ts) in the editor: what the server has, what the creator
// just did on top of it, and what is open. The views are in slide-comments.tsx.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { CarouselDoc } from '#/lib/carousel-doc'
import { WHOLE_BOARD, isWaiting, type CommentSpot, type SlideComment, type SlideSpot } from '#/lib/slide-comments'
import { changeSlideComment, fetchSlideComments, removeSlideComment, replySlideComments, saveSlideComment, setSlideCommentResolved } from '#/server/carousel/functions'
import { applyChanges, commentPlaces, type Change } from './comment-threads'

const TOAST_MS = 6000

type Open =
  | { kind: 'closed' }
  /** The Comment tool is on, and the next click on a slide drops a pin. A button takes a comment on the board instead. */
  | { kind: 'placing' }
  | { kind: 'draft'; commentId: string; spot: CommentSpot }
  | { kind: 'list' }
  /** `reply` puts the cursor in the reply box. */
  | { kind: 'thread'; id: string; reply: boolean }

/** Words not sent yet, with the id they are sent under. `retry` once a send has failed. */
type Words = { id: string; text: string; retry?: boolean }

const PROBLEMS: Partial<Record<string, PlainKey>> = {
  comment_not_found: 'comments.gone',
  slide_not_found: 'editor.problemSlideGone',
  not_found: 'editor.problemCarouselGone',
  not_draft: 'editor.problemNotDraft',
}

/** The keys in `words` for a new comment and for a message being edited. A reply has its comment's id. */
export const draftKey = (commentId: string) => `new:${commentId}`
export const editKey = (messageId: string) => `edit:${messageId}`

type Options = {
  carouselId: string
  doc: CarouselDoc
  /** The signed-in user's name. */
  me: string
  desktop: boolean
  /** Resolves once the slides are saved, so a comment can go on a slide made a moment ago. */
  whenSaved: () => Promise<void>
  onProblem: (text: string) => void
}

export function useSlideComments({ carouselId, doc, me, desktop, whenSaved, onProblem }: Options) {
  const { t } = useI18n()
  const [saved, setSaved] = useState<SlideComment[]>([])
  const [changes, setChanges] = useState<Change[]>([])
  const [open, setOpen] = useState<Open>({ kind: 'closed' })
  const [words, setWords] = useState<Record<string, Words>>({})
  const [toast, setToast] = useState<{ text: PlainKey; undo: () => void } | null>(null)
  const [showResolved, setShowResolved] = useState(false)
  /** Clicks beside the slides while placing. Each one shakes the hint. */
  const [misses, setMisses] = useState(0)
  const [handoff, setHandoff] = useState(false)
  const [drawerHeight, setDrawerHeight] = useState(0)

  const places = commentPlaces(doc)
  const list = applyChanges(saved, changes).filter((c) => places.some((p) => p.id === c.slideId))
  const thread = open.kind === 'thread' ? list.find((c) => c.id === open.id && (!c.resolvedAt || showResolved)) : undefined
  // What was open can go away: the agent deletes the slide, or another tab resolves the comment.
  const view: Open =
    open.kind === 'thread' && !thread ? { kind: 'list' } : open.kind === 'draft' && !places.some((p) => p.id === open.spot.slideId) ? { kind: 'placing' } : open

  // Reads can overlap, and an older answer must not replace a newer one. A change stays on top until a read that
  // started after it landed.
  const reads = useRef({ started: 0, shown: 0 })
  const landed = useRef<Change[]>([])
  async function refresh() {
    const read = ++reads.current.started
    const done = [...landed.current]
    const fresh = await fetchSlideComments({ data: { carouselId, includeResolved: true, includeDeletedSlides: true } }).catch(() => null)
    if (!fresh?.ok || read < reads.current.shown) return
    reads.current.shown = read
    setSaved(fresh.comments)
    setChanges((all) => all.filter((c) => !done.includes(c)))
  }

  async function request(change: Change) {
    switch (change.kind) {
      case 'add': {
        const { id, slideId, x, y, layerId, messages } = change.comment
        await whenSaved()
        const result = await saveSlideComment({ data: { carouselId, commentId: id, slideId, x, y, layerId, text: messages[0].text } })
        return result.ok && change.retry ? changeSlideComment({ data: { carouselId, messageId: id, text: messages[0].text } }) : result
      }
      case 'reply': {
        const { id: messageId, text } = change.message
        const result = await replySlideComments({ data: { carouselId, replies: [{ commentId: change.commentId, messageId, text }] } })
        return result.ok && change.retry ? changeSlideComment({ data: { carouselId, messageId, text } }) : result
      }
      case 'edit':
        return changeSlideComment({ data: { carouselId, messageId: change.messageId, text: change.text } })
      case 'delete':
        return removeSlideComment({ data: { carouselId, messageId: change.messageId } })
      case 'resolve':
        return setSlideCommentResolved({ data: { carouselId, commentId: change.commentId, resolved: change.resolvedAt !== null } })
    }
  }

  // Unsent new comments, by id. Closing the composer keeps them for the tool's next pin, and Escape drops the open one.
  const drafts = useRef<string[]>([])
  const dropDraft = (id: string) => (drafts.current = drafts.current.filter((d) => d !== id))
  const giveBack = (key: string, id: string, text: string) =>
    setWords((all) => ({ ...all, [key]: { id, text: all[key]?.text ? `${text}\n${all[key].text}` : text, retry: true } }))

  // One at a time, so a reply never overtakes the comment it is on.
  const queue = useRef(Promise.resolve())
  function send(change: Change) {
    queue.current = queue.current.then(async () => {
      const result = await request(change).catch(() => null)
      if (result?.ok) {
        landed.current.push(change)
        return void refresh()
      }
      setChanges((all) => all.filter((c) => c !== change))
      onProblem(t((result && PROBLEMS[result.error]) || 'comments.saveFailed'))
      if (change.kind === 'reply') giveBack(change.commentId, change.message.id, change.message.text)
      if (change.kind === 'edit') giveBack(editKey(change.messageId), change.messageId, change.text)
      if (change.kind === 'add') {
        const { id, messages } = change.comment
        drafts.current.push(id)
        giveBack(draftKey(id), id, messages[0].text)
        setOpen((now) => (now.kind === 'closed' || (now.kind === 'thread' && now.id === id) ? { kind: 'draft', commentId: id, spot: change.comment } : now))
      }
      void refresh()
    })
  }
  function save(change: Change) {
    setChanges((all) => [...all, change])
    send(change)
  }

  // A delete waits here while its toast offers Undo.
  const deleting = useRef<Change | null>(null)
  function flushDelete() {
    if (deleting.current) send(deleting.current)
    deleting.current = null
  }
  function endToast() {
    flushDelete()
    setToast(null)
  }
  const onToastEnd = useEffectEvent(endToast)
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => onToastEnd(), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])
  const onLeave = useEffectEvent(flushDelete)
  useEffect(() => () => onLeave(), [])
  // Leaving the page with a change still unsent would lose it, as for the slides.
  const onUnload = useEffectEvent((e: BeforeUnloadEvent) => {
    flushDelete()
    if (changes.some((c) => !landed.current.includes(c))) e.preventDefault()
  })
  useEffect(() => {
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [])

  const dropWords = (key: string) => setWords(({ [key]: _, ...rest }) => rest)
  /** Takes the words out to send them, or null when there are none. */
  function takeWords(key: string) {
    const typed = words[key]
    const text = typed?.text.trim()
    if (!text) return null
    dropWords(key)
    return { ...typed, text }
  }
  const message = (id: string, text: string) => ({ id, text, author: { kind: 'user' as const, name: me }, createdAt: new Date() })

  function startDraft(spot: CommentSpot) {
    if (!drafts.current.length) drafts.current.push(crypto.randomUUID())
    setOpen({ kind: 'draft', commentId: drafts.current.at(-1)!, spot })
  }

  function close() {
    // Keyboard users go on from the pin they opened.
    if (thread) document.querySelector<HTMLElement>(thread.slideId === null ? '[data-board-comments]' : `[data-pin="${thread.id}"]`)?.focus({ preventScroll: true })
    setOpen({ kind: 'closed' })
  }

  return {
    places,
    list,
    view,
    thread,
    words,
    toast,
    showResolved,
    misses,
    handoff,
    drawerHeight,
    setDrawerHeight,
    me,
    desktop,
    tool: view.kind === 'placing' || view.kind === 'draft',
    /** The panel or the drawer. A phone has no room for the list while the creator picks a slide. */
    panel: view.kind !== 'closed' && (desktop || view.kind !== 'placing'),
    /** What the open comment points at. */
    spot: view.kind === 'draft' ? view.spot : (thread ?? null),
    waiting: list.filter(isWaiting).length,
    refresh,
    close,
    /** Closes without moving the focus, for a click that opens something else. */
    dismiss: () => setOpen({ kind: 'closed' }),
    toggleResolved: () => setShowResolved((shown) => !shown),
    startTool() {
      setMisses(0)
      setOpen({ kind: 'placing' })
    },
    /** A click with the tool on: at a spot on a slide, or beside the slides. */
    place(spot: SlideSpot | null) {
      if (!spot) return setMisses((n) => n + 1)
      if (view.kind === 'draft' && words[draftKey(view.commentId)]?.text.trim()) return
      startDraft(spot)
    },
    commentOnBoard: () => startDraft(WHOLE_BOARD),
    openList: () => setOpen({ kind: 'list' }),
    openThread: (id: string, reply = false) => setOpen({ kind: 'thread', id, reply }),
    /** One step back. False when there is nothing to close. */
    escape() {
      if (view.kind === 'closed') return false
      if (view.kind !== 'draft') return (close(), true)
      dropWords(draftKey(view.commentId))
      dropDraft(view.commentId)
      setOpen({ kind: desktop ? 'placing' : 'closed' })
      return true
    },
    type: (key: string, text: string) => setWords((all) => ({ ...all, [key]: { ...(all[key] ?? { id: crypto.randomUUID() }), text } })),
    dropWords,
    sendDraft() {
      if (view.kind !== 'draft') return
      const { commentId, spot } = view
      const typed = takeWords(draftKey(commentId))
      if (!typed) return
      dropDraft(commentId)
      const first = message(commentId, typed.text)
      save({ kind: 'add', comment: { ...spot, id: commentId, number: 0, resolvedAt: null, createdAt: first.createdAt, messages: [first] }, retry: Boolean(typed.retry) })
      setOpen(desktop ? { kind: 'thread', id: commentId, reply: true } : { kind: 'closed' })
    },
    sendReply(commentId: string) {
      const typed = takeWords(commentId)
      if (typed) save({ kind: 'reply', commentId, message: message(typed.id, typed.text), retry: Boolean(typed.retry) })
    },
    sendEdit(messageId: string, before: string) {
      const typed = takeWords(editKey(messageId))
      if (!typed) dropWords(editKey(messageId))
      else if (typed.text !== before) save({ kind: 'edit', messageId, text: typed.text })
    },
    remove(comment: SlideComment, messageId: string) {
      endToast()
      const change: Change = { kind: 'delete', messageId }
      setChanges((all) => [...all, change])
      deleting.current = change
      const whole = messageId === comment.id
      if (whole) setOpen({ kind: desktop ? 'list' : 'closed' })
      setToast({
        text: whole ? 'comments.deleted' : 'comments.replyDeleted',
        undo: () => {
          deleting.current = null
          setChanges((all) => all.filter((c) => c !== change))
        },
      })
    },
    resolve(comment: SlideComment) {
      endToast()
      save({ kind: 'resolve', commentId: comment.id, resolvedAt: new Date() })
      setOpen({ kind: desktop ? 'list' : 'closed' })
      setToast({ text: 'comments.resolved', undo: () => save({ kind: 'resolve', commentId: comment.id, resolvedAt: null }) })
    },
    reopen: (comment: SlideComment) => save({ kind: 'resolve', commentId: comment.id, resolvedAt: null }),
    undo() {
      toast?.undo()
      setToast(null)
    },
    /** Opens the prompt for the creator's agent, once the agent would read what the creator sees. */
    async address() {
      endToast()
      await whenSaved()
      await queue.current
      setHandoff(true)
    },
    closeHandoff: () => setHandoff(false),
  }
}

export type SlideComments = ReturnType<typeof useSlideComments>
