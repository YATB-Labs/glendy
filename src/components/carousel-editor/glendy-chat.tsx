// Glendy's chat (docs/design/slide-takes.md): one per carousel, the same in the editor and in every slide's room. The
// conversation that wrote the draft comes first, then every ask: the creator's message with the slides or versions it
// is about as chips, and Glendy's answer with how its rounds are doing and, once a round is done, its versions as cards that open their slide's room.
import { useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { buttonClass, INPUT, TEXTAREA } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import type { TakeError } from '#/lib/carousel'
import type { Aspect, Slide } from '#/lib/carousel-doc'
import type { QuestionsView } from '#/lib/questions'
import { withSent, type AskRound, type ChatTake, type ChatView, type SentAsk, type ShownTurn, type TurnView } from '#/lib/takes'
import { Conversation } from './conversation'
import { draftEchoes, QuestionsCard, QuestionsEcho, useQuestions } from './questions'

const TURN_ERRORS = {
  takes_failed: 'editorPanels.chatTakesFailed',
  render_failed: 'editorPanels.chatRenderFailed',
} as const satisfies Record<TakeError, PlainKey>

const ERRORS: Record<string, PlainKey> = {
  not_found: 'editorPanels.chatErrorNotFound',
  not_draft: 'editorPanels.chatErrorNotDraft',
  take_not_ready: 'editorPanels.chatErrorTakeNotReady',
  not_failed: 'editorPanels.chatErrorNotFailed',
  invalid_op: 'editorPanels.chatErrorInvalidOp',
  nothing_to_undo: 'editorPanels.chatErrorNothingToUndo',
  conflict: 'editorPanels.chatErrorConflict',
  hosted_ai_disabled: 'editorPanels.chatErrorAiDisabled',
  unreachable: 'editorPanels.chatErrorUnreachable',
}

/** What to tell the creator about an error code from an ask, a version or an undo. */
export const chatErrorKey = (error: string) => ERRORS[error] ?? ERRORS.unreachable

/** Why a message never reached Glendy, under it as in iMessage. Its Try again sits right after. */
const sendErrorKey = (error: string): PlainKey => (error in ERRORS && error !== 'unreachable' ? ERRORS[error] : 'editorPanels.chatNotDelivered')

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
  /** Shown while the chat has no draft conversation, turns or questions yet. */
  empty?: ReactNode
}

function roundProgress(round: AskRound, t: I18n['t']) {
  const { takes } = round
  if (!takes.length) return null
  const count = (status: string) => takes.filter((t) => t.status === status).length
  if (count('ready') === takes.length) return { busy: false, text: t('editorPanels.chatRoundDone', { count: takes.length, round: String(round.number) }) }
  const parts = [[count('ready'), 'editorPanels.chatVersionsReady'], [count('writing'), 'editorPanels.chatVersionsWriting'], [count('failed'), 'editorPanels.chatVersionsFailed']] as const
  return { busy: count('writing') > 0, text: parts.flatMap(([n, key]) => (n ? [t(key, { count: n })] : [])).join(' · ') }
}

const DOT_DELAYS = ['', '[animation-delay:150ms]', '[animation-delay:300ms]']

/** Glendy's typing bubble while it works out an answer, as in iMessage. */
function Typing() {
  const { t } = useI18n()
  return (
    <p role="status" aria-label={t('editorPanels.chatTyping')} className="flex w-fit items-center gap-1 rounded-2xl rounded-ss-md bg-brand-50 px-3.5 py-3">
      {DOT_DELAYS.map((delay) => (
        <span key={delay} aria-hidden className={`size-2 rounded-full bg-brand-500 motion-safe:animate-typing ${delay}`} />
      ))}
    </p>
  )
}

