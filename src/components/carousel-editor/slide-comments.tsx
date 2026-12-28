// What the editor shows for comments: the pins on the slides, the marker for the board, the panel (a drawer on phones),
// and the small buttons that lead there. The state is in use-slide-comments.ts.
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { PromptToPaste, WhenConnected } from '#/components/agent-handoff'
import { ago } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { TEXTAREA } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import { actorPresentation } from '#/lib/agent-actor'
import { commentsPrompt } from '#/lib/agent-handoff'
import { MAX_COMMENT, isWaiting, type SlideComment, type SlideCommentMessage } from '#/lib/slide-comments'
import { Attachments, PendingFiles } from './comment-files'
import { useSize } from './shared'
import { canSend, draftKey, editKey, type SlideComments } from './use-slide-comments'

const ICONS = {
  comment: 'M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.6-3A7.5 7.5 0 1 1 20 11.5Z',
  plus: 'M12 5v14M5 12h14',
  send: 'M12 19V5M6 11l6-6 6 6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16v4Z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  close: 'm6 6 12 12M18 6 6 18',
  back: 'm15 6-6 6 6 6',
  attach: 'm20 11.5-8.2 8.2a5 5 0 0 1-7-7l8.4-8.4a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.3a1.6 1.6 0 0 1-2.3-2.3l7.6-7.6',
}
const Icon = ({ name, className = 'size-4' }: { name: keyof typeof ICONS; className?: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" className={`flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}>
    <path d={ICONS[name]} />
  </svg>
)

const RING = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500'
const TEXT_BUTTON = `inline-flex h-10 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 lg:h-8 ${RING}`
const PILL = `inline-flex h-11 items-center gap-1.5 rounded-full border text-xs font-semibold whitespace-nowrap transition-colors lg:h-9 ${RING}`

function IconButton({ icon, label, onClick, className = '' }: { icon: keyof typeof ICONS; label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={`flex size-10 flex-none items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 lg:size-7 ${RING}`}>
      <Icon name={icon} className={`size-4 ${className}`} />
    </button>
  )
}

/** What a comment is on: the board, a slide or a frame. */
const placeName = (t: I18n['t'], comments: SlideComments, slideId: string | null) => {
  if (slideId === null) return t('comments.board')
  const number = comments.places.find((p) => p.id === slideId)?.number
  return number ? t('editor.slideNumber', { number }) : t('editor.frame')
}
const commentName = (t: I18n['t'], comments: SlideComments, c: SlideComment) => {
  const answered = !c.resolvedAt && !isWaiting(c)
  if (c.slideId === null) return t(answered ? 'comments.onBoardAnswered' : 'comments.onBoard', { number: c.number })
  return t(answered ? 'comments.pinAnswered' : 'comments.pin', { number: c.number, slide: placeName(t, comments, c.slideId) })
}
const nextNumber = (comments: SlideComments, slideId: string) => comments.list.filter((c) => c.slideId === slideId).length + 1

/** Turns the tool on and off, beside New frame. */
export function CommentTool({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      aria-label={t('comments.tool')}
      aria-pressed={on}
      title={t('comments.toolHint')}
      onClick={onToggle}
      className={`${PILL} justify-center shadow-soft max-lg:w-11 lg:px-3.5 ${on ? 'border-brand-600 bg-brand-600 text-white hover:bg-brand-700' : 'border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-50'}`}
    >
      <Icon name="comment" className="size-5 lg:size-4" />
      <span className="max-lg:hidden">{t('comments.tool')}</span>
      <kbd className={`font-sans text-[11px] max-lg:hidden ${on ? 'text-white' : 'text-zinc-500'}`}>{'C'}</kbd>
    </button>
  )
}

/** What to do until a pin is dropped, and a way out. */
export function CommentHint({ comments }: { comments: SlideComments }) {
  const { t } = useI18n()
  const { misses, desktop, list } = comments
  const button = 'rounded-full px-2.5 py-1 font-semibold hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white'
  if (comments.view.kind !== 'placing') return null
  return (
    <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex justify-center">
      <p key={misses} role="status" className={`pointer-events-auto flex items-center gap-x-2.5 rounded-[20px] bg-zinc-900 py-1.5 pe-1.5 ps-4 text-[13px] text-white shadow-soft max-lg:flex-wrap max-lg:justify-center max-lg:ps-1.5 ${misses ? 'motion-safe:animate-nudge' : ''}`}>
        {t(misses ? 'comments.hintPins' : desktop ? 'comments.hintClick' : 'comments.hintTap')}
        <span className="flex flex-none whitespace-nowrap">
          <button type="button" onClick={comments.commentOnBoard} className={button}>
            {t('comments.commentOnBoard')}
          </button>
          {/* A phone's only way to the resolved comments once no pin is left. */}
          {!desktop && list.length > 0 && (
            <button type="button" onClick={comments.openList} className={button}>
              {t('comments.back')}
            </button>
          )}
          <button type="button" onClick={comments.close} className={button}>
            {t('common.cancel')}
          </button>
        </span>
      </p>
    </div>
  )
}

const PIN = 'absolute flex origin-bottom-left items-center justify-center font-bold tabular-nums ring-2 shadow-[0_4px_12px_rgb(24_24_27/0.3)]'
const FULL = '-mt-[30px] size-[30px] rounded-[15px] rounded-es-[4px] text-[13px]'
/** On the slide being edited, so its layers stay easy to grab. */
const DOT = '-mt-3.5 size-3.5 rounded-[7px] rounded-es-[2px] text-[0px]'

/** The pin under the mouse before a click drops it. */
export const GhostPin = ({ left, top }: { left: number; top: number }) => (
  <span aria-hidden style={{ left, top }} className={`pointer-events-none ${PIN} ${FULL} bg-brand-600 text-white opacity-90 ring-white`}>
    <Icon name="plus" />
  </span>
)

/** Every open comment on the board. `place` gives a point of a slide on the board, or null out of view. */
export function CommentPins({ comments, current, place }: { comments: SlideComments; current: string | null; place: (spot: { slideId: string; x: number; y: number }) => { left: number; top: number } | null }) {
  const { t } = useI18n()
  const { list, view } = comments
  const spot = view.kind === 'draft' && view.spot.slideId !== null ? view.spot : null
  const draft = spot && place(spot)
  return (
    <>
      {list.map((c) => {
        const at = c.resolvedAt || c.slideId === null ? null : place(c)
        if (!at) return null
        const on = view.kind === 'thread' && view.id === c.id
        const dot = !on && c.slideId === current
        const look = isWaiting(c)
          ? `text-white ring-white ${on ? 'bg-brand-700' : 'bg-brand-600'}`
          : `text-brand-700 ring-brand-600 ${on ? 'bg-brand-100' : 'bg-white'}`
        const shape = dot ? `${DOT} hover:scale-[1.4]` : `${FULL} hover:scale-[1.12] ${on ? 'z-[2] scale-[1.12]' : ''}`
        return (
          <button
            key={c.id}
            type="button"
            data-comments
            data-over
            data-pin={c.id}
            aria-label={commentName(t, comments, c)}
            aria-expanded={on}
            onClick={() => (on ? comments.close() : comments.openThread(c.id))}
            style={at}
            className={`${PIN} ${look} ${shape} pointer-events-auto max-lg:before:absolute max-lg:before:-inset-2 max-lg:before:content-[''] hover:z-[2] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 motion-safe:transition motion-safe:duration-200 motion-safe:starting:scale-[0.3] motion-safe:starting:opacity-0`}
          >
            {c.number}
          </button>
        )
      })}
      {draft && (
        <span role="img" aria-label={t('comments.newPin')} data-draft-pin style={draft} className={`${PIN} ${FULL} scale-[1.12] bg-brand-700 text-white ring-white`}>
          {nextNumber(comments, spot.slideId)}
        </span>
      )}
    </>
  )
}

const openSome = (comments: SlideComments, some: SlideComment[]) => (some.length === 1 || comments.desktop ? comments.openThread(some[0].id) : comments.openList())

/** The open comments on the board as a whole, in its corner. They point at nothing, so they have no pin. */
export function BoardComments({ comments }: { comments: SlideComments }) {
  const { t } = useI18n()
  const on = comments.list.filter((c) => c.slideId === null && !c.resolvedAt)
  if (on.length === 0 || comments.view.kind === 'placing') return null
  return (
    <button
      type="button"
      data-comments
      data-board-comments
      aria-label={t('comments.countOnBoard', { count: on.length })}
      onClick={() => openSome(comments, on)}
      className={`${PILL} absolute start-3 top-3.5 z-10 px-3 tabular-nums shadow-soft ${on.some(isWaiting) ? 'border-brand-600 bg-brand-600 text-white hover:bg-brand-700' : 'border-brand-600 bg-white text-brand-700 hover:bg-brand-50'}`}
    >
      <Icon name="comment" />
      {t('comments.board')}
      <span>{on.length}</span>
    </button>
  )
}

/** How many open comments a slide has, on its thumbnail. */
export function CommentCount({ comments, slideId }: { comments: SlideComments; slideId: string }) {
  const { t } = useI18n()
  const on = comments.list.filter((c) => c.slideId === slideId && !c.resolvedAt)
  if (on.length === 0) return null
  return (
    <button
      type="button"
      data-comments
      aria-label={t('comments.onSlide', { count: on.length, slide: placeName(t, comments, slideId) })}
      onClick={() => openSome(comments, on)}
      className={`absolute end-3 bottom-[7px] flex h-[22px] items-center gap-[3px] rounded-full bg-brand-600 px-[7px] text-[11px] font-bold tabular-nums text-white hover:bg-brand-700 max-lg:before:absolute max-lg:before:-inset-2 max-lg:before:content-[''] ${RING}`}
    >
      <Icon name="comment" className="size-[11px]" />
      {on.length}
    </button>
  )
}

/** "Address 2 comments with AI": opens the prompt for the creator's agent. Nothing when no comment waits for it. */
export function AddressComments({ comments, className }: { comments: SlideComments; className: string }) {
  const { t } = useI18n()
  if (comments.waiting === 0) return null
  return (
    <button type="button" data-comments onClick={() => void comments.address()} className={`${PILL} justify-center border-transparent bg-brand-50 px-3.5 text-brand-700 hover:bg-brand-100 ${className}`}>
      <GlendyMark size={20} animated={false} />
      {t('comments.address', { count: comments.waiting })}
    </button>
  )
}

export function AddressCommentsDialog({ carouselId, onClose }: { carouselId: string; onClose: () => void }) {
  const { t } = useI18n()
  const titleId = useId()
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pe-10 text-lg font-semibold tracking-tight">
        {t('comments.addressTitle')}
      </h2>
      <div className="mt-5 space-y-5">
        <WhenConnected>
          <PromptToPaste prompt={commentsPrompt(carouselId)} />
        </WhenConnected>
      </div>
    </Dialog>
  )
}

