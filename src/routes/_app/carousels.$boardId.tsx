import { Link, createFileRoute, notFound, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type Dispatch, type FormEvent, type KeyboardEvent, type SetStateAction } from 'react'
import {
  BUSY_COPY,
  CAROUSEL_ERROR_COPY,
  Cover,
  RemoveAndContinue,
  STEPS,
  STEP_OF,
  SourceFailedCard,
  sourcesLine,
  titleLine,
  useRefreshWhile,
  useStartCarousel,
  type ContinueTarget,
} from '#/components/carousel'
import { AddVideosSheet } from '#/components/add-videos-sheet'
import { BoardCanvas } from '#/components/board-canvas'
import { Conversation } from '#/components/carousel-editor/conversation'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, TEXTAREA, buttonClass } from '#/components/ui'
import { MAX_REQUEST_CHARS, isFinal, isTaskActive, isTurnActive, isTurnBeforeDraft, unsentSources, type TaskView, type TurnView } from '#/lib/carousel'
import { clickCanvas, slideTagLabel, type TagSource } from '#/lib/board-tags'
import type { BoardView, SourceView } from '#/server/carousel/boards'
import type { CanvasCarousel } from '#/server/carousel/carousels'
import { fetchBoard, fetchBoardCanvas, fetchBoardChat, removeBoard, removeBoardSource, sendBoardMessage } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/carousels/$boardId')({
  loader: async ({ params: { boardId } }) => {
    const [result, chat, canvas] = await Promise.all([fetchBoard({ data: { boardId } }), fetchBoardChat({ data: { boardId } }), fetchBoardCanvas({ data: { boardId } })])
    if (!result.ok || !chat.ok || !canvas.ok) throw notFound()
    return { board: result.board, messages: chat.messages, turns: chat.turns, tasks: chat.tasks, carousels: canvas.carousels }
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  component: BoardPage,
})

// Often enough to follow Glendy's chat as it writes, from one read of the board.
const LIVE_MS = 1000

/**
 * The board: Glendy's chat on it, with each source processed as a step and each carousel Glendy started as one, and
 * its carousels on a canvas (BoardCanvas), each appearing once its task starts drafting it and opening to its editor. Under the chat, a
 * message box sends Glendy the creator's words once its last answer is done, with what the creator tagged in the box or
 * on the canvas. A failed source shows its failure with Try again, and Remove and continue when the board has another
 * source or Pick another video when it has none; a turn or task that had more to read than the model takes names the
 * sources with Remove and continue on each. Polled while Glendy works.
 */