function VersionCard({ take, round, carousel, slideNumber }: { take: ChatTake; round: AskRound; carousel: ChatCarousel; slideNumber: number }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 py-2 pe-3 ps-2">
      {take.slide && (
        <span className="shrink-0 overflow-hidden rounded-lg shadow-soft">
          <CarouselSlide slide={take.slide} aspect={carousel.aspect} width={44} photoSrc={(id) => photoUrl(carousel.conversionId, id)} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{take.name}</span>
        <span className="block text-xs text-zinc-500">
          {t('editorPanels.chatRound', { number: round.number ?? '' })}
          {slideNumber > 0 ? ` · ${t('editorPanels.chatVersionSlide', { number: slideNumber })}` : ''}
          {take.inUse && <span className="font-semibold text-brand-700"> · {t('editorPanels.chatVersionInUse')}</span>}
        </span>
      </span>
    </div>
  )
}

type TurnProps = Pick<GlendyChatProps, 'carousel' | 'room'> & { turn: ShownTurn; questions: QuestionsView[]; again: (() => void) | null }

function Turn({ turn, carousel, room, questions, again }: TurnProps) {
  const { t } = useI18n()
  const slideNumber = (slideId: string) => carousel.slides.findIndex((s) => s.id === slideId) + 1
  const slideChip = (slideId: string) => (slideNumber(slideId) ? [t('editorPanels.slideNumber', { number: slideNumber(slideId) })] : [])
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
      <li className="ms-auto flex w-fit max-w-[85%] flex-col items-end gap-1">
        <span className="flex flex-wrap justify-end gap-1">
          {chips.map((chip, i) => (
            <span key={i} className={CHIP}>
              {chip}
            </span>
          ))}
        </span>
        <div className="flex items-center gap-1.5">
          <p dir="auto" className="rounded-2xl rounded-se-md bg-zinc-100 px-3 py-2 text-sm">{turn.text}</p>
          {turn.sendError && (
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
              !
            </span>
          )}
        </div>
        {turn.sendError && (
          <p className="text-xs text-red-700">
            {t(sendErrorKey(turn.sendError))}
            {again && (
              <>
                {' · '}
                <button type="button" onClick={again} className="font-semibold underline underline-offset-2 hover:text-red-900">
                  {t('common.retry')}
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
              {t(TURN_ERRORS[turn.errorCode ?? 'takes_failed'])}{' '}
              {again && (
                <button type="button" onClick={again} className="font-semibold underline underline-offset-2 hover:text-red-900">
                  {t('common.retry')}
                </button>
              )}
            </p>
          )}
          {turn.reply && <p className="rounded-2xl rounded-ss-md bg-brand-50 px-3 py-2 text-zinc-800">{turn.reply}</p>}
          {turn.rounds.map((round) => {
            const status = roundProgress(round, t)
            return (
              status && (
                <p key={round.requestId} className={status.busy ? 'text-brand-700' : 'text-zinc-600'}>
                  {several && `${t('editorPanels.slideNumber', { number: slideNumber(round.slideId) })} · `}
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

export function GlendyChat({ chat, carousel, videoLine, summary, room, parentTakeIds = [], composerChips, starter, placeholder, spotlight, spotlightInputRef, error, onSend, canRetry, onAnswered, empty }: GlendyChatProps) {
  const { t } = useI18n()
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
  const emptyShown = Boolean(empty && !summary && chat.messages.length === 0 && turns.length === 0 && chat.questions.length === 0)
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
            <button type="button" className={`${buttonClass('secondary', 'sm')} h-7 px-2 text-xs sm:h-7`} onClick={spotlight.onClose}>{t('editorPanels.chatCollapse')}</button>
          </div>
          <div className="max-h-[min(20rem,35dvh)] overflow-y-auto">{emptyShown ? empty : conversation}</div>
          {questions}
          {asked.open && replying && (
            <button type="button" onClick={() => setReplyingTo(null)} className={`${CHIP} px-3 py-1`}>{t('editorPanels.chatShowQuestions')}</button>
          )}
          {(asked.error || error) && <p role="alert" className="text-sm text-red-700">{asked.error || error}</p>}
        </div>
        <form onSubmit={blocked ? (event) => event.preventDefault() : submit} className="flex items-center gap-1.5 p-1.5 sm:gap-2">
          <button type="button" aria-label={t('editorPanels.chatOpen')} aria-expanded={spotlight.open} aria-controls="glendy-spotlight-conversation"
            onClick={spotlight.onOpen} className={`${buttonClass('secondary', 'sm')} aspect-square shrink-0 bg-white px-0`}>
            <GlendyMark size={26} mood={planning ? 'thinking' : 'idle'} />
          </button>
          <input ref={spotlightInputRef} aria-label={t('editorPanels.chatMessageLabel')} placeholder={blocked ? t('editorPanels.chatQuestionsWaitingPlaceholder') : placeholder}
            value={draft} onChange={(event) => setDraft(event.target.value)} onFocus={spotlight.onOpen}
            readOnly={sending || blocked} maxLength={1000} className={`${INPUT} min-w-0 border-transparent px-2 text-sm focus:ring-0`} />
          <span className={`${CHIP} shrink-0`}>{spotlight.context}</span>
          <button type="submit" className={`${buttonClass('primary', 'sm')} shrink-0 px-3`} disabled={!draft.trim() || planning || sending || blocked}>{t('editorPanels.chatSend')}</button>
        </form>
      </>
    )
  }
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">{emptyShown ? empty : conversation}</div>
      {questions || (
        <form onSubmit={submit} className="space-y-2 border-t border-zinc-100 pt-3">
          {asked.open && (
            <button type="button" onClick={() => setReplyingTo(null)} className={`${CHIP} inline-flex h-7 items-center gap-1 px-3 text-xs`}>
              {t('editorPanels.chatQuestionsWaiting', { count: asked.open.questions.length })}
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
          <div className="flex items-end gap-2">
            <textarea
              aria-label={t('editorPanels.chatMessageLabel')}
              // Back from the questions card (Esc or Reply in chat): the creator is here to type.
              autoFocus={!!asked.open}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              disabled={sending}
              maxLength={1000}
              placeholder={placeholder}
              className={`${TEXTAREA} min-w-0 flex-1 resize-none text-sm`}
            />
            <button type="submit" disabled={!draft.trim() || planning || sending} className={`${buttonClass('primary', 'sm')} shrink-0 lg:hidden`}>
              {t('editorPanels.chatSend')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