export function CommentToast({ comments, className }: { comments: SlideComments; className: string }) {
  const { t } = useI18n()
  if (!comments.toast) return null
  return (
    <p role="status" data-comments className={`absolute inset-x-4 mx-auto flex w-fit items-center gap-3 rounded-full bg-zinc-900 py-1.5 pe-1.5 ps-4 text-sm text-white shadow-soft ${className}`}>
      {t(comments.toast.text)}
      <button type="button" onClick={comments.undo} className="rounded-full px-3 py-1 font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
        {t('editor.undo')}
      </button>
    </p>
  )
}

/** A box that grows with its words, and takes files that are picked, pasted or dropped. Enter sends, Shift+Enter breaks the line. */
function Composer({ comments, box, label, onSend, focus = false }: { comments: SlideComments; box: string; label: string; onSend: () => void; focus?: boolean }) {
  const { t } = useI18n()
  const words = comments.words[box]
  const value = words?.text ?? ''
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (!field.current) return
    field.current.style.height = 'auto'
    field.current.style.height = `${field.current.scrollHeight + 2}px`
  }, [value])
  // In a layout effect, so that a phone still counts it as the tap that opens its keyboard.
  useLayoutEffect(() => {
    if (!focus || !field.current) return
    field.current.focus({ preventScroll: true })
    field.current.setSelectionRange(field.current.value.length, field.current.value.length)
  }, [focus])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSend()
      }}
    >
      <div className="relative">
        <textarea
          ref={field}
          rows={1}
          aria-label={label}
          placeholder={label}
          maxLength={MAX_COMMENT}
          value={value}
          onChange={(e) => comments.type(box, e.target.value)}
          onPaste={(e) => {
            const { files, types } = e.clipboardData
            // Words copied from an office app come with a picture of them.
            if (!files.length || (types.includes('text/plain') && types.includes('text/html'))) return
            e.preventDefault()
            comments.attach(box, [...files])
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            onSend()
          }}
          className={`${TEXTAREA} max-h-40 min-h-11 resize-none rounded-[22px] [unicode-bidi:plaintext] py-2.5 ps-11 pe-12 text-base leading-[1.45] placeholder:text-zinc-500 lg:text-sm`}
        />
        <button
          type="button"
          aria-label={t('comments.attach')}
          title={t('comments.attach')}
          onClick={() => picker.current?.click()}
          className={`absolute start-1.5 bottom-1.5 flex size-8 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 ${RING}`}
        >
          <Icon name="attach" />
        </button>
        <button type="submit" aria-label={t('comments.send')} disabled={!canSend(words)} className={`absolute end-1.5 bottom-1.5 flex size-8 items-center justify-center rounded-full bg-brand-600 text-white hover:bg-brand-700 disabled:bg-zinc-200 disabled:text-zinc-500 ${RING}`}>
          <Icon name="send" />
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          comments.attach(box, [...(e.target.files ?? [])])
          // The same file can be picked again.
          e.target.value = ''
          field.current?.focus({ preventScroll: true })
        }}
      />
      <PendingFiles brandId={comments.brandId} files={words?.files ?? []} onRemove={(id) => comments.detach(box, id)} onRetry={(file) => comments.retryFile(box, file)} />
    </form>
  )
}

