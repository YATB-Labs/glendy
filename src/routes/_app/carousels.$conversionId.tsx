import { Link, createFileRoute, notFound, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useRef, useState } from 'react'
import { CAROUSEL_ERROR_COPY, Cover, ERROR_COPY, STEPS, STEP_OF, duration, titleLine, useRefreshWhile, START_ERROR_COPY } from '#/components/carousel'
import { Button, CARD, FormError, GlendyMark, buttonClass } from '#/components/ui'
import { isFinal } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { AssetView, ConversionView, SheetView, TranscriptView } from '#/server/carousel/conversions'
import { fetchCarousels, fetchConversion, removeConversion, startCarousel, startConversion } from '#/server/carousel/functions'

export const Route = createFileRoute('/_app/carousels/$conversionId')({
  // `?source=true` keeps the prepped video (video, transcript, storyboard) reachable once a draft exists.
  validateSearch: (search: Record<string, unknown>): { source?: true } => (search.source ? { source: true } : {}),
  loaderDeps: ({ search }) => ({ source: search.source }),
  loader: async ({ params: { conversionId }, deps }) => {
    const [result, list] = await Promise.all([fetchConversion({ data: { conversionId } }), fetchCarousels({ data: { conversionId, limit: 100 } })])
    if (!result.ok) throw notFound()
    const carousels = list.ok ? list.carousels : []
    const newest = carousels.at(0)
    if (!deps.source && result.conversion.status === 'ready' && newest && carousels.some((c) => c.status === 'draft')) {
      throw redirect({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: newest.id } })
    }
    return { ...result, carousel: newest ?? null }
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  component: ConversionPage,
})

function ConversionPage() {
  const { conversion, assets, transcript, sheets, carousel } = Route.useLoaderData()
  const { source } = Route.useSearch()
  const first = source ? null : carousel
  useRefreshWhile(!isFinal(conversion.status) || first?.status === 'generating', 2000)
  return (
    <main className="mx-auto max-w-4xl px-4 pt-8 pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        ← Video to carousel
      </Link>
      {conversion.status === 'failed' ? (
        <Failed conversion={conversion} />
      ) : conversion.status !== 'ready' || first?.status === 'generating' ? (
        <Converting conversion={conversion} />
      ) : first?.status === 'failed' ? (
        <CarouselFailed conversion={conversion} carousel={first} />
      ) : (
        <Ready conversion={conversion} assets={assets} transcript={transcript} sheets={sheets} />
      )}
    </main>
  )
}

