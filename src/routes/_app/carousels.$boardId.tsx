import { Link, createFileRoute, notFound, redirect, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { SourceFailedCard, titleLine, useStartCarousel } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, FormError, buttonClass } from '#/components/ui'
import type { BoardView } from '#/server/carousel/boards'
import { fetchBoard, fetchCarousels, removeBoard } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/carousels/$boardId')({
  loader: async ({ params: { boardId } }) => {
    const [result, list] = await Promise.all([fetchBoard({ data: { boardId } }), fetchCarousels({ data: { boardId, limit: 1 } })])
    if (!result.ok) throw notFound()
    const newest = list.ok ? list.carousels.at(0) : undefined
    // A carousel's editor shows its source's prep, then its draft, or why either failed.
    if (newest) throw redirect({ to: '/carousels/$boardId/$carouselId', params: { boardId, carouselId: newest.id } })
    return result
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  component: BoardPage,
})

/** A board with no carousel to open: its carousels were deleted. A failed source shows its failure, with Delete. */
function BoardPage() {
  const { board } = Route.useLoaderData()
  // A board has one source for now.
  const source = board.sources.at(0)
  return (
    <main className="mx-auto max-w-4xl px-4 pt-8 pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        ← Video to carousel
      </Link>
      {source?.status === 'failed' ? (
        <>
          <SourceFailedCard retry={{ boardId: board.id }} post={source.post} errorCode={source.errorCode} className="mt-6" />
          <div className="mt-4 flex justify-end">
            <DeleteBoard boardId={board.id} />
          </div>
        </>
      ) : (
        <Empty board={board} />
      )}
    </main>
  )
}

/** No carousels left on the board: offer a new one or deleting the board. */
function Empty({ board }: { board: BoardView }) {
  const source = board.sources.at(0)
  return (
    <div className={`mt-6 flex flex-wrap items-center justify-between gap-4 p-6 ${CARD}`}>
      <div className="flex min-w-0 items-center gap-3">
        <GlendyMark size={48} mood="idle" />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">No carousels here yet</h1>
          {source && <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(source.post)}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <MakeSlides boardId={board.id} />
        <DeleteBoard boardId={board.id} />
      </div>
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
