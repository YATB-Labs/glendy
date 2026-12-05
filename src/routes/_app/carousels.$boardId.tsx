import { Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { BUSY_COPY, CAROUSEL_ERROR_COPY, Cover, STEPS, STEP_OF, SourceFailedCard, titleLine, useRefreshWhile, useStartCarousel } from '#/components/carousel'
import { Conversation } from '#/components/carousel-editor/conversation'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, TEXTAREA, buttonClass } from '#/components/ui'
import { MAX_REQUEST_CHARS, isFinal, isTaskActive, isTurnActive, isTurnBeforeDraft, type TurnView } from '#/lib/carousel'
import type { BoardView, SourceView } from '#/server/carousel/boards'
import type { CarouselListItem } from '#/server/carousel/carousels'
import { fetchBoard, fetchBoardChat, fetchCarousels, removeBoard, sendBoardMessage } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/carousels/$boardId')({
  loader: async ({ params: { boardId } }) => {
    const [result, chat, list] = await Promise.all([
      fetchBoard({ data: { boardId } }),
      fetchBoardChat({ data: { boardId } }),
      fetchCarousels({ data: { boardId, limit: 100 } }),
    ])
    if (!result.ok || !chat.ok || !list.ok) throw notFound()
    return { board: result.board, messages: chat.messages, turns: chat.turns, tasks: chat.tasks, carousels: list.carousels }
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  component: BoardPage,
})

// Often enough to follow Glendy's chat as it writes, from one read of the board.
const LIVE_MS = 1000

/**
 * The board: Glendy's chat on it, with each source processed as a step and each carousel Glendy started as one, and
 * its carousels as cards, each appearing once its task starts drafting it and opening to its editor. Under the chat, a
 * message box sends Glendy the creator's words once its last answer is done. A failed source shows its failure with Try
 * again and Pick another video. Polled while Glendy works.
 */
