// Glendy's chat (docs/design/slide-takes.md): one per carousel, the same in the editor and in every slide's room. The
// conversation that wrote the draft comes first, then every ask: the creator's message with the slides or versions it
// is about as chips, and Glendy's answer with how its rounds are doing and, once a round is done, its versions as cards.
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { buttonClass, TEXTAREA } from '#/components/ui'
import type { TakeError } from '#/lib/carousel'
import type { Aspect, Slide } from '#/lib/carousel-doc'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import type { AskRound, ChatTake, ChatView, TurnView } from '#/lib/takes'
import { Conversation } from './conversation'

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

export const CHIP = 'rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700'

export type ChatCarousel = { id: string; conversionId: string; aspect: Aspect; slides: Slide[] }

type GlendyChatProps = {
  chat: ChatView
  carousel: ChatCarousel
  /** "My video · TikTok · 0:48", under the creator's first message. */
  videoLine?: string
  /** Glendy's note once the draft is ready, after the conversation that wrote it. */
  summary?: ReactNode
  /** In a slide's room: the slide, and the chip for one of its takes, such as "R1 · Big number". */
  room?: { slideId: string; label: (takeId: string) => string }
  /** Above the composer: what the next message is about. */
  composerChips?: ReactNode
  /** A message to send with one click while there is nothing to say yet, such as "Show me new versions". */
  starter?: string
  placeholder: string
  error: string | null
  onSend: (text: string) => Promise<boolean>
  /** Sends a failed ask again, or null when this chat can't. */
  retry: (turn: TurnView) => (() => void) | null
  onUse: (take: ChatTake) => void
}

function roundProgress(round: AskRound) {
  const { takes } = round
  if (!takes.length) return null
  const count = (status: string) => takes.filter((t) => t.status === status).length
  if (count('ready') === takes.length) return { busy: false, text: `✓ ${plural(takes.length, 'version')} in Round ${round.number}` }
  const parts = [[count('ready'), 'ready'], [count('writing'), 'writing'], [count('failed'), 'couldn’t be made']] as const
  return { busy: count('writing') > 0, text: parts.flatMap(([n, word]) => (n ? [`${n} ${word}`] : [])).join(' · ') }
}

function Thinking() {
  return (
    <p className="flex items-center gap-2.5 font-medium text-zinc-900">
      <span className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
      Thinking…
    </p>
  )
}

function VersionCard({ take, round, carousel, slideNumber, onUse }: { take: ChatTake; round: AskRound; carousel: ChatCarousel; slideNumber: number; onUse: (take: ChatTake) => void }) {
  const open = {
    to: '/carousels/$conversionId/$carouselId/slides/$slideId',
    params: { conversionId: carousel.conversionId, carouselId: carousel.id, slideId: take.slideId },
    search: { take: take.id },
  } as const
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-zinc-200 p-2.5">
      {take.slide && (
        <Link {...open} tabIndex={-1} aria-hidden className="shrink-0 overflow-hidden rounded-lg shadow-soft">
          <CarouselSlide slide={take.slide} aspect={carousel.aspect} width={56} photoSrc={(id) => photoUrl(carousel.conversionId, id)} />
        </Link>
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <Link {...open} className="block rounded-md focus-visible:outline-2 focus-visible:outline-brand-500">
          <span className="block truncate text-sm font-semibold">{take.name}</span>
          <span className="block text-xs text-zinc-500">
            Round {round.number} · slide {slideNumber}
          </span>
        </Link>
        {take.inUse ? (
          <p className="text-xs font-semibold text-brand-700">In the carousel</p>
        ) : (
          <button type="button" onClick={() => onUse(take)} className={buttonClass('primary', 'sm')}>
            Use this version
          </button>
        )}
      </div>
    </div>
  )
}

function Turn({ turn, carousel, room, retry, onUse }: Pick<GlendyChatProps, 'carousel' | 'room' | 'retry' | 'onUse'> & { turn: TurnView }) {
  const slideNumber = (slideId: string) => carousel.slides.findIndex((s) => s.id === slideId) + 1
  const slideChip = (slideId: string) => (slideNumber(slideId) ? [`Slide ${slideNumber(slideId)}`] : [])
  const chips =
    turn.slideId === null ? turn.rounds.flatMap((r) => slideChip(r.slideId)) : turn.slideId === room?.slideId ? turn.parentTakeIds.map(room.label) : slideChip(turn.slideId)
  const again = turn.status === 'failed' ? retry(turn) : null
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
        <p className="rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm">{turn.text}</p>
      </li>
      <li className="space-y-1.5 text-sm">
        {turn.status === 'planning' && <Thinking />}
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
                .map((take) => <VersionCard key={take.id} take={take} round={round} carousel={carousel} slideNumber={slideNumber(round.slideId)} onUse={onUse} />),
        )}
      </li>
    </>
  )
}

export function GlendyChat({ chat, carousel, videoLine, summary, room, composerChips, starter, placeholder, error, onSend, retry, onUse }: GlendyChatProps) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const planning = chat.turns.at(-1)?.status === 'planning'
  const send = async (text: string) => {
    if (!text.trim() || sending || planning) return
    setSending(true)
    if (await onSend(text.trim())) setDraft('')
    setSending(false)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(draft)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e)
  }
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        <Conversation messages={chat.messages} videoLine={videoLine}>
          {summary && <li>{summary}</li>}
          {chat.turns.map((turn) => (
            <Turn key={turn.id} turn={turn} carousel={carousel} room={room} retry={retry} onUse={onUse} />
          ))}
        </Conversation>
      </div>
      <form onSubmit={submit} className="space-y-2 border-t border-zinc-100 pt-3">
        {starter && (
          <button type="button" disabled={sending || planning} onClick={() => void send(starter)} className={buttonClass('secondary', 'sm')}>
            {starter}
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {composerChips}
        <textarea
          aria-label={`Message ${siteConfig.name}`}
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
    </div>
  )
}
