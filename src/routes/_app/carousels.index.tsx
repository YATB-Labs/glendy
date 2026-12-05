import { Link, createFileRoute } from '@tanstack/react-router'
import { ERROR_COPY, STEPS, STEP_OF, StatusPill, Cover, ago, day, duration, sourceLabel, useRefreshWhile } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, buttonClass } from '#/components/ui'
import { isFinal } from '#/lib/carousel'
import type { BoardListItem, SourceView } from '#/server/carousel/boards'
import { fetchBoards } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/carousels/')({
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  loader: async () => {
    const result = await fetchBoards({ data: {} })
    if (!result.ok) throw new Error('No brand')
    return result
  },
  gcTime: 0,
  component: BoardsPage,
})

function ConvertLink() {
  return (
    <Link to="/carousels/new" className={buttonClass()}>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
        <path d="M8 3v10M3 8h10" />
      </svg>
      Convert a video
    </Link>
  )
}

function BoardsPage() {
  const { boards } = Route.useLoaderData()
  useRefreshWhile(
    boards.some((b) => b.sources.some((s) => !isFinal(s.status))),
    5000,
  )
  return (
    <main className="mx-auto max-w-4xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Video to carousel</h1>
          <p className="mt-1 text-sm text-zinc-600">Turn a video you already posted into a carousel.</p>
        </div>
        {boards.length > 0 && <ConvertLink />}
      </div>
      {boards.length === 0 ? (
        <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Your best videos, now swipeable</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
            Pick a video you already posted. {siteConfig.name} grabs it, listens to what you said, and gets it ready to become slides.
          </p>
          <div className="mt-6">
            <ConvertLink />
          </div>
        </div>
      ) : (
        <ul className="mt-8 space-y-3">
          {boards.map((b) => (
            <BoardRow key={b.id} board={b} />
          ))}
        </ul>
      )}
    </main>
  )
}

function detail(b: BoardListItem, source: SourceView) {
  if (source.status === 'ready') {
    const versions = b.carouselCount > 0 && `${b.carouselCount} ${b.carouselCount === 1 ? 'carousel' : 'carousels'}`
    return [duration(source.post.durationMs), versions || 'Video ready for slides'].filter(Boolean).join(' · ')
  }
  if (source.status === 'failed') return ERROR_COPY[source.errorCode ?? 'unknown']
  return `${STEPS[STEP_OF[source.status]]}…`
}

function BoardRow({ board: b }: { board: BoardListItem }) {
  // A board has one source for now.
  const source = b.sources.at(0)
  if (!source) return null
  const when = isFinal(source.status) ? ago(new Date(b.updatedAt)) : `Started ${ago(new Date(b.createdAt))}`
  return (
    <li>
      <Link
        to="/carousels/$boardId"
        params={{ boardId: b.id }}
        className={`flex items-center gap-4 p-3 pr-5 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD}`}
      >
        {b.cover ? (
          <div className="w-12 shrink-0 overflow-hidden rounded-xl" aria-hidden>
            <CarouselSlide slide={b.cover.slide} aspect={b.cover.aspect} width={48} photoSrc={(id) => photoUrl(b.id, id)} />
          </div>
        ) : (
          <Cover post={source.post} className="w-12 rounded-xl" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <StatusPill status={source.status} />
            <span className="truncate font-medium text-zinc-900">{b.title || source.post.caption || 'Untitled video'}</span>
          </div>
          <p className="mt-1 truncate text-sm text-zinc-500">
            {sourceLabel(source.post)}
            {source.post.postedAt && ` · posted ${day.format(new Date(source.post.postedAt))}`}
          </p>
          <p className={`mt-0.5 truncate text-sm ${source.status === 'failed' ? 'text-red-700' : 'text-zinc-600'}`}>{detail(b, source)}</p>
        </div>
        <span suppressHydrationWarning className="hidden shrink-0 text-sm text-zinc-500 sm:block">
          {when}
        </span>
      </Link>
    </li>
  )
}
