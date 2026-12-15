// Glendy's chat (docs/design/slide-takes.md): one per carousel, the same in the editor and in every slide's room. The
// conversation that wrote the draft comes first, then every ask: the creator's message with the slides or versions it
// is about as chips, and Glendy's answer with how its rounds are doing and, once a round is done, its versions as cards that open their slide's room.
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { buttonClass, INPUT, TEXTAREA } from '#/components/ui'
import type { TakeError } from '#/lib/carousel'
import type { Aspect, Slide } from '#/lib/carousel-doc'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import type { QuestionsView } from '#/lib/questions'
import { withSent, type AskRound, type ChatTake, type ChatView, type SentAsk, type ShownTurn, type TurnView } from '#/lib/takes'
import { Conversation } from './conversation'
import { draftEchoes, QuestionsCard, QuestionsEcho, useQuestions } from './questions'

const TURN_ERRORS: Record<TakeError, string> = {
  takes_failed: `${siteConfig.name} couldn't come up with versions just then.`,
  render_failed: `${siteConfig.name} couldn't draw those versions just then.`,
}

const ERRORS: Record<string, string> = {
  not_found: 'That slide or version is gone. It may have been deleted.',
  not_draft: "This carousel can't be changed right now.",
  take_not_ready: 'That version is still being written. Pick it once it is done.',
  not_failed: 'That version is already done.',
  invalid_op: `${siteConfig.name} couldn't put that version in. The slide may have changed.`,
  nothing_to_undo: 'Nothing to undo.',
  conflict: `The slide changed since, so ${siteConfig.name} can't undo it.`,
  unreachable: `${siteConfig.name} couldn't reach the server. Try again.`,
}

/** What to tell the creator about an error code from an ask, a version or an undo. */
export const chatError = (error: string) => ERRORS[error] ?? ERRORS.unreachable

/** Why a message never reached Glendy, under it as in iMessage. Its Try again sits right after. */
const sendError = (error: string) => (error in ERRORS && error !== 'unreachable' ? ERRORS[error] : 'Not delivered')

export const CHIP = 'rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700'

export type ChatCarousel = { id: string; conversionId: string; aspect: Aspect; slides: Slide[] }

export type GlendyChatProps = {
  chat: ChatView
  carousel: ChatCarousel
  /** "My video · TikTok · 0:48", under the creator's first message. */
  videoLine?: string
  /** Glendy's note once the draft is ready, after the conversation that wrote it. */
  summary?: ReactNode
  /** In a slide's room: the slide, the chip for one of its takes, such as "R1 · Big number", and the take the slide uses. */
  room?: { slideId: string; label: (takeId: string) => string; inUseTakeId: string | null }
  /** In a slide's room: the picked takes the next message starts from. */
  parentTakeIds?: string[]
  /** Above the composer: what the next message is about. */
  composerChips?: ReactNode
  /** A message to send with one click while there is nothing to say yet, such as "Show me new versions". */
  starter?: string
  spotlight?: { open: boolean; onOpen: () => void; onClose: () => void; context: string; slideId: string | null }
  spotlightInputRef?: Ref<HTMLInputElement>
  placeholder: string
  error?: string | null
  /** Sends an ask. Resolves to the error code it failed with, or null once the chat has it. */
  onSend: (ask: SentAsk) => Promise<string | null>
  /** Whether this chat can ask a failed turn again. */
  canRetry: (turn: TurnView) => boolean
  /** After the creator answers Glendy's questions: read the chat again. */
  onAnswered: () => void
}

function roundProgress(round: AskRound) {
  const { takes } = round
  if (!takes.length) return null
  const count = (status: string) => takes.filter((t) => t.status === status).length
  if (count('ready') === takes.length) return { busy: false, text: `✓ ${plural(takes.length, 'version')} in Round ${round.number}` }
  const parts = [[count('ready'), 'ready'], [count('writing'), 'writing'], [count('failed'), 'couldn’t be made']] as const
  return { busy: count('writing') > 0, text: parts.flatMap(([n, word]) => (n ? [`${n} ${word}`] : [])).join(' · ') }
}

