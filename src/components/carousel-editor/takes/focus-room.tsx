// A slide's focus room (docs/design/slide-takes.md): Glendy's chat on the left, in the editor's panel; across the top
// the slide strip and the Rounds | Tree toggle; then the large preview with Use this take, and the takes. A click picks
// one take, ⌘-click picks more, and the next ask starts from the picked takes, or from the slide as it is when none is
// picked.
import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useState } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass } from '#/components/ui'
import { connectCarouselLive } from '#/lib/carousel-live'
import { siteConfig } from '#/lib/site'
import type { SentAsk, SlideTakes } from '#/lib/takes'
import { applyTake, askTakes, retrySlideTake, undoCarouselEdit } from '#/server/carousel/functions'
import { EditorPage } from '../chrome'
import { chatError, CHIP, GlendyChat } from '../glendy-chat'
import { LIVE_MS } from '../live-slots'
import { LiveTake, roundOf, RoundsView, TreeView, type TakesProps } from './takes-views'

function useRoomLive(carouselId: string, busy: boolean) {
  const router = useRouter()
  const [connected, setConnected] = useState(false)
  const refresh = useEffectEvent(() => void router.invalidate())
  useEffect(() => {
    return connectCarouselLive(carouselId, {
      onOpen: () => refresh(),
      onEvent: () => refresh(),
      onStatus: setConnected,
    })
  }, [carouselId])
  useEffect(() => {
    if (connected || !busy) return
    const timer = setInterval(() => refresh(), LIVE_MS)
    return () => clearInterval(timer)
  }, [connected, busy])
}