function ReplyBox({ comments, comment }: { comments: SlideComments; comment: SlideComment }) {
  const { t } = useI18n()
  return <Composer key={comment.id} comments={comments} box={comment.id} label={t('comments.reply')} onSend={() => comments.sendReply(comment.id)} focus={comments.view.kind === 'thread' && comments.view.reply} />
}

function ResolveButton({ comments, comment }: { comments: SlideComments; comment: SlideComment }) {
  const { t } = useI18n()
  return (
    <button type="button" className={TEXT_BUTTON} onClick={() => (comment.resolvedAt ? comments.reopen(comment) : comments.resolve(comment))}>
      {!comment.resolvedAt && <Icon name="check" />}
      {t(comment.resolvedAt ? 'comments.reopen' : 'comments.resolve')}
    </button>
  )
}

const NUMBER = 'flex size-[26px] flex-none items-center justify-center rounded-[13px] rounded-es-[4px] text-xs font-bold tabular-nums'

function Avatar({ author, name }: { author: SlideCommentMessage['author']; name: string }) {
  const circle = 'flex size-[26px] flex-none items-center justify-center rounded-full text-xs font-semibold'
  const agent = author.kind === 'user' ? null : actorPresentation(author)
  if (agent?.isGlendy) return <span aria-hidden className={`${circle} bg-brand-50`}><GlendyMark size={22} animated={false} /></span>
  return <span aria-hidden className={`${circle} ${agent ? `${agent.bg} text-white` : 'bg-brand-100 text-brand-700'}`}>{[...name][0]?.toUpperCase()}</span>
}

