import { Link, createFileRoute, notFound, redirect, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { ConversionFailedCard, Cover, STEP_KEYS, STEP_OF, titleLine, useRefreshWhile, useStartCarousel } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, FormError, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { isFinal } from '#/lib/carousel'
import type { ConversionView } from '#/server/carousel/conversions'
import { fetchCarousels, fetchConversion, removeConversion } from '#/server/carousel/functions'

export const Route = createFileRoute('/_app/carousels/$conversionId')({
  loader: async ({ params: { conversionId } }) => {
    const [result, list] = await Promise.all([fetchConversion({ data: { conversionId } }), fetchCarousels({ data: { conversionId, limit: 1 } })])
    if (!result.ok) throw notFound()
    const newest = list.ok ? list.carousels.at(0) : undefined
    // A carousel's editor shows the video's prep, then its draft. A failed video stays here, with Try again.
    if (newest && result.conversion.status !== 'failed') {
      throw redirect({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: newest.id } })
    }
    return result
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('carousels.videoToCarousel') }] }),
  component: ConversionPage,
})

/** A conversion with no carousel to open: one whose first carousel was never saved, or was deleted, or a failed one. */
function ConversionPage() {
  const { t } = useI18n()
  const { conversion } = Route.useLoaderData()
  useRefreshWhile(!isFinal(conversion.status), 2000)
  return (
    <main className="mx-auto max-w-4xl px-4 pt-8 pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t('carousels.videoToCarousel')}
      </Link>
      {conversion.status === 'failed' ? (
        <ConversionFailedCard brandId={conversion.brandId} post={conversion.post} errorCode={conversion.errorCode} className="mt-6" />
      ) : conversion.status !== 'ready' ? (
        <Converting conversion={conversion} />
      ) : (
        <Ready conversion={conversion} />
      )}
    </main>
  )
}

function Converting({ conversion }: { conversion: ConversionView }) {
  const { t } = useI18n()
  const current = STEP_OF[conversion.status]
  return (
    <div className={`mt-6 flex gap-8 p-6 sm:p-8 ${CARD}`}>
      <Cover post={conversion.post} className="hidden w-36 rounded-2xl sm:block" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-4">
          <GlendyMark size={56} mood="thinking" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{t('carousels.convertingTitle')}</h1>
            <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post, t)}</p>
          </div>
        </div>
        <ol aria-label={t('carousels.convertingProgress')} className="mt-6 space-y-3">
          {STEP_KEYS.map((label, i) => (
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
              {i < current && <span className="sr-only">{t('carousels.stepDone')}</span>}
              {t(label)}
            </li>
          ))}
        </ol>
        <p className="mt-6 text-sm text-zinc-600">{t('carousels.convertingLeave')}</p>
      </div>
    </div>
  )
}

/** A prepped video with no carousel: the first draft was deleted, so offer a new one or deleting the whole thing. */
function Ready({ conversion }: { conversion: ConversionView }) {
  const { t } = useI18n()
  return (
    <div className={`mt-6 flex flex-wrap items-center justify-between gap-4 p-6 ${CARD}`}>
      <div className="flex min-w-0 items-center gap-3">
        <GlendyMark size={48} mood="happy" />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{t('carousels.preppedTitle')}</h1>
          <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(conversion.post, t)}</p>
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
  const { t } = useI18n()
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
    setError(t('carousels.deleteFailed'))
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={buttonClass('secondary', 'sm')}>
        {t('common.delete')}
      </button>
    )
  }
  return (
    <div role="group" aria-label={t('carousels.deleteGroup')} className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-zinc-700">{t('carousels.deleteQuestion')}</span>
      <button type="button" onClick={confirm} disabled={pending} className={buttonClass('danger', 'sm')}>
        {t(pending ? 'carousels.deletePending' : 'carousels.deleteConfirm')}
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={buttonClass('secondary', 'sm')}>
        {t('common.cancel')}
      </button>
      <FormError message={error} />
    </div>
  )
}

function MakeSlides({ conversionId }: { conversionId: string }) {
  const { t } = useI18n()
  const { start, pending, error } = useStartCarousel()
  return (
    <>
      <button type="button" onClick={() => void start({ conversionId })} disabled={pending} className={buttonClass('secondary', 'sm')}>
        {t(pending ? 'carousels.scratchStarting' : 'carousels.preppedMakeSlides')}
      </button>
      <FormError message={error} />
    </>
  )
}