/** `initialTake` opens the room with that take picked, as a version card in the chat does. */
export function FocusRoom({ room, view, initialTake }: { room: SlideTakes; view: 'rounds' | 'tree'; initialTake?: string }) {
  const router = useRouter()
  const { carousel } = room
  const [selected, setSelected] = useState<string[]>(() => (initialTake && room.takes.some((t) => t.id === initialTake) ? [initialTake] : []))
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; revision: number } | null>(null)
  const [using, setUsing] = useState(false)
  useRoomLive(carousel.id, room.chat.busy)

  const byId = new Map(room.takes.map((t) => [t.id, t]))
  const numberOf = (slideId: string) => room.strip.findIndex((s) => s.slideId === slideId) + 1
  const slideNumber = numberOf(room.slideId)
  const current = room.strip[slideNumber - 1].slide
  const label = (takeId: string, slideId: string) => {
    const take = byId.get(takeId)
    const round = take && roundOf(room, take)
    return take && round ? `R${round} · ${take.name}` : `Slide ${numberOf(slideId)}`
  }
  const picked = selected.flatMap((id) => byId.get(id) ?? [])
  const one = picked.length === 1 ? picked[0] : null

  const pick = (takeId: string, add: boolean) =>
    setSelected((now) => (add ? (now.includes(takeId) ? now.filter((id) => id !== takeId) : [...now, takeId]) : now.length === 1 && now[0] === takeId ? [] : [takeId]))

  const send = async ({ text, requestKey, parentTakeIds }: SentAsk) => {
    setError(null)
    setSelected([])
    const result = await askTakes({ data: { carouselId: carousel.id, slideId: room.slideId, requestKey, text, parentTakeIds } }).catch(() => null)
    if (!result?.ok) return result?.error ?? 'unreachable'
    await router.invalidate()
    return null
  }

  const retry = async (takeId: string) => {
    const result = await retrySlideTake({ data: { takeId } }).catch(() => null)
    if (!result?.ok) setError(chatError(result?.error ?? 'unreachable'))
    await router.invalidate()
  }

  const use = async (target: { id: string; name: string; slideId: string }) => {
    setUsing(true)
    setError(null)
    const result = await applyTake({ data: { takeIds: [target.id], batchId: crypto.randomUUID() } }).catch(() => null)
    setUsing(false)
    if (!result?.ok) return setError(chatError(result?.error ?? 'unreachable'))
    setToast({ text: `Slide ${numberOf(target.slideId)} now uses ${target.name}`, revision: result.revision })
    await router.invalidate()
  }

  const undo = async () => {
    if (!toast) return
    setToast(null)
    const result = await undoCarouselEdit({ data: { carouselId: carousel.id, revision: toast.revision } }).catch(() => null)
    if (!result?.ok) setError(chatError(result?.error ?? 'unreachable'))
    await router.invalidate()
  }

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 8000)
    return () => clearTimeout(timer)
  }, [toast])

  const props: TakesProps = { room, selected, onPick: pick, onRetry: (id) => void retry(id) }
  const shown = one?.slide ?? current
  const live = picked.length ? undefined : room.takes.filter((t) => t.doing).at(-1)
  const round = one && roundOf(room, one)
  const parent = one?.parentId ? byId.get(one.parentId) : undefined
  const caption = one
    ? [one.name, round && `Round ${round}${parent ? `, from ${parent.name}` : ''}`].filter(Boolean).join(' · ')
    : (live?.name ?? (room.inUseTakeId && byId.get(room.inUseTakeId)?.name)) || null
  const editor = { to: '/carousels/$conversionId/$carouselId', params: { conversionId: carousel.conversionId, carouselId: carousel.id } } as const

  const asked = room.chat.turns.some((t) => t.slideId === room.slideId || t.rounds.some((r) => r.slideId === room.slideId))
  const chat = (
    <GlendyChat
      chat={room.chat}
      carousel={{ id: carousel.id, conversionId: carousel.conversionId, aspect: carousel.aspect, slides: room.strip.map((s) => s.slide) }}
      room={{ slideId: room.slideId, label: (takeId) => label(takeId, room.slideId), inUseTakeId: room.inUseTakeId }}
      parentTakeIds={picked.map((t) => t.id)}
      onAnswered={() => void router.invalidate()}
      composerChips={
        <div className="flex flex-wrap gap-1.5">
          {picked.length ? (
            picked.map((t) => (
              <button key={t.id} type="button" onClick={() => setSelected((now) => now.filter((s) => s !== t.id))} aria-label={`Remove ${label(t.id, room.slideId)}`} className={`${CHIP} hover:bg-brand-100`}>
                {label(t.id, room.slideId)} ×
              </button>
            ))
          ) : (
            <span className={CHIP}>Slide {slideNumber}</span>
          )}
        </div>
      }
      starter={asked ? undefined : 'Show me new versions'}
      placeholder={picked.length ? 'Ask for versions on this version…' : `Ask for versions on slide ${slideNumber}…`}
      error={error}
      onSend={send}
      canRetry={(turn) => turn.slideId === room.slideId}
    />
  )

  return (
    <EditorPage panel={chat} mood={room.chat.busy ? 'thinking' : 'happy'} phonePanel>
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-zinc-50">
        <header className="flex h-16 shrink-0 items-center gap-3 overflow-x-auto border-b border-zinc-100 bg-white px-5">
          <Link {...editor} className={buttonClass('secondary', 'sm')}>
            ← All slides
          </Link>
          <nav aria-label="Slides" className="flex gap-1.5">
            {room.strip.map((s, i) => {
              const writing = s.slideId !== room.slideId && room.chat.writing.some((w) => w.slideId === s.slideId)
              return (
                <Link
                  key={s.slideId}
                  to="/carousels/$conversionId/$carouselId/slides/$slideId"
                  params={{ ...editor.params, slideId: s.slideId }}
                  search={{ view }}
                  aria-label={`Slide ${i + 1}${writing ? ', writing' : ''}`}
                  aria-current={s.slideId === room.slideId ? 'page' : undefined}
                  className={`flex h-9 w-7 items-center justify-center rounded-md bg-zinc-100 text-[11px] font-semibold text-zinc-500 hover:bg-zinc-200 aria-[current=page]:bg-brand-50 aria-[current=page]:text-brand-700 aria-[current=page]:ring-2 aria-[current=page]:ring-brand-500 ${writing ? 'outline-2 outline-offset-1 outline-brand-500 outline-dashed' : ''}`}
                >
                  {i + 1}
                </Link>
              )
            })}
          </nav>
          <div className="flex-1" />
          <div role="group" aria-label="View" className="flex rounded-full bg-zinc-100 p-1">
            {(['rounds', 'tree'] as const).map((v) => (
              <Link
                key={v}
                to="."
                search={(s) => ({ ...s, view: v })}
                aria-pressed={view === v}
                className="rounded-full px-3.5 py-1.5 text-sm text-zinc-600 aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-zinc-900 aria-pressed:shadow-sm"
              >
                {v === 'rounds' ? 'Rounds' : 'Tree'}
              </Link>
            ))}
          </div>
        </header>
        <div className="flex min-h-0 flex-1 gap-7 overflow-auto px-7 py-6">
          <section aria-label="Preview" className="flex w-[300px] shrink-0 flex-col gap-2.5">
            <h2 className="text-sm font-semibold text-zinc-600">
              {one ? 'Selected' : picked.length > 1 ? `Selected · ${picked.length} versions` : live ? 'Writing…' : 'In the carousel'}
            </h2>
            {live ? (
              <div className="w-[300px]">
                <LiveTake take={live} aspect={carousel.aspect} conversionId={carousel.conversionId} />
              </div>
            ) : (
              <span className={`block w-fit overflow-hidden rounded-2xl ${one && one.id !== room.inUseTakeId ? 'ring-2 ring-brand-600 ring-offset-2' : 'ring-2 ring-brand-500'}`}>
                <CarouselSlide slide={shown} aspect={carousel.aspect} width={300} photoSrc={(id) => photoUrl(carousel.conversionId, id)} />
              </span>
            )}
            {caption && <p className="text-xs text-zinc-500">{caption}</p>}
            {one?.status === 'ready' && one.id !== room.inUseTakeId && (
              <button type="button" disabled={using} onClick={() => void use({ ...one, slideId: room.slideId })} className={buttonClass('primary')}>
                Use this version
              </button>
            )}
          </section>
          <section aria-label="Versions" className="min-w-0 flex-1 space-y-4">
            {picked.length > 0 && <p className="text-xs text-zinc-500">⌘-click to pick more than one</p>}
            {room.rounds.length === 0 ? (
              <div className="flex max-h-90 min-h-64 flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-zinc-300 p-6 text-center">
                <GlendyMark size={56} mood="idle" />
                <p className="font-semibold">No versions on this slide yet</p>
                <p className="max-w-80 text-sm text-zinc-600">Ask {siteConfig.name} for new versions in the chat.</p>
              </div>
            ) : view === 'tree' ? (
              <TreeView {...props} />
            ) : (
              <RoundsView {...props} />
            )}
          </section>
        </div>
        {toast && (
          <p role="status" className="absolute inset-x-4 bottom-7 z-10 mx-auto flex w-fit items-center gap-3 rounded-full bg-zinc-900 py-1.5 pr-1.5 pl-4 text-sm text-white shadow-soft">
            {toast.text}
            <button type="button" onClick={() => void undo()} className="h-9 rounded-full px-3 font-semibold text-brand-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand-500">
              Undo
            </button>
          </p>
        )}
      </main>
    </EditorPage>
  )
}
