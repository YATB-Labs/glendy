import { Link, createFileRoute } from '@tanstack/react-router'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { ERROR_COPY, STEPS, STEP_OF, StartScratchButton, StatusPill, Cover, ago, day, duration, isScratchPost, sourceLabel, useRefreshWhile } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, buttonClass } from '#/components/ui'
import { isFinal } from '#/lib/carousel'
import type { CarouselListItem } from '#/server/carousel/carousels'
import type { ConversionListItem } from '#/server/carousel/conversions'
import { fetchCarousels, fetchConversions } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/carousels/')({
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  loader: async () => {
    const result = await fetchConversions({ data: {} })
    if (!result.ok) throw new Error('No brand')
    const list = await fetchCarousels({ data: { brandId: result.brandId, limit: 100 } })
    return { ...result, carousels: list.ok ? list.carousels : [] }
  },
  gcTime: 0,
  component: ConversionsPage,
})

function ConvertLink({ variant = 'secondary' }: { variant?: 'primary' | 'secondary' }) {
  return (
    <Link to="/carousels/new" className={buttonClass(variant)}>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
        <path d="M8 3v10M3 8h10" />
      </svg>
      Convert a video
    </Link>
  )
}

function ConversionsPage() {
  const glendyAgent = useGlendyAgentEnabled()
  const { brandId, conversions, carousels } = Route.useLoaderData()
  const byConversion = new Map<string, CarouselListItem[]>()
  for (const item of carousels) {
    const group = byConversion.get(item.conversionId)
    if (group) group.push(item)
    else byConversion.set(item.conversionId, [item])
  }
  useRefreshWhile(
    conversions.some((c) => !isFinal(c.status)),
    5000,
  )
  return (
    <main className="mx-auto max-w-4xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Carousels</h1>
          <p className="mt-1 text-sm text-zinc-600">Start on a blank board or turn a video you posted into slides.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StartScratchButton brandId={brandId} />
          <ConvertLink />
        </div>
      </div>
      {conversions.length === 0 ? (
        <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Build from scratch or convert a video</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
            {glendyAgent ? `Open an empty board and prompt ${siteConfig.name} yourself, or pick a video you already posted.` : 'Open an empty board for your slides, or pick a video you already posted.'}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <StartScratchButton brandId={brandId} />
            <ConvertLink />
          </div>
        </div>
      ) : (
        <ul className="mt-8 space-y-3">
          {conversions.map((c) => (
            <ConversionRow key={c.id} conversion={c} carousels={byConversion.get(c.id) ?? []} />
          ))}
        </ul>
      )}
    </main>
  )
}

function detail(c: ConversionListItem) {
  if (c.status === 'ready') {
    const versions = c.carouselCount > 0 && `${c.carouselCount} ${c.carouselCount === 1 ? 'carousel' : 'carousels'}`
    return [duration(c.post.durationMs), versions || 'Video ready for slides'].filter(Boolean).join(' · ')
  }
  if (c.status === 'failed') return ERROR_COPY[c.errorCode ?? 'unknown']
  return `${STEPS[STEP_OF[c.status]]}…`
}

function ConversionRow({ conversion: c, carousels }: { conversion: ConversionListItem; carousels: CarouselListItem[] }) {
  const when = isFinal(c.status) ? ago(new Date(c.finishedAt ?? c.updatedAt)) : `Started ${ago(new Date(c.createdAt))}`
  return (
    <li className={`overflow-hidden ${CARD}`}>
      <Link
        to="/carousels/$conversionId"
        params={{ conversionId: c.id }}
        className="flex items-center gap-4 p-3 pr-5 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        {c.cover ? (
          <div className="w-12 shrink-0 overflow-hidden rounded-xl" aria-hidden>
            <CarouselSlide slide={c.cover.slide} aspect={c.cover.aspect} width={48} photoSrc={(id) => photoUrl(c.id, id)} />
          </div>
        ) : (
          <Cover post={c.post} className="w-12 rounded-xl" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <StatusPill status={c.status} />
            <span className="truncate font-medium text-zinc-900">{c.post.caption || (isScratchPost(c.post) ? 'Untitled carousel' : 'Untitled video')}</span>
          </div>
          <p className="mt-1 truncate text-sm text-zinc-500">
            {sourceLabel(c.post)}
            {c.post.postedAt && ` · posted ${day.format(new Date(c.post.postedAt))}`}
          </p>
          <p className={`mt-0.5 truncate text-sm ${c.status === 'failed' ? 'text-red-700' : 'text-zinc-600'}`}>{detail(c)}</p>
        </div>
        <span suppressHydrationWarning className="hidden shrink-0 text-sm text-zinc-500 sm:block">
          {when}
        </span>
      </Link>
      {carousels.length > 1 && (
        <div className="flex flex-wrap gap-1.5 border-t border-zinc-100 bg-zinc-50/60 px-3 py-2">
          {carousels.map((item) => (
            <Link
              key={item.id}
              to="/carousels/$conversionId/$carouselId"
              params={{ conversionId: c.id, carouselId: item.id }}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:border-brand-300 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <span className="max-w-48 truncate">{item.title}</span>
              {item.cover && <span className="shrink-0 text-zinc-500">{item.cover.aspect}</span>}
            </Link>
          ))}
        </div>
      )}
    </li>
  )
}