function Message({ comments, comment, message }: { comments: SlideComments; comment: SlideComment; message: SlideCommentMessage }) {
  const i18n = useI18n()
  const { t } = i18n
  const { author, id, text } = message
  const mine = author.kind === 'user'
  // Only the owner opens a board, so a person is always them, by the name the rest of the app shows.
  const name = mine ? comments.me || author.name : actorPresentation(author).label
  const editing = comments.words[editKey(id)]
  const first = id === comment.id
  const number = comment.resolvedAt ? 'bg-zinc-200 text-zinc-600' : isWaiting(comment) ? 'bg-brand-600 text-white' : 'bg-white text-brand-700 ring-2 ring-brand-600 ring-inset'
  return (
    <div className="group/message mt-2.5 flex gap-2.5 text-sm leading-[1.45] first:mt-0">
      {first ? <span aria-hidden className={`${NUMBER} ${number}`}>{comment.slideId === null ? <Icon name="comment" className="size-3.5" /> : comment.number}</span> : <Avatar author={author} name={name} />}
      <div className="min-w-0 flex-1">
        <div className="flex min-h-[26px] items-center gap-1.5 text-xs text-zinc-500">
          <bdi className="truncate text-[13px] font-semibold text-zinc-900">{name}</bdi>
          <span className="flex-none">{ago(i18n, message.createdAt)}</span>
          {mine && !comment.resolvedAt && !editing && (
            <span className="-my-2 ms-auto flex opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100 max-lg:opacity-100 pointer-coarse:opacity-100">
              <IconButton icon="edit" label={t('comments.edit')} onClick={() => comments.type(editKey(id), text)} />
              <IconButton icon="trash" label={t('comments.remove')} onClick={() => comments.remove(comment, id)} />
            </span>
          )}
        </div>
        {editing ? (
          <textarea
            // An edit that failed to save comes back by itself, and must not take the focus from what the creator does now.
            autoFocus={!editing.retry}
            onFocus={(e) => e.currentTarget.select()}
            dir="auto"
            aria-label={t('comments.editLabel')}
            maxLength={MAX_COMMENT}
            value={editing.text}
            onChange={(e) => comments.type(editKey(id), e.target.value)}
            onBlur={() => comments.sendEdit(id, text)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                e.currentTarget.blur()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                comments.dropWords(editKey(id))
              }
            }}
            className={`${TEXTAREA} field-sizing-content max-h-40 resize-none rounded-2xl px-3 py-2 text-base leading-[1.45] lg:text-sm`}
          />
        ) : (
          text && <p dir="auto" className="break-words whitespace-pre-wrap text-zinc-800">{text}</p>
        )}
        {!text && !editing && !message.attachments.length && <p className="text-zinc-500">{t('comments.filesDeleted')}</p>}
        <Attachments brandId={comments.brandId} files={message.attachments} />
      </div>
    </div>
  )
}