function BoardPage() {
  const { board, messages, turns, tasks, carousels } = Route.useLoaderData()
  // A board has one source for now.
  const source = board.sources.at(0)
  const newest = turns.at(0)
  // An older turn run again is under way too.
  const active = turns.find(isTurnActive) ?? null
  // A task run again outlives its turn.
  const working = Boolean(active) || tasks.some(isTaskActive)
  useRefreshWhile(working || (source !== undefined && !isFinal(source.status)), LIVE_MS)
  // A carousel shows once its task starts drafting it, so the ones past the cap wait in the chat.
  const queued = new Set(tasks.filter((t) => t.status === 'queued').map((t) => t.carouselId))
  const shown = carousels.filter((c) => !queued.has(c.id))
  // The board shows the video being processed and read while it is, and on an empty board until Glendy starts drafting.
  const starting =
    active &&
    ((source !== undefined && source.status !== 'ready') ||
      (!shown.length && (isTurnBeforeDraft(active) || !tasks.some((t) => t.turnId === active.id && t.status !== 'queued'))))
  const failed = source?.status === 'failed' && !active
  // Glendy's answer failed before it started a carousel, with the video ready.
  const turnFailed = !active && !failed && newest?.status === 'failed' ? newest : null
  // Glendy thinks until it starts a carousel, and while it writes a reply; between replies the turn only waits for its
  // carousels, which show on the board.
  const replying = active && (!tasks.some((t) => t.turnId === active.id) || messages.at(-1)?.thinking !== undefined)
  const waiting = active?.status === 'running' && replying ? 'Thinking' : active?.status === 'queued' ? 'Getting started' : undefined
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        ← Video to carousel
      </Link>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{board.title || source?.post.caption || 'Untitled video'}</h1>
          {source && <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(source.post)}</p>}
        </div>
        {!working && <DeleteBoard boardId={board.id} />}
      </div>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <aside aria-label={siteConfig.name} className={`flex max-h-[70vh] flex-col p-4 ${CARD}`}>
          <div className="mb-3 flex items-center gap-2">
            <GlendyMark size={32} mood={active ? 'thinking' : failed || turnFailed ? 'error' : 'idle'} />
            <span className="font-medium">{siteConfig.name}</span>
          </div>
          <div className="min-h-0 overflow-y-auto">
            {messages.length ? (
              <Conversation messages={messages} videoLine={source ? titleLine(source.post) : ''} waiting={waiting} follow />
            ) : (
              <p className="text-sm text-zinc-500">Nothing said here yet.</p>
            )}
          </div>
          <Composer key={board.id} boardId={board.id} busy={Boolean(active)} />
        </aside>
        <section aria-label="Carousels" className="min-w-0">
          {failed && source ? (
            <SourceFailedCard retry={{ boardId: board.id, turnId: newest?.status === 'failed' ? newest.id : undefined }} post={source.post} errorCode={source.errorCode} />
          ) : (
            <div className="space-y-4">
              {starting && source && <Processing source={source} />}
              {turnFailed && <TurnFailedCard boardId={board.id} turn={turnFailed} />}
              {shown.length > 0 && (
                <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  {shown.map((c) => (
                    <li key={c.id}>
                      <CarouselCard carousel={c} />
                    </li>
                  ))}
                </ul>
              )}
              {!working && !turnFailed && !shown.length && <Empty board={board} />}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

/**
 * The message box under Glendy's chat. Enter sends and Shift+Enter starts a new line. The creator can type while Glendy
 * answers, and sends once it is done: the board takes one message at a time. A send that fails keeps the words and
 * their id, so sending again can't post them twice.
 */
function Composer({ boardId, busy }: { boardId: string; busy: boolean }) {
  const send = useServerFn(sendBoardMessage)
  const router = useRouter()
  const [text, setText] = useState('')
  const [messageId, setMessageId] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const words = text.trim()
  const ready = words.length > 0 && !busy && !pending

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!ready) return
    setPending(true)
    setError(null)
    const result = await send({ data: { boardId, messageId, text: words } }).catch(() => null)
    if (result?.ok) {
      setText('')
      setMessageId(crypto.randomUUID())
      await router.invalidate().catch(() => {})
    } else setError(result?.error === 'busy' ? BUSY_COPY : `${siteConfig.name} didn't get that. Try sending it again.`)
    setPending(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit()
  }

  return (
    <form onSubmit={submit} className="mt-3 border-t border-zinc-100 pt-3">
      <label htmlFor="board-message" className="sr-only">
        Message {siteConfig.name}
      </label>
      <div className="flex items-end gap-2">
        <textarea
          id="board-message"
          rows={2}
          value={text}
          maxLength={MAX_REQUEST_CHARS}
          onChange={(e) => {
            setText(e.target.value)
            // New words are a new message.
            if (error) setMessageId(crypto.randomUUID())
            setError(null)
          }}
          onKeyDown={onKeyDown}
          placeholder={`Ask ${siteConfig.name} for another carousel…`}
          aria-describedby={busy ? 'board-message-busy' : undefined}
          className={`${TEXTAREA} resize-none py-2.5 text-sm`}
        />
        <button type="submit" disabled={!ready} className={`${buttonClass('primary', 'sm')} shrink-0`}>
          {pending ? 'Sending…' : 'Send'}
        </button>
      </div>
      {busy && (
        <p id="board-message-busy" className="mt-1.5 px-2 text-xs text-zinc-500">
          {siteConfig.name} is on your last message. Send once it's done.
        </p>
      )}
      <div className="mt-2 empty:hidden">
        <FormError message={error} />
      </div>
    </form>
  )
}

/** Before Glendy starts a carousel: the video's cover under a scan line, with its prep step. */
function Processing({ source }: { source: SourceView }) {
  const step = STEPS[STEP_OF[source.status === 'failed' ? 'queued' : source.status]]
  return (
    <div className={`flex flex-col items-center gap-4 p-8 text-center ${CARD}`}>
      <div className="relative w-40 overflow-hidden rounded-2xl bg-zinc-900 shadow-soft">
        <Cover post={source.post} className="w-full opacity-90" />
        <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan" />
      </div>
      <p role="status" className="text-sm text-zinc-600">
        {step}.
      </p>
      <p className="text-xs text-zinc-500">Your carousels show here once {siteConfig.name} starts drafting them.</p>
    </div>
  )
}

/** Glendy's answer that failed before it started a carousel, with Try again, which runs the turn again. */
function TurnFailedCard({ boardId, turn }: { boardId: string; turn: TurnView }) {
  const { start, pending, error } = useStartCarousel()
  return (
    <div className={`flex flex-wrap items-center justify-between gap-4 p-6 ${CARD}`}>
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-semibold tracking-tight">{siteConfig.name} couldn't answer</h2>
        <p role="alert" className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {CAROUSEL_ERROR_COPY[turn.errorCode === 'cancelled' || !turn.errorCode ? 'unknown' : turn.errorCode]}
        </p>
        <FormError message={error} />
      </div>
      <Button type="button" onClick={() => void start({ boardId, turnId: turn.id })} disabled={pending} className="w-auto!">
        {pending ? 'Starting…' : 'Try again'}
      </Button>
    </div>
  )
}

const CARD_STATUS: Record<CarouselListItem['status'], string | null> = { generating: 'Drafting…', failed: "Couldn't write it", draft: null }

/** A carousel on the board: its first slide, or Glendy at work on it, opening to its editor. */
function CarouselCard({ carousel }: { carousel: CarouselListItem }) {
  const status = CARD_STATUS[carousel.status]
  return (
    <Link
      to="/carousels/$boardId/$carouselId"
      params={{ boardId: carousel.boardId, carouselId: carousel.id }}
      className={`block overflow-hidden p-3 transition hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD}`}
    >
      <div className="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-xl bg-zinc-50">
        {carousel.cover ? (
          <div aria-hidden>
            <CarouselSlide slide={carousel.cover.slide} aspect={carousel.cover.aspect} width={160} photoSrc={(id) => photoUrl(carousel.boardId, id)} />
          </div>
        ) : (
          <GlendyMark size={48} mood={carousel.status === 'failed' ? 'error' : 'thinking'} />
        )}
      </div>
      <p className="mt-2 truncate text-sm font-medium text-zinc-900">{carousel.title || 'Untitled carousel'}</p>
      <p className={`truncate text-xs ${carousel.status === 'failed' ? 'text-red-700' : 'text-zinc-500'}`}>
        {status ?? `${carousel.slideCount ?? 0} slides`}
      </p>
    </Link>
  )
}

/** No carousels on the board: offer a new one. */
function Empty({ board }: { board: BoardView }) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-4 p-6 ${CARD}`}>
      <div className="flex min-w-0 items-center gap-3">
        <GlendyMark size={48} mood="idle" />
        <h2 className="text-xl font-semibold tracking-tight">No carousels here yet</h2>
      </div>
      <MakeSlides boardId={board.id} />
    </div>
  )
}

function DeleteBoard({ boardId }: { boardId: string }) {
  const remove = useServerFn(removeBoard)
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setPending(true)
    const result = await remove({ data: { boardId } }).catch(() => null)
    if (result) return navigate({ to: '/carousels' })
    setPending(false)
    setError(`${siteConfig.name} couldn't delete it. Try again.`)
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={buttonClass('secondary', 'sm')}>
        Delete
      </button>
    )
  }
  return (
    <div role="group" aria-label="Delete this board" className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-zinc-700">Delete this board and its photos?</span>
      <button type="button" onClick={confirm} disabled={pending} className={buttonClass('danger', 'sm')}>
        {pending ? 'Deleting…' : 'Yes, delete'}
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={buttonClass('secondary', 'sm')}>
        Cancel
      </button>
      <FormError message={error} />
    </div>
  )
}

function MakeSlides({ boardId }: { boardId: string }) {
  const { start, pending, error } = useStartCarousel()
  return (
    <>
      <button type="button" onClick={() => void start({ boardId })} disabled={pending} className={buttonClass('primary', 'sm')}>
        {pending ? 'Starting…' : 'Make slides'}
      </button>
      <FormError message={error} />
    </>
  )
}
