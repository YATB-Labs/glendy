import { Link, createFileRoute, notFound, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { CarouselFailedCard, Cover, ERROR_COPY, STEPS, STEP_OF, titleLine, useRefreshWhile, useStartCarousel, START_ERROR_COPY } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, CARD, FormError, buttonClass } from '#/components/ui'
import { isFinal } from '#/lib/carousel'
import type { ConversionView } from '#/server/carousel/conversions'
import { fetchCarousels, fetchConversion, removeConversion, startConversion } from '#/server/carousel/functions'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/_app/carousels/$conversionId')({
  loader: async ({ params: { conversionId } }) => {
    const [result, list] = await Promise.all([fetchConversion({ data: { conversionId } }), fetchCarousels({ data: { conversionId, limit: 100 } })])
    if (!result.ok) throw notFound()
    const carousels = list.ok ? list.carousels : []
    const newest = carousels.at(0)
    if (result.conversion.status === 'ready' && newest && carousels.some((c) => c.status === 'draft')) {
      throw redirect({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: newest.id } })
    }
    return { ...result, carousel: newest ?? null }
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Video to carousel' }] }),
  component: ConversionPage,
})

function ConversionPage() {
  const { conversion, carousel: first } = Route.useLoaderData()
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
        <CarouselFailedCard carousel={first} post={conversion.post} className="mt-6" />
      ) : (
        <Ready conversion={conversion} />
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
          <GlendyMark size={56} mood="thinking" />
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
        <p className="mt-6 text-sm text-zinc-600">You can leave this page. {siteConfig.name} keeps going.</p>
      </div>
    </div>
  )
}

/** A prepped video with no carousel: the first draft was deleted, so offer a new one or deleting the whole thing. */
function Ready({ conversion }: { conversion: ConversionView }) {
  return (
    <div className={`mt-6 flex flex-wrap items-center justify-between gap-4 p-6 ${CARD}`}>
      <div className="flex min-w-0 items-center gap-3">
        <GlendyMark size={48} mood="happy" />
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
        <div className="flex items-center gap-4">
          <GlendyMark size={56} mood="error" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{siteConfig.name} couldn't get this video</h1>
            <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post)}</p>
          </div>
        </div>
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
  const { start, pending, error } = useStartCarousel()
  return (
    <>
      <button type="button" onClick={() => void start({ conversionId })} disabled={pending} className={buttonClass('secondary', 'sm')}>
        {pending ? 'Starting…' : 'Make slides'}
      </button>
      <FormError message={error} />
    </>
  )
}