/** `alone`: the only thread in a phone's drawer, whose header and footer hold Resolve and the reply box. */
function Thread({ comments, comment, alone = false }: { comments: SlideComments; comment: SlideComment; alone?: boolean }) {
  const { t } = useI18n()
  const { messages, resolvedAt } = comment
  const open = comments.view.kind === 'thread' && comments.view.id === comment.id
  const hidden = open ? 0 : messages.length - 2
  const show = (message: SlideCommentMessage) => <Message key={message.id} comments={comments} comment={comment} message={message} />
  const look = open ? 'border-brand-500 ring-3 ring-brand-100' : resolvedAt ? 'border-zinc-200 bg-zinc-50' : 'cursor-pointer border-zinc-200 hover:border-zinc-300'
  return (
    <article
      aria-label={commentName(t, comments, comment)}
      data-open={open || undefined}
      // Reply does the same for the keyboard.
      onClick={(e) => !open && !resolvedAt && !(e.target as Element).closest('button, textarea') && comments.openThread(comment.id)}
      className={alone ? '' : `mt-2 rounded-[20px] border px-3 py-2.5 ${look}`}
    >
      {hidden > 0 ? (
        <>
          {show(messages[0])}
          <button type="button" onClick={() => comments.openThread(comment.id)} className={`ms-[26px] mt-2 block rounded-full px-2.5 py-1 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 ${RING}`}>
            {t('comments.moreReplies', { count: hidden })}
          </button>
          {show(messages[messages.length - 1])}
        </>
      ) : (
        messages.map(show)
      )}
      {!alone && (
        <>
          {open && !resolvedAt && (
            <div className="ms-9 mt-2.5">
              <ReplyBox comments={comments} comment={comment} />
            </div>
          )}
          <div className="ms-[26px] mt-1.5 flex gap-1">
            {!open && !resolvedAt && (
              <button type="button" className={TEXT_BUTTON} onClick={() => comments.openThread(comment.id, true)}>
                {t('comments.reply')}
              </button>
            )}
            <ResolveButton comments={comments} comment={comment} />
          </div>
        </>
      )}
    </article>
  )
}

function Draft({ comments, alone = false }: { comments: SlideComments; alone?: boolean }) {
  const { t } = useI18n()
  const { view } = comments
  if (view.kind !== 'draft') return null
  const { slideId, x, y } = view.spot
  return (
    <article data-open aria-label={t('comments.newPin')} className={`flex gap-2.5 ${alone ? '' : 'mt-2 rounded-[20px] border border-brand-500 px-3 py-2.5 ring-3 ring-brand-100'}`}>
      <span aria-hidden className={`${NUMBER} mt-2 bg-brand-600 text-white`}>{slideId === null ? <Icon name="comment" className="size-3.5" /> : nextNumber(comments, slideId)}</span>
      <div className="min-w-0 flex-1">
        <Composer
          // A pin dropped somewhere else takes the focus back to the box.
          key={`${slideId}:${x}:${y}`}
          comments={comments}
          box={draftKey(view.commentId)}
          label={t('comments.add')}
          onSend={comments.sendDraft}
          focus
        />
      </div>
    </article>
  )
}