const DOT_DELAYS = ['', '[animation-delay:150ms]', '[animation-delay:300ms]']

/** Glendy's typing bubble while it works out an answer, as in iMessage. */
function Typing() {
  return (
    <p role="status" aria-label={`${siteConfig.name} is typing`} className="flex w-fit items-center gap-1 rounded-2xl rounded-tl-md bg-brand-50 px-3.5 py-3">
      {DOT_DELAYS.map((delay) => (
        <span key={delay} aria-hidden className={`size-2 rounded-full bg-brand-500 motion-safe:animate-typing ${delay}`} />
      ))}
    </p>
  )
}

function VersionCard({ take, round, carousel, slideNumber }: { take: ChatTake; round: AskRound; carousel: ChatCarousel; slideNumber: number }) {
  const open = {
    to: '/carousels/$conversionId/$carouselId/slides/$slideId',
    params: { conversionId: carousel.conversionId, carouselId: carousel.id, slideId: take.slideId },
    search: { take: take.id },
  } as const
  return (
    <Link
      {...open}
      aria-label={`View edits: ${take.name}, slide ${slideNumber}`}
      className="group flex items-center gap-3 rounded-2xl border border-zinc-200 py-2 pr-3 pl-2 transition-colors hover:border-brand-200 hover:bg-brand-50/50 focus-visible:outline-2 focus-visible:outline-brand-500"
    >
      {take.slide && (
        <span className="shrink-0 overflow-hidden rounded-lg shadow-soft">
          <CarouselSlide slide={take.slide} aspect={carousel.aspect} width={44} photoSrc={(id) => photoUrl(carousel.conversionId, id)} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{take.name}</span>
        <span className="block text-xs text-zinc-500">
          Round {round.number} · slide {slideNumber}
          {take.inUse && <span className="font-semibold text-brand-700"> · in the carousel</span>}
        </span>
      </span>
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors group-hover:bg-brand-50 group-hover:text-brand-700">
        <svg viewBox="0 0 16 16" aria-hidden className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 3.5 4.5 4.5L6 12.5" />
        </svg>
      </span>
    </Link>
  )
}

type TurnProps = Pick<GlendyChatProps, 'carousel' | 'room'> & { turn: ShownTurn; questions: QuestionsView[]; again: (() => void) | null }

function Turn({ turn, carousel, room, questions, again }: TurnProps) {
  const slideNumber = (slideId: string) => carousel.slides.findIndex((s) => s.id === slideId) + 1
  const slideChip = (slideId: string) => (slideNumber(slideId) ? [`Slide ${slideNumber(slideId)}`] : [])
  // A sent ask with nothing picked starts from the take the slide uses, as the server's copy will say.
  const parents = turn.parentTakeIds.length ? turn.parentTakeIds : room?.inUseTakeId ? [room.inUseTakeId] : []
  const chips =
    turn.slideId === null
      ? turn.rounds.flatMap((r) => slideChip(r.slideId))
      : turn.slideId === room?.slideId && parents.length
        ? parents.map(room.label)
        : slideChip(turn.slideId)
  const several = turn.rounds.length > 1
  return (
    <>
      <li className="ml-auto flex w-fit max-w-[85%] flex-col items-end gap-1">
        <span className="flex flex-wrap justify-end gap-1">
          {chips.map((chip, i) => (
            <span key={i} className={CHIP}>
              {chip}
            </span>
          ))}
        </span>
        <div className="flex items-center gap-1.5">
          <p className="rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm">{turn.text}</p>
          {turn.sendError && (
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
              !
            </span>
          )}
        </div>
        {turn.sendError && (
          <p className="text-xs text-red-700">
            {sendError(turn.sendError)}
            {again && (
              <>
                {' · '}
                <button type="button" onClick={again} className="font-semibold underline underline-offset-2 hover:text-red-900">
                  Try again
                </button>
              </>
            )}
          </p>
        )}
      </li>
      {questions.map((q) => (
        <QuestionsEcho key={q.id} view={q} />
      ))}
      {!turn.sendError && (
        <li className="space-y-1.5 text-sm">
          {turn.status === 'planning' && questions.at(-1)?.status !== 'waiting' && <Typing />}
          {turn.status === 'failed' && (
            <p className="text-red-700">
              {TURN_ERRORS[turn.errorCode ?? 'takes_failed']}{' '}
              {again && (
                <button type="button" onClick={again} className="font-semibold underline underline-offset-2 hover:text-red-900">
                  Try again
                </button>
              )}
            </p>
          )}
          {turn.reply && <p className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-zinc-800">{turn.reply}</p>}
          {turn.rounds.map((round) => {
            const status = roundProgress(round)
            return (
              status && (
                <p key={round.requestId} className={status.busy ? 'text-brand-700' : 'text-zinc-600'}>
                  {several && `Slide ${slideNumber(round.slideId)} · `}
                  {status.text}
                </p>
              )
            )
          })}
          {turn.rounds.flatMap((round) =>
            round.takes.some((t) => t.status === 'writing')
              ? []
              : round.takes
                  .filter((t) => t.status === 'ready')
                  .map((take) => <VersionCard key={take.id} take={take} round={round} carousel={carousel} slideNumber={slideNumber(round.slideId)} />),
          )}
        </li>
      )}
    </>
  )
}

export function GlendyChat({ chat, carousel, videoLine, summary, room, parentTakeIds = [], composerChips, starter, placeholder, spotlight, spotlightInputRef, error, onSend, canRetry, onAnswered }: GlendyChatProps) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  // Asks shown before the chat has them: the server's copy, under the same request key, takes each one's place.
  const [sent, setSent] = useState<SentAsk[]>([])
  const turns = withSent(chat.turns, sent)
  const asked = useQuestions(carousel.id, chat.questions, onAnswered)
  // Reply in chat brings the composer back for these questions: what is sent answers them.
  const [replyingTo, setReplyingTo] = useState<string | null>(null)
  const replying = !!asked.open && replyingTo === asked.open.id
  const planning = turns.at(-1)?.status === 'planning' && !asked.open
  // Sending again keeps the request key, so a send that reached the server makes no second ask.
  const deliver = async (ask: SentAsk) => {
    setSent((now) => [...now.filter((a) => a.requestKey !== ask.requestKey), { ...ask, error: null }])
    const failed = await onSend(ask)
    if (failed) setSent((now) => now.map((a) => (a.requestKey === ask.requestKey ? { ...a, error: failed } : a)))
  }
  const ask = (text: string, parents: string[], slideId = room?.slideId ?? spotlight?.slideId ?? null) =>
    void deliver({ requestKey: crypto.randomUUID(), slideId, text, parentTakeIds: parents, createdAt: new Date(), error: null })
  const again = (turn: ShownTurn) => {
    const unsent = turn.sendError && sent.find((a) => a.requestKey === turn.requestKey)
    if (unsent) return () => void deliver(unsent)
    return turn.status === 'failed' && canRetry(turn) ? () => ask(turn.text, turn.parentTakeIds, spotlight ? turn.slideId : undefined) : null
  }
  const send = async (text: string) => {
    if (!text.trim() || sending || planning) return
    if (!asked.open) {
      setDraft('')
      return ask(text.trim(), parentTakeIds)
    }
    setSending(true)
    if (await asked.answer({ kind: 'reply', text: text.trim() })) setDraft('')
    setSending(false)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(draft)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e)
  }
  const conversation = (
    <Conversation messages={chat.messages} videoLine={videoLine} after={draftEchoes(chat.messages, chat.questions)}>
      {summary && <li>{summary}</li>}
      {turns.map((turn) => (
        <Turn key={turn.requestKey} turn={turn} carousel={carousel} room={room} again={again(turn)} questions={chat.questions.filter((q) => q.askId === turn.id)} />
      ))}
    </Conversation>
  )
  const questions = asked.open && !replying && (
    <QuestionsCard key={asked.open.id} view={asked.open} onAnswer={asked.answer} onReply={() => setReplyingTo(asked.open?.id ?? null)} error={asked.error} />
  )
  if (spotlight) {
    const blocked = Boolean(questions)
    return (
      <>
        <div hidden={!spotlight.open} className="max-h-[min(32rem,50dvh)] space-y-3 overflow-y-auto px-4 pt-3 pb-2 motion-safe:animate-flyout-in" id="glendy-spotlight-conversation">
          <div className="flex justify-end">
            <button type="button" className={`${buttonClass('secondary', 'sm')} h-7 px-2 text-xs sm:h-7`} onClick={spotlight.onClose}>Collapse</button>
          </div>
          <div className="max-h-[min(20rem,35dvh)] overflow-y-auto">{conversation}</div>
          {questions}
          {asked.open && replying && (
            <button type="button" onClick={() => setReplyingTo(null)} className={`${CHIP} px-3 py-1`}>Show questions</button>
          )}
          {(asked.error || error) && <p role="alert" className="text-sm text-red-700">{asked.error || error}</p>}
        </div>
        <form onSubmit={blocked ? (event) => event.preventDefault() : submit} className="flex items-center gap-1.5 p-1.5 sm:gap-2">
          <button type="button" aria-label={`Open ${siteConfig.name} conversation`} aria-expanded={spotlight.open} aria-controls="glendy-spotlight-conversation"
            onClick={spotlight.onOpen} className={`${buttonClass('secondary', 'sm')} aspect-square shrink-0 bg-white px-0`}>
            <GlendyMark size={26} mood={planning ? 'thinking' : 'idle'} />
          </button>
          <input ref={spotlightInputRef} aria-label={`Message ${siteConfig.name}`} placeholder={blocked ? 'Questions waiting…' : placeholder}
            value={draft} onChange={(event) => setDraft(event.target.value)} onFocus={spotlight.onOpen}
            readOnly={sending || blocked} maxLength={1000} className={`${INPUT} min-w-0 border-transparent px-2 text-sm focus:ring-0`} />
          <span className={`${CHIP} shrink-0`}>{spotlight.context}</span>
          <button type="submit" className={`${buttonClass('primary', 'sm')} shrink-0 px-3`} disabled={!draft.trim() || planning || sending || blocked}>Send</button>
        </form>
      </>
    )
  }
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">{conversation}</div>
      {questions || (
        <form onSubmit={submit} className="space-y-2 border-t border-zinc-100 pt-3">
          {asked.open && (
            <button type="button" onClick={() => setReplyingTo(null)} className={`${CHIP} inline-flex h-7 items-center gap-1 px-3 text-xs`}>
              {plural(asked.open.questions.length, 'question')} waiting ↑
            </button>
          )}
          {starter && !asked.open && (
            <button type="button" disabled={sending || planning} onClick={() => void send(starter)} className={buttonClass('secondary', 'sm')}>
              {starter}
            </button>
          )}
          {(asked.open ? asked.error : error) && (
            <p role="alert" className="text-sm text-red-700">
              {asked.open ? asked.error : error}
            </p>
          )}
          {composerChips}
          <textarea
            aria-label={`Message ${siteConfig.name}`}
            // Back from the questions card (Esc or Reply in chat): the creator is here to type.
            autoFocus={!!asked.open}
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            disabled={sending}
            maxLength={1000}
            placeholder={placeholder}
            className={`${TEXTAREA} resize-none text-sm`}
          />
        </form>
      )}
    </div>
  )
}