function Converting({ conversion }: { conversion: ConversionView }) {
  const current = STEP_OF[conversion.status]
  return (
    <div className={`mt-6 flex gap-8 p-6 sm:p-8 ${CARD}`}>
      <Cover post={conversion.post} className="hidden w-36 rounded-2xl sm:block" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-4">
          <GlendyMark size={56} className="motion-safe:animate-bob" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{conversion.status === 'ready' ? 'Writing your slides' : 'Getting your video ready'}</h1>
            <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post)}</p>
          </div>
        </div>
        <ol aria-label="Progress" className="mt-6 space-y-3">
          {STEPS.map((label, i) => (
            <li
              key={label}
              aria-current={i === current ? 'step' : undefined}
              className={`flex items-center gap-3 text-sm ${i === current ? 'font-semibold text-zinc-900' : i < current ? 'text-zinc-600' : 'text-zinc-500'}`}
            >
              <span
                aria-hidden
                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs ${
                  i < current ? 'bg-emerald-50 text-emerald-800' : i === current ? 'bg-brand-600 text-white' : 'bg-zinc-100'
                }`}
              >
                {i < current ? '✓' : i === current ? '•' : ''}
              </span>
              {i < current && <span className="sr-only">Done: </span>}
              {label}
            </li>
          ))}
        </ol>
        <p className="mt-6 text-sm text-zinc-600">You can leave this page. Glendy keeps going.</p>
      </div>
    </div>
  )
}

const assetUrl = (conversionId: string, assetId: string) => `/api/conversions/${conversionId}/assets/${assetId}`

type ReadyProps = { conversion: ConversionView; assets: AssetView[]; transcript: TranscriptView | null; sheets: SheetView[] }

function Ready({ conversion, assets, transcript, sheets }: ReadyProps) {
  const player = useRef<HTMLVideoElement>(null)
  const video = assets.find((a) => a.role === 'video')
  const cover = assets.find((a) => a.role === 'cover')
  const poster = cover ? assetUrl(conversion.id, cover.id) : conversion.post.hasCover ? `/api/posts/${conversion.post.id}/cover` : undefined
  return (
    <>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <GlendyMark size={48} />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">Your video is prepped</h1>
            <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MakeSlides conversionId={conversion.id} />
          <DeleteConversion conversionId={conversion.id} />
        </div>
      </div>
      <div className="mt-8 grid gap-8 md:grid-cols-[18rem_minmax(0,1fr)]">
        {video ? (
          <video
            ref={player}
            controls
            playsInline
            preload="metadata"
            poster={poster}
            src={assetUrl(conversion.id, video.id)}
            aria-label="Your video"
            className="aspect-[9/16] w-full max-w-72 rounded-3xl bg-zinc-900"
          />
        ) : (
          <p className="rounded-3xl border-2 border-dashed border-zinc-200 p-6 text-sm text-zinc-500">The video file is missing. Delete this and convert it again.</p>
        )}
        <section aria-labelledby="transcript" className={`p-5 ${CARD}`}>
          <h2 id="transcript" className="font-semibold">
            Transcript
          </h2>
          {transcript?.hasSpeech ? (
            <ol className="mt-3 space-y-1">
              {transcript.segments.map((s) => (
                <li key={s.startMs}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!player.current) return
                      player.current.currentTime = s.startMs / 1000
                      void player.current.play().catch(() => {})
                    }}
                    className="flex w-full gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500"
                  >
                    <span className="w-10 shrink-0 pt-0.5 text-xs font-semibold text-brand-700 tabular-nums">{duration(s.startMs)}</span>
                    <span className="text-sm leading-relaxed">{s.text}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-zinc-600">No speech in this one. The storyboard below still shows every second.</p>
          )}
        </section>
      </div>
      {sheets.length > 0 && (
        <section aria-labelledby="storyboard" className="mt-10">
          <h2 id="storyboard" className="font-semibold">
            Storyboard <span className="text-sm font-normal text-zinc-500">· one frame per second, 16 per sheet</span>
          </h2>
          <ul className="mt-4 flex flex-wrap gap-4">
            {sheets.map((s) => {
              const range = `${duration(s.startMs)} to ${duration(s.startMs + (s.frameCount - 1) * s.intervalMs)}`
              return (
                <li key={s.sheet}>
                  <figure>
                    <img
                      src={`/api/conversions/${conversion.id}/storyboards/${s.sheet}`}
                      alt={`Frames from ${range}`}
                      width={s.tileWidth * s.columns}
                      height={s.tileHeight * s.rows}
                      loading="lazy"
                      className="w-56 rounded-2xl bg-zinc-900"
                    />
                    <figcaption className="mt-1.5 text-xs text-zinc-500">{s.frameCount > 1 ? range : duration(s.startMs)}</figcaption>
                  </figure>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}

function DeleteConversion({ conversionId }: { conversionId: string }) {
  const remove = useServerFn(removeConversion)
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setPending(true)
    const result = await remove({ data: { conversionId } }).catch(() => null)
    if (result) return navigate({ to: '/carousels' })
    setPending(false)
    setError("Glendy couldn't delete it. Try again.")
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={buttonClass('secondary', 'sm')}>
        Delete
      </button>
    )
  }
  return (
    <div role="group" aria-label="Delete this conversion" className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-zinc-700">Delete it and the downloaded video?</span>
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

function Failed({ conversion }: { conversion: ConversionView }) {
  const router = useRouter()
  const start = useServerFn(startConversion)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function retry() {
    setPending(true)
    setError(null)
    const result = await start({ data: { brandId: conversion.brandId, postId: conversion.post.id } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(result ? START_ERROR_COPY[result.error] : ERROR_COPY.unknown)
    setPending(false)
  }

  return (
    <div className={`mt-6 flex gap-8 p-6 sm:p-8 ${CARD}`}>
      <Cover post={conversion.post} className="hidden w-36 rounded-2xl grayscale sm:block" />
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold tracking-tight">Glendy couldn't get this video</h1>
        <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post)}</p>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {ERROR_COPY[conversion.errorCode ?? 'unknown']}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" onClick={retry} disabled={pending} className="w-auto!">
            {pending ? 'Starting…' : 'Try again'}
          </Button>
          <Link to="/carousels/new" className={buttonClass('secondary')}>
            Pick another video
          </Link>
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
      </div>
    </div>
  )
}

function MakeSlides({ conversionId }: { conversionId: string }) {
  const start = useServerFn(startCarousel)
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function make() {
    setPending(true)
    setError(null)
    const result = await start({ data: { conversionId } }).catch(() => null)
    if (result?.ok) return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: result.carousel.id } })
    setError(CAROUSEL_ERROR_COPY[result?.ok === false && result.error === 'not_ready' ? 'not_ready' : 'unknown'])
    setPending(false)
  }

  return (
    <>
      <button type="button" onClick={make} disabled={pending} className={buttonClass('secondary', 'sm')}>
        {pending ? 'Starting…' : 'Make slides'}
      </button>
      <FormError message={error} />
    </>
  )
}

function CarouselFailed({ conversion, carousel }: { conversion: ConversionView; carousel: CarouselView }) {
  const router = useRouter()
  const start = useServerFn(startCarousel)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function retry() {
    setPending(true)
    setError(null)
    const result = await start({ data: { carouselId: carousel.id } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(CAROUSEL_ERROR_COPY.unknown)
    setPending(false)
  }

  return (
    <div className={`mt-6 flex gap-8 p-6 sm:p-8 ${CARD}`}>
      <Cover post={conversion.post} className="hidden w-36 rounded-2xl grayscale sm:block" />
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold tracking-tight">Glendy couldn't write your slides</h1>
        <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post)}</p>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {CAROUSEL_ERROR_COPY[carousel.errorCode ?? 'unknown']}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" onClick={retry} disabled={pending} className="w-auto!">
            {pending ? 'Starting…' : 'Try again'}
          </Button>
          <Link to="/carousels/$conversionId" params={{ conversionId: conversion.id }} search={{ source: true }} className={buttonClass('secondary')}>
            Back to your video
          </Link>
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
      </div>
    </div>
  )
}