function BoardPage() {
  const { board, messages, turns, tasks, carousels } = Route.useLoaderData()
  const { sources } = board
  // The one the board is named after, and the first being processed while any is.
  const first = sources.at(0)
  const source = sources.find((s) => s.status !== 'ready') ?? first
  const newest = turns.at(0)
  // An older turn run again is under way too.
  const active = turns.find(isTurnActive) ?? null
  // A task run again outlives its turn.
  const working = Boolean(active) || tasks.some(isTaskActive)
  // The videos added since the last turn ended: the next message's turn processes them, and nothing does until then.
  const unsent = unsentSources(sources, turns)
  useRefreshWhile(working || sources.some((s) => !isFinal(s.status) && !unsent.includes(s)), LIVE_MS)
  // A carousel shows once its task starts drafting it, so the ones past the cap wait in the chat.
  // An edit task's carousel is on the board already, and stays while its edit waits.
  const queued = new Set(tasks.filter((t) => t.kind === 'create' && t.status === 'queued').map((t) => t.carouselId))
  const shown = carousels.filter((c) => !queued.has(c.id))
  // The board shows the video being processed and read while it is, and on an empty board until Glendy starts drafting.
  const starting =
    active &&
    ((source !== undefined && source.status !== 'ready') ||
      (!shown.length && (isTurnBeforeDraft(active) || !tasks.some((t) => t.turnId === active.id && t.status !== 'queued'))))
  // A video waiting for the next message hasn't been tried on this board yet, even if it failed on another.
  const failedSources = active ? [] : sources.filter((s) => s.status === 'failed' && !unsent.includes(s))
  const failed = failedSources.length > 0
  // More than the model reads at once: Glendy's answer, or a task it started, with what to run again without a source.
  // Not while a run continues, and not on a board with no video to remove: that one shows Try again below.
  const tooLarge = working || failed || !sources.length ? null : tooLargeTarget(board.id, newest, tasks)
  // Glendy's answer failed before it started a carousel, with the videos ready.
  const turnFailed = !active && !failed && !tooLarge && newest?.status === 'failed' ? newest : null
  // Glendy thinks until it starts a carousel, and while it writes a reply; between replies the turn only waits for its
  // carousels, which show on the board.
  const replying = active && (!tasks.some((t) => t.turnId === active.id) || messages.at(-1)?.thinking !== undefined)
  const waiting = active?.status === 'running' && replying ? 'Thinking' : active?.status === 'queued' ? 'Getting started' : undefined
  const taggable = carousels.flatMap((c) => (c.status === 'draft' ? [taggableOf(c)] : []))
  // The message box and the canvas share the tags, which start empty on each board.
  const [tags, setTags] = useState<PickedTag[]>([])
  const [tagsFor, setTagsFor] = useState(board.id)
  if (tagsFor !== board.id) {
    setTagsFor(board.id)
    setTags([])
  }
  // New carousel on the canvas copies the tagged slides, in the order they were tagged.
  const picked = tags.flatMap((t) => (t.kind === 'slide' ? [t.id] : []))
  /** A click on a carousel or slide on the canvas, by its key, or on empty canvas. Only drafted carousels tag. */
  function tagOnCanvas(key: string | null, shift: boolean) {
    const tag = key === null ? null : tagsOf(taggable).find((t) => t.key === key)
    if (tag !== undefined) setTags((list) => clickCanvas(list, tag && { ...tag, from: 'canvas' }, shift))
  }
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        ← Video to carousel
      </Link>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{board.title || (first ? first.post.caption || 'Untitled video' : 'From scratch')}</h1>
          {first && <p className="mt-0.5 truncate text-sm text-zinc-600">{sourcesLine(sources)}</p>}
        </div>
        {!working && <DeleteBoard boardId={board.id} />}
      </div>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <aside aria-label={siteConfig.name} className={`flex max-h-[70vh] flex-col p-4 ${CARD}`}>
          <div className="mb-3 flex items-center gap-2">
            <GlendyMark size={32} mood={active ? 'thinking' : failed || tooLarge || turnFailed ? 'error' : 'idle'} />
            <span className="font-medium">{siteConfig.name}</span>
          </div>
          <div className="min-h-0 overflow-y-auto">
            {messages.length ? (
              <Conversation messages={messages} videoLine={sourcesLine(sources)} waiting={waiting} follow />
            ) : (
              <p className="text-sm text-zinc-500">Nothing said here yet.</p>
            )}
          </div>
          <Composer key={board.id} board={board} unsent={unsent} busy={Boolean(active)} working={working} carousels={taggable} tags={tags} setTags={setTags} />
        </aside>
        <section aria-label="Carousels" className="min-w-0">
          {failed ? (
            <div className="space-y-4">
              {failedSources.map((s) => (
                <SourceFailedCard
                  key={s.id}
                  retry={{ boardId: board.id, turnId: newest?.status === 'failed' ? newest.id : undefined }}
                  post={s.post}
                  errorCode={s.errorCode}
                  removable={sources.length > 1 ? { sourceId: s.id } : undefined}
                />
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              {starting && <Processing source={source} />}
              {tooLarge && <TooLargeCard target={tooLarge} sources={sources} />}
              {turnFailed && <TurnFailedCard boardId={board.id} turn={turnFailed} />}
              {shown.length > 0 && (
                <BoardCanvas
                  key={board.id}
                  boardId={board.id}
                  carousels={shown}
                  tagged={new Set(tags.map((t) => t.key))}
                  onTag={tagOnCanvas}
                  picked={picked}
                  onStitched={() => setTags((list) => list.filter((t) => t.from !== 'canvas' && t.kind !== 'slide'))}
                />
              )}
              {!working && !turnFailed && !tooLarge && !shown.length && <Empty board={board} />}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

/** A drafted carousel the creator can tag, with its slides in order, each followed by its alternates, and each one's chip. */
type Taggable = { id: string; title: string; slides: { id: string; label: string }[] }

function taggableOf(c: CanvasCarousel): Taggable {
  const title = c.title || 'Untitled'
  const slides = c.slides.flatMap((s, i) => [
    { id: s.id, label: slideTagLabel(title, i + 1) },
    ...(c.alternates[s.id] ?? []).map((a, k) => ({ id: a.id, label: slideTagLabel(title, i + 1, k + 1) })),
  ])
  return { id: c.id, title, slides }
}
/** Something tagged in the message box: every drafted carousel, one carousel, or one slide. */
type Tag = { key: string; label: string } & ({ kind: 'all' } | { kind: 'carousel' | 'slide'; id: string })
/** A tag in the message box, with where the creator picked it. */
type PickedTag = Tag & { from: TagSource }

/** Everything the creator can tag: all carousels, then each carousel, then each slide. Nothing on an empty board. */
const tagsOf = (carousels: Taggable[]): Tag[] => [
  ...(carousels.length ? [{ key: 'all', label: 'All carousels', kind: 'all' } as const] : []),
  ...carousels.map((c): Tag => ({ key: c.id, label: c.title, kind: 'carousel', id: c.id })),
  ...carousels.flatMap((c) => c.slides.map(({ id, label }): Tag => ({ key: id, label, kind: 'slide', id }))),
]

/** The `@query` the creator is typing just before the caret, if any: where its @ is, and the words after it. */
function typedTag(text: string, caret: number) {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
  return match ? { start: caret - match[2].length - 1, query: match[2].toLowerCase() } : null
}

/**
 * The message box under Glendy's chat. Enter sends and Shift+Enter starts a new line. The creator can type while Glendy
 * answers, and sends once it is done: the board takes one message at a time. Typing @ lists what the creator can tag
 * (all carousels, a carousel, or a slide) filtered by what follows the @; a pick, or a click on the canvas, shows as a
 * chip above the box and goes with the message, and Glendy edits what it tags. A send that fails keeps the words, the
 * tags and their id, so sending again can't post them twice. + Video adds videos to the board while no run is under way;
 * each shows as a chip, which removes it, until the next message's turn processes it.
 */
function Composer({
  board: { id: boardId, brandId, sources },
  unsent,
  busy,
  working,
  carousels,
  tags,
  setTags,
}: {
  board: BoardView
  unsent: SourceView[]
  busy: boolean
  working: boolean
  carousels: Taggable[]
  tags: PickedTag[]
  setTags: Dispatch<SetStateAction<PickedTag[]>>
}) {
  const send = useServerFn(sendBoardMessage)
  const removeSource = useServerFn(removeBoardSource)
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const listId = useId()
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const [messageId, setMessageId] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const words = text.trim()
  const ready = words.length > 0 && !busy && !pending
  const typed = dismissed ? null : typedTag(text, caret)
  const options = typed ? tagsOf(carousels).filter((t) => !tags.some((p) => p.key === t.key) && t.label.toLowerCase().includes(typed.query)) : []
  const open = options.length > 0
  const at = Math.min(active, options.length - 1)

  /** New words or tags are a new message. */
  function changed() {
    if (error) setMessageId(crypto.randomUUID())
    setError(null)
  }
  // Tags change in the box and on the canvas.
  const [seenTags, setSeenTags] = useState(tags)
  if (seenTags !== tags) {
    setSeenTags(tags)
    changed()
  }

  function pick(tag: Tag) {
    if (!typed) return
    setTags((list) => [...list, { ...tag, from: 'at' }])
    setText(text.slice(0, typed.start) + text.slice(caret))
    setCaret(typed.start)
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!ready) return
    setPending(true)
    setError(null)
    const ids = (kind: 'carousel' | 'slide') => tags.flatMap((t) => (t.kind === kind ? [t.id] : []))
    const refs = tags.length ? { all: tags.some((t) => t.kind === 'all'), carouselIds: ids('carousel'), slideIds: ids('slide') } : undefined
    const result = await send({ data: { boardId, messageId, text: words, refs } }).catch(() => null)
    if (result?.ok) {
      setText('')
      setTags([])
      setMessageId(crypto.randomUUID())
      await router.invalidate().catch(() => {})
    } else if (result?.error === 'busy') setError(BUSY_COPY)
    else if (result?.error === 'not_found' && tags.length) setError('One of those tags is no longer on the board. Remove it and send again.')
    else setError(`${siteConfig.name} didn't get that. Try sending it again.`)
    setPending(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (open && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        return setActive((at + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        return pick(options[at])
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        return setDismissed(true)
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit()
  }

  /** Takes a video added since the last message off the board. */
  async function dropSource(source: SourceView) {
    setError(null)
    const result = await removeSource({ data: { boardId, sourceId: source.id } }).catch(() => null)
    if (result?.ok) await router.invalidate().catch(() => {})
    else setError(result?.error === 'busy' ? BUSY_COPY : `${siteConfig.name} couldn't remove that video. Try again.`)
  }

  return (
    <>
      <form onSubmit={submit} className="mt-3 border-t border-zinc-100 pt-3">
        <label htmlFor="board-message" className="sr-only">
          Message {siteConfig.name}
        </label>
        {unsent.length > 0 && (
          <ul aria-label="Videos for your next message" className="mb-2 flex flex-wrap gap-1.5">
            {unsent.map((s) => (
              <li key={s.id} className="flex max-w-full items-center gap-1.5 rounded-full bg-zinc-100 py-0.5 pr-0.5 pl-1 text-xs font-medium text-zinc-700">
                <Cover post={s.post} className="w-3.5 rounded-sm" />
                <span className="truncate">{s.post.caption || 'Untitled video'}</span>
                <button
                  type="button"
                  aria-label={`Remove ${s.post.caption || 'this video'}`}
                  onClick={() => void dropSource(s)}
                  disabled={working}
                  className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <svg aria-hidden viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round]">
                    <path d="m4.5 4.5 7 7m0-7-7 7" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
        {tags.length > 0 && (
          <ul aria-label="Tagged" className="mb-2 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <li key={tag.key} className="flex max-w-full items-center gap-1 rounded-full bg-brand-50 py-0.5 pr-0.5 pl-2.5 text-xs font-medium text-brand-700">
                <span className="truncate">{tag.label}</span>
                <button
                  type="button"
                  aria-label={`Remove ${tag.label}`}
                  onClick={() => setTags((list) => list.filter((t) => t.key !== tag.key))}
                  className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-500"
                >
                  <svg aria-hidden viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round]">
                    <path d="m4.5 4.5 7 7m0-7-7 7" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="relative flex items-end gap-2">
          {open && (
            <ul id={listId} role="listbox" aria-label="Tag a carousel or slide" className={`absolute inset-x-0 bottom-full z-40 mb-2 max-h-64 overflow-y-auto p-1.5 ${CARD}`}>
              {options.map((tag, i) => (
                <li
                  key={tag.key}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === at}
                  onClick={() => pick(tag)}
                  onMouseMove={() => setActive(i)}
                  // Keeps focus in the box.
                  onMouseDown={(e) => e.preventDefault()}
                  className={`flex min-h-10 cursor-pointer items-center rounded-2xl px-3 py-1.5 text-sm ${tag.kind === 'all' ? 'font-medium text-brand-700' : 'text-zinc-900'} ${i === at ? 'bg-zinc-100' : ''}`}
                >
                  <span className="truncate">{tag.label}</span>
                </li>
              ))}
            </ul>
          )}
          <textarea
            id="board-message"
            rows={2}
            value={text}
            maxLength={MAX_REQUEST_CHARS}
            onChange={(e) => {
              setText(e.target.value)
              setCaret(e.target.selectionStart)
              setActive(0)
              setDismissed(false)
              changed()
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onBlur={() => setDismissed(true)}
            placeholder={carousels.length ? `Ask ${siteConfig.name} for something, or type @ to tag a carousel…` : `Ask ${siteConfig.name} for another carousel…`}
            aria-describedby={busy ? 'board-message-busy' : undefined}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? `${listId}-${at}` : undefined}
            className={`${TEXTAREA} resize-none py-2.5 text-sm`}
          />
          <button type="submit" disabled={!ready} className={`${buttonClass('primary', 'sm')} shrink-0`}>
            {pending ? 'Sending…' : 'Send'}
          </button>
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <button type="button" onClick={() => setAdding(true)} disabled={working} className={`${buttonClass('secondary', 'sm')} shrink-0`}>
            + Video
          </button>
          {busy && (
            <p id="board-message-busy" className="px-1 text-xs text-zinc-500">
              {siteConfig.name} is on your last message. Send once it's done.
            </p>
          )}
        </div>
        <div className="mt-2 empty:hidden">
          <FormError message={error} />
        </div>
      </form>
      <AddVideosSheet boardId={boardId} brandId={brandId} onBoard={sources.map((s) => s.post.id)} open={adding} onClose={() => setAdding(false)} />
    </>
  )
}

/**
 * Before Glendy starts a carousel: the video being prepped, its cover under a scan line with its prep step; on a board
 * with no sources, Glendy thinking over the creator's words.
 */
function Processing({ source }: { source: SourceView | undefined }) {
  const step = source ? STEPS[STEP_OF[source.status === 'failed' ? 'queued' : source.status]] : 'Reading what you wrote'
  return (
    <div className={`flex flex-col items-center gap-4 p-8 text-center ${CARD}`}>
      {source ? (
        <div className="relative w-40 overflow-hidden rounded-2xl bg-zinc-900 shadow-soft">
          <Cover post={source.post} className="w-full opacity-90" />
          <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan" />
        </div>
      ) : (
        <GlendyMark size={72} mood="thinking" />
      )}
      <p role="status" className="text-sm text-zinc-600">
        {step}.
      </p>
      <p className="text-xs text-zinc-500">Your carousels show here once {siteConfig.name} starts drafting them.</p>
    </div>
  )
}

/**
 * What Remove and continue runs again when the newest turn had more to read than the model takes: the turn, when its
 * answer was too much, or else a task of it whose draft or edit was.
 */
function tooLargeTarget(boardId: string, newest: TurnView | undefined, tasks: TaskView[]): ContinueTarget | null {
  if (!newest) return null
  if (newest.status === 'failed' && newest.errorCode === 'context_too_large') return { boardId, turnId: newest.id }
  const task = tasks.find((t) => t.turnId === newest.id && t.status === 'failed' && t.errorCode === 'context_too_large')
  return task ? { boardId, taskId: task.id } : null
}

/** More video than Glendy reads at once: each source, with Remove and continue, which runs the turn or task again without it. */
function TooLargeCard({ target, sources }: { target: ContinueTarget; sources: SourceView[] }) {
  return (
    <div className={`p-6 ${CARD}`}>
      <div className="flex items-center gap-3">
        <GlendyMark size={48} mood="error" />
        <h2 className="text-xl font-semibold tracking-tight">That's a lot of video</h2>
      </div>
      <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        {CAROUSEL_ERROR_COPY.context_too_large}
      </p>
      <ul aria-label="Videos on this board" className="mt-4 space-y-2">
        {sources.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3">
            <Cover post={s.post} className="w-10 rounded-lg" />
            <p className="min-w-0 flex-1 truncate text-sm text-zinc-800">{titleLine(s.post)}</p>
            <RemoveAndContinue target={target} sourceId={s.id} size="sm" />
          </li>
        ))}
      </ul>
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