/** The threads by place, the board first, or on a phone the one that is open. `covering`: over the tool panel, where the inspector goes when there is no room beside the board. */
export function CommentPanel({ comments, covering }: { comments: SlideComments; covering: boolean }) {
  const { t } = useI18n()
  const { view, thread, desktop, list, showResolved, setDrawerHeight } = comments
  const [drawer, size] = useSize<HTMLElement>()
  useEffect(() => {
    setDrawerHeight(size.height)
    return () => setDrawerHeight(0)
  }, [size.height, setDrawerHeight])

  const alone = !desktop && (view.kind === 'thread' || view.kind === 'draft')
  const resolved = list.filter((c) => c.resolvedAt).length
  const shown = (slideId: string | null) => list.filter((c) => c.slideId === slideId && (showResolved || !c.resolvedAt))
  const draftOn = view.kind === 'draft' ? view.spot.slideId : undefined
  const groups = comments.places.filter((p) => shown(p.id).length > 0 || p.id === draftOn)

  // The end of the open thread, with its reply box and Resolve, stays in view.
  const scroller = useRef<HTMLDivElement>(null)
  const openKey = view.kind === 'thread' ? view.id : view.kind === 'draft' ? view.commentId : view.kind
  const box = view.kind === 'draft' ? draftKey(openKey) : openKey
  const typed = comments.words[box]
  useLayoutEffect(() => {
    const area = scroller.current
    const open = area?.querySelector('[data-open]')?.getBoundingClientRect()
    if (!area || !open) return
    const bounds = area.getBoundingClientRect()
    const below = open.bottom + 16 - bounds.bottom
    if (below > 0) area.scrollTop += below
    else if (open.top < bounds.top) area.scrollTop -= bounds.top - open.top + 8
  }, [openKey, draftOn, typed?.text, typed?.files?.length, thread?.messages.length, size.height])

  let footer: ReactNode = null
  if (alone) footer = thread && !thread.resolvedAt && <ReplyBox comments={comments} comment={thread} />
  else if (comments.waiting > 0) footer = <AddressComments comments={comments} className="w-full" />
  const place = !desktop
    ? 'absolute inset-x-0 bottom-0 z-30 max-h-[58dvh] rounded-t-3xl shadow-[0_-8px_40px_rgb(24_24_27/0.18)] motion-safe:duration-200 motion-safe:starting:translate-y-full'
    : `border-zinc-100 motion-safe:duration-200 motion-safe:starting:opacity-0 ${covering ? 'absolute inset-y-0 start-20 z-20 w-[320px] border-e' : 'w-[340px] shrink-0 border-s motion-safe:starting:translate-x-8 motion-safe:rtl:starting:-translate-x-8'}`
  return (
    <>
      {!desktop && <div aria-hidden onClick={comments.close} className="absolute inset-0 z-30" />}
      <aside
        ref={drawer}
        data-comments
        aria-label={t('comments.title')}
        // Anywhere in the panel: a file dropped beside the box would open in place of the editor.
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          if (view.kind === 'draft' || (thread && !thread.resolvedAt)) comments.attach(box, [...e.dataTransfer.files])
        }}
        className={`flex flex-col bg-white motion-safe:transition-[translate,opacity] motion-safe:ease-out ${place}`}
      >
        {!desktop && <span aria-hidden className="mx-auto mt-2 h-1 w-10 flex-none rounded-full bg-zinc-200" />}
        <header className="flex flex-none items-center gap-1 pt-3 pe-3 pb-1 ps-4">
          {alone && view.kind === 'thread' && (
            <span className="-ms-2.5">
              <IconButton icon="back" label={t('comments.back')} onClick={comments.openList} className="rtl:-scale-x-100" />
            </span>
          )}
          <h2 className="me-auto truncate font-semibold">{alone && comments.spot ? placeName(t, comments, comments.spot.slideId) : t('comments.title')}</h2>
          {alone && thread && <ResolveButton comments={comments} comment={thread} />}
          {!alone && resolved > 0 && (
            <button type="button" aria-pressed={showResolved} onClick={comments.toggleResolved} className={TEXT_BUTTON}>
              {t(showResolved ? 'comments.hideResolved' : 'comments.showResolved', { number: resolved })}
            </button>
          )}
          <IconButton icon="close" label={t('common.close')} onClick={comments.close} />
        </header>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4">
          {alone ? (
            thread ? <Thread comments={comments} comment={thread} alone /> : <Draft comments={comments} alone />
          ) : groups.length === 0 ? (
            <p className="pt-1 text-sm text-zinc-600">{t('comments.empty')}</p>
          ) : (
            groups.map(({ id }) => (
              <section key={id ?? 'board'} className="mt-4 first:mt-1">
                <h3 className="text-xs font-semibold text-zinc-600">{placeName(t, comments, id)}</h3>
                {shown(id).map((c) => <Thread key={c.id} comments={comments} comment={c} />)}
                {id === draftOn && <Draft comments={comments} />}
              </section>
            ))
          )}
        </div>
        {footer && <div className="flex-none border-t border-zinc-100 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </aside>
    </>
  )
}
