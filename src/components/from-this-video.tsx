// The carousels already made from a converted video, on the /carousels/new picker and in the /posts Convert dialog.
import { Link } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import { ERROR_KEY, STEP_KEYS, STEP_OF, ago } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { FormError, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { CarouselListItem } from '#/server/carousel/carousels'
import type { ConversionView } from '#/server/carousel/conversions'
import { fetchCarousels, fetchConversion } from '#/server/carousel/functions'

const PAGE = 20

type List = { at: 'loading' } | { at: 'failed' } | { at: 'ready'; conversion: ConversionView; carousels: CarouselListItem[]; next: string | null; more: 'idle' | 'loading' | 'failed' }

/** A conversion's status and its carousels, newest first. Without a conversion it reads nothing. */
export function useFromThisVideo(conversionId: string | null) {
  const read = useServerFn(fetchCarousels)
  const readConversion = useServerFn(fetchConversion)
  const [list, setList] = useState<List>({ at: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!conversionId) return
    let live = true
    Promise.all([read({ data: { conversionId, limit: PAGE } }), readConversion({ data: { conversionId } })])
      .then(([page, found]) => {
        if (live) setList(page.ok && found.ok ? { at: 'ready', conversion: found.conversion, carousels: page.carousels, next: page.next, more: 'idle' } : { at: 'failed' })
      })
      .catch(() => live && setList({ at: 'failed' }))
    return () => {
      live = false
    }
  }, [conversionId, read, readConversion, attempt])

  return {
    list,
    onRetry: () => {
      setList({ at: 'loading' })
      setAttempt((n) => n + 1)
    },
    onMore: async () => {
      if (!conversionId || list.at !== 'ready' || !list.next || list.more === 'loading') return
      setList({ ...list, more: 'loading' })
      const page = await read({ data: { conversionId, limit: PAGE, before: list.next } }).catch(() => null)
      setList(page?.ok ? { ...list, carousels: [...list.carousels, ...page.carousels], next: page.next, more: 'idle' } : { ...list, more: 'failed' })
    },
  }
}

const STATE = { draft: 'carousels.pickStateDraft', generating: 'carousels.pickStateGenerating', failed: 'carousels.pickStateFailed' } as const satisfies Record<CarouselListItem['status'], PlainKey>

/** Each carousel opens in the editor. A video that isn't ready also links to its progress or failure page. */
export function FromThisVideo({ conversionId, list, onRetry, onMore }: { conversionId: string } & ReturnType<typeof useFromThisVideo>) {
  const i18n = useI18n()
  const { t } = i18n
  const rows = useRef<HTMLUListElement>(null)
  if (list.at === 'loading') {
    return (
      <p role="status" className="py-4 text-center text-sm text-zinc-500">
        {t('common.loading')}
      </p>
    )
  }
  if (list.at === 'failed') {
    return (
      <div role="alert" className="flex items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        <span className="flex-1">{t('carousels.pickFromVideoFailed')}</span>
        <button type="button" onClick={onRetry} className="cursor-pointer font-semibold underline">
          {t('common.retry')}
        </button>
      </div>
    )
  }
  const { conversion, carousels, next, more } = list

  // The last page removes the button, so focus goes to the first new row.
  async function showMore() {
    await onMore()
    requestAnimationFrame(() => rows.current?.children[carousels.length]?.querySelector('a')?.focus())
  }

  const failed = conversion.status === 'failed'
  return (
    <>
      {conversion.status !== 'ready' && (
        <div className={`flex items-center gap-3 rounded-2xl px-4 py-3 text-sm ${failed ? 'bg-red-50 text-red-800' : 'bg-brand-50 text-brand-700'}`}>
          <span className="flex-1">{failed ? t(ERROR_KEY[conversion.errorCode ?? 'unknown']) : t('carousels.listStepRunning', { step: t(STEP_KEYS[STEP_OF[conversion.status]]) })}</span>
          <Link to="/carousels/$conversionId" params={{ conversionId }} className="shrink-0 font-semibold underline">
            {t('carousels.pickDetails')}
          </Link>
        </div>
      )}
      {carousels.length > 0 && (
        <section aria-labelledby="from-this-video" className="space-y-1">
          <div className="flex items-baseline justify-between px-1 pb-1">
            <h2 id="from-this-video" className="text-sm font-semibold text-zinc-700">
              {t('carousels.pickFromVideo')}
            </h2>
            {!next && <span className="text-xs text-zinc-500">{t('carousels.carouselCount', { count: carousels.length })}</span>}
          </div>
          <ul ref={rows} className="max-h-56 [@media(max-height:600px)]:max-h-32 space-y-1 overflow-y-auto">
            {carousels.map((c) => (
              <li key={c.id}>
                <Link
                  to="/carousels/$conversionId/$carouselId"
                  params={{ conversionId, carouselId: c.id }}
                  className="flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
                >
                  <div className="w-10 shrink-0 overflow-hidden rounded-md bg-zinc-100" aria-hidden>
                    {c.cover ? (
                      <CarouselSlide slide={c.cover.slide} aspect={c.cover.aspect} width={40} photoSrc={(id) => photoUrl(conversionId, id)} />
                    ) : (
                      <div className={`aspect-[4/5] ${c.status === 'generating' ? 'motion-safe:animate-pulse' : ''}`} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-900">{c.title || t('carousels.untitledCarousel')}</p>
                    <p className="truncate text-xs text-zinc-500">
                      {[c.slideCount !== null && t('carousels.slideCount', { count: c.slideCount }), t('carousels.pickEdited', { when: ago(i18n, new Date(c.updatedAt)) })].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${c.status === 'failed' ? 'bg-red-50 text-red-800' : 'bg-zinc-100 text-zinc-600'}`}>
                    {t(STATE[c.status])}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <FormError message={more === 'failed' ? t('carousels.pickFromVideoFailed') : null} />
          {next && (
            <button type="button" onClick={() => void showMore()} aria-busy={more === 'loading'} className={`w-full ${buttonClass('secondary', 'sm')}`}>
              {t(more === 'loading' ? 'common.loading' : 'carousels.pickShowMore')}
            </button>
          )}
        </section>
      )}
    </>
  )
}
