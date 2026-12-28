// Shared pieces of the video-to-carousel pages: the message keys for every status, block reason and error code, and
// the cover, pill and label helpers. Design: docs/design/video-to-carousel.md.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { HandoffSheet } from '#/components/agent-handoff'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { GlendyMark } from '#/components/glendy-mark'
import { PLATFORM_LABEL } from '#/components/publish'
import { Dialog } from '#/components/sheet'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { STYLE_NONE, StylePicker } from '#/components/style-picker'
import { Button, CARD, Field, FormError, buttonClass } from '#/components/ui'
import type { BlockReason, CarouselError, ConversionError, ConversionStatus } from '#/lib/carousel'
import type { Day } from '#/lib/calendar'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import { startCarousel, startConversion, startScratchCarousel, startStyledScratchCarousel } from '#/server/carousel/functions'
import { clock } from '#/lib/format'

export const BLOCK_KEY = {
  already_carousel: 'carousels.blockAlreadyCarousel',
  photo: 'carousels.blockPhoto',
  no_video: 'carousels.blockNoVideo',
  too_long: 'carousels.blockTooLong',
  youtube: 'carousels.blockYoutube',
} as const satisfies Record<BlockReason, PlainKey>

/** The reason in a word or two, for a disabled Convert button on a small card. */
export const BLOCK_SHORT_KEY = {
  no_video: 'carousels.blockShortNoVideo',
  too_long: 'carousels.blockShortTooLong',
} as const satisfies Record<Exclude<BlockReason, 'already_carousel' | 'photo' | 'youtube'>, PlainKey>

const SLIDES_MARK = {
  already_carousel: ['carousels.kindCarousel', <><rect x="7" y="4" width="10" height="16" rx="2" /><path d="M4 7v10M20 7v10" /></>],
  photo: ['carousels.kindPhoto', <><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="9" cy="9" r="1.5" /><path d="m21 15-4.5-4.5L6 21" /></>],
} as const satisfies Partial<Record<BlockReason, [PlainKey, ReactNode]>>

/** The corner icon on the cover of a post that is slides already, in place of a Convert button. It sizes to the cover, its `@container`. */
export function SlidesMark({ reason }: { reason: keyof typeof SLIDES_MARK }) {
  const { t } = useI18n()
  const [label, icon] = SLIDES_MARK[reason]
  return (
    <span role="img" aria-label={t(label)} title={t(label)} className="absolute end-1.5 top-1.5 flex size-5 items-center justify-center rounded-full bg-zinc-900/75 text-white @min-[14rem]:end-2.5 @min-[14rem]:top-2.5 @min-[14rem]:size-7">
      <svg aria-hidden viewBox="0 0 24 24" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] @min-[14rem]:size-4">{icon}</svg>
    </span>
  )
}

export const ERROR_KEY = {
  post_unavailable: 'carousels.errorPostUnavailable',
  not_a_video: 'carousels.errorNotAVideo',
  too_long: BLOCK_KEY.too_long,
  too_large: 'carousels.errorTooLarge',
  scrape_failed: 'carousels.errorScrapeFailed',
  download_failed: 'carousels.errorDownloadFailed',
  transcribe_failed: 'carousels.errorTranscribeFailed',
  storyboard_failed: 'carousels.errorStoryboardFailed',
  unknown: 'carousels.errorUnknown',
} as const satisfies Record<ConversionError, PlainKey>

/** Why startConversion refused a post. */
export const START_ERROR_KEY = { ...BLOCK_KEY, not_found: 'carousels.errorPostGone' } as const satisfies Record<'not_found' | BlockReason, PlainKey>

/** The video's prep steps, and which step each status is on. A ready video is on step 4 while its first carousel is written. */
export const STEP_KEYS = ['carousels.stepDownload', 'carousels.stepTranscribe', 'carousels.stepStoryboard', 'carousels.stepWrite', 'carousels.stepReady'] as const satisfies readonly PlainKey[]
export const STEP_OF: Record<ConversionStatus, number> = { queued: 0, downloading: 0, transcribing: 1, storyboarding: 2, ready: 3, failed: 3 }

export const CAROUSEL_ERROR_KEY = {
  script_failed: 'carousels.errorScriptFailed',
  frames_failed: 'carousels.errorFramesFailed',
  not_ready: 'carousels.errorNotReady',
  unknown: 'carousels.errorUnknown',
} as const satisfies Record<CarouselError, PlainKey>

const PILL = {
  busy: ['carousels.pillBusy', 'bg-brand-50 text-brand-700'],
  ready: ['carousels.pillReady', 'bg-emerald-50 text-emerald-800'],
  failed: ['carousels.pillFailed', 'bg-red-50 text-red-800'],
} as const satisfies Record<'busy' | 'ready' | 'failed', [label: PlainKey, tone: string]>

export function StatusPill({ status }: { status: ConversionStatus }) {
  const { t } = useI18n()
  const [label, tone] = PILL[status === 'ready' || status === 'failed' ? status : 'busy']
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{t(label)}</span>
}

type PostLike = Pick<PostSummary, 'platform' | 'accountName' | 'mediaType' | 'surface' | 'durationMs'> & { permalink?: string }

export const isScratchPost = (post: { permalink?: string }) => post.permalink === ''

const MEDIA_KIND_KEY = { carousel: 'carousels.kindCarousel', image: 'carousels.kindPhoto', text: 'carousels.kindPost', link: 'carousels.kindPost' } as const

export function kindKey(post: Pick<PostSummary, 'mediaType' | 'surface'>) {
  if (post.mediaType === 'video') return post.surface === 'reel' ? 'carousels.kindReel' : 'carousels.kindVideo'
  return post.mediaType ? MEDIA_KIND_KEY[post.mediaType] : 'carousels.kindPost'
}

/** "@dana.cooks" for a handle; a Facebook Page goes by its name. */
export const accountLabel = (post: Pick<PostSummary, 'platform' | 'accountName'>) =>
  post.accountName ? (post.platform === 'facebook' ? post.accountName : `@${post.accountName}`) : PLATFORM_LABEL[post.platform]

/** "TikTok · @dana.cooks", or "From scratch" for blank carousels. */
export const sourceLabel = (t: I18n['t'], post: PostLike) => (isScratchPost(post) ? t('carousels.fromScratch') : `${PLATFORM_LABEL[post.platform]} · ${accountLabel(post)}`)

export const duration = (ms: number | null) => (ms === null ? null : clock(ms))

/** "My video · TikTok Reel · 0:48", or the carousel title for blank carousels. */
export const titleLine = (post: PostLike & Pick<PostSummary, 'caption'>, t: I18n['t']) =>
  isScratchPost(post)
    ? post.caption || t('carousels.untitledCarousel')
    : [post.caption || t('carousels.untitledVideo'), post.mediaType === 'video' && post.surface === 'reel' ? t('carousels.platformReel', { platform: PLATFORM_LABEL[post.platform] }) : PLATFORM_LABEL[post.platform], duration(post.durationMs)]
        .filter(Boolean)
        .join(' · ')

/** Create from scratch: a prompt for the creator's own agent, or, with Glendy's agent on, a style and a topic for it. */
export function StartScratch({ brandId, day, onClose }: { brandId: string; day?: Day; onClose: () => void }) {
  return useGlendyAgentEnabled() ? <StartScratchDialog brandId={brandId} day={day} onClose={onClose} /> : <HandoffSheet brandId={brandId} post={null} day={day} onClose={onClose} />
}

export function StartScratchButton({ brandId, variant = 'primary', day }: { brandId: string; variant?: 'primary' | 'secondary'; day?: Day }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant={variant} onClick={() => setOpen(true)} className="w-auto!">
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
          <path d="M8 3v10M3 8h10" />
        </svg>
        {t('carousels.scratchButton')}
      </Button>
      {open && <StartScratch brandId={brandId} day={day} onClose={() => setOpen(false)} />}
    </>
  )
}

function StartScratchDialog({ brandId, day, onClose }: { brandId: string; day?: Day; onClose: () => void }) {
  const { t } = useI18n()
  const titleId = useId()
  const createBlank = useServerFn(startScratchCarousel)
  const createStyled = useServerFn(startStyledScratchCarousel)
  const navigate = useNavigate()
  const [chosen, setChosen] = useState('')
  const [topic, setTopic] = useState('')
  const [pending, setPending] = useState<'styled' | 'blank' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const styledRequestId = useRef(crypto.randomUUID())
  const blankRequestId = useRef(crypto.randomUUID())

  const isStyled = Boolean(chosen && chosen !== STYLE_NONE)

  function updateChosen(next: Parameters<typeof setChosen>[0]) {
    styledRequestId.current = crypto.randomUUID()
    setError(null)
    setChosen(next)
  }

  function updateTopic(next: string) {
    styledRequestId.current = crypto.randomUUID()
    setTopic(next)
  }

  async function startBlank() {
    setPending('blank')
    setError(null)
    const result = await createBlank({ data: { brandId, title: t('carousels.untitledCarousel'), requestId: blankRequestId.current, plannedDay: day } }).catch(() => null)
    if (result?.ok) {
      return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.conversionId, carouselId: result.carousel.id } })
    }
    setPending(null)
    setError(t('carousels.scratchBlankFailed'))
  }

  async function startStyled() {
    if (!isStyled) return startBlank()
    setPending('styled')
    setError(null)
    const result = await createStyled({
      data: { brandId, styleId: chosen, topic: topic.trim() || undefined, requestId: styledRequestId.current, plannedDay: day },
    }).catch(() => null)
    if (result?.ok) {
      return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.conversionId, carouselId: result.carousel.id } })
    }
    setPending(null)
    if (result?.error === 'style_empty') return setError(t('carousels.scratchStyleEmpty'))
    setError(t('carousels.scratchStartFailed'))
  }

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pe-8 text-lg font-semibold tracking-tight">
        {t('carousels.scratchButton')}
      </h2>
      <form
        className="mt-5 space-y-4 text-start"
        onSubmit={(e) => {
          e.preventDefault()
          void startStyled()
        }}
      >
        <StylePicker
          brandId={brandId}
          value={chosen}
          onChange={updateChosen}
          onError={setError}
          noneOption={{ label: t('carousels.scratchBlank'), detail: t('carousels.scratchBlankDetail') }}
          defaultToNone
          disabled={pending !== null}
        />
        {isStyled && (
          <Field
            label={t('carousels.scratchTopic')}
            value={topic}
            onChange={(e) => updateTopic(e.target.value)}
            placeholder={t('carousels.scratchTopicPlaceholder')}
            maxLength={500}
            disabled={pending !== null}
          />
        )}
        <FormError message={error} />
        <div className="flex flex-col gap-2 pt-1 sm:flex-row">
          <Button type="submit" disabled={pending !== null || !chosen}>
            {pending === 'styled' ? t('carousels.scratchStarting') : pending === 'blank' ? t('carousels.scratchOpeningBoard') : isStyled ? t('carousels.scratchDraft') : t('carousels.scratchStartBlank')}
          </Button>
          {isStyled && (
            <Button type="button" variant="secondary" onClick={() => void startBlank()} disabled={pending !== null} className="sm:w-auto sm:flex-none">
              {pending === 'blank' ? t('carousels.scratchOpening') : t('carousels.scratchStartBlank')}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

// UTC, so the server render and the browser agree.
export const dayFormat = (locale: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })

function since(locale: string, justNow: string, date: Date, now: number) {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const minutes = Math.round((now - date.getTime()) / 60_000)
  if (minutes < 1) return justNow
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 24 * 60) return relative.format(-Math.round(minutes / 60), 'hour')
  if (minutes < 7 * 24 * 60) return relative.format(-Math.round(minutes / 1440), 'day')
  return dayFormat(locale).format(date)
}

/** "just now", "5 minutes ago", "yesterday", then a date. */
export const ago = ({ locale, t }: I18n, date: Date, now = Date.now()) => since(locale, t('carousels.justNow'), date, now)

/**
 * The post's cover from R2, or a soft placeholder with a play mark. Decorative: the caption sits beside it. `src`
 * overrides where the cover comes from, such as the public showcase route on the landing page.
 */
export function Cover({ post, className = '', src }: { post: Pick<PostSummary, 'id' | 'hasCover'>; className?: string; src?: string }) {
  return (
    <div className={`relative aspect-[9/16] shrink-0 overflow-hidden bg-zinc-100 ${className}`}>
      {post.hasCover ? (
        <img src={src ?? `/api/posts/${post.id}/cover`} alt="" loading="lazy" className="size-full object-cover" />
      ) : (
        <svg aria-hidden viewBox="0 0 16 16" className="absolute inset-0 m-auto size-5 fill-zinc-400">
          <path d="M5 3.5v9l7-4.5z" />
        </svg>
      )}
    </div>
  )
}

/** Re-runs the page's loader every `ms` while `active`, so a polled page reads through its operation. */
export function useRefreshWhile(active: boolean, ms: number) {
  const router = useRouter()
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void router.invalidate(), ms)
    return () => clearInterval(timer)
  }, [active, ms, router])
}

/**
 * Starts a carousel draft: a new one for a conversion, which then opens in the editor, or a retry of a failed one,
 * which reloads the page it was asked from. `saved` waits for the editor's queued edits, so leaving loses none.
 */
export function useStartCarousel() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start(input: { conversionId: string } | { carouselId: string }, saved?: () => Promise<void>) {
    setPending(true)
    setError(null)
    await saved?.()
    // One id per click, so a submit the network repeats writes one carousel.
    const data = 'conversionId' in input ? { ...input, requestId: crypto.randomUUID() } : input
    const result = await startCarousel({ data }).catch(() => null)
    if (!result?.ok) setError(t(CAROUSEL_ERROR_KEY[result?.error === 'not_ready' ? 'not_ready' : 'unknown']))
    else if ('carouselId' in input) await router.invalidate()
    else await navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.carousel.conversionId, carouselId: result.carousel.id } })
    setPending(false)
  }
  return { start, pending, error }
}

/** A first draft {siteConfig.name} couldn't write, with Try again. */
export function CarouselFailedCard({ carousel, className = '' }: { carousel: CarouselView; className?: string }) {
  const { t } = useI18n()
  const { start, pending, error } = useStartCarousel()
  return (
    <div className={`flex gap-8 p-6 sm:p-8 ${CARD} ${className}`}>
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold tracking-tight">{t('carousels.failedSlidesTitle')}</h1>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {t(CAROUSEL_ERROR_KEY[carousel.errorCode ?? 'unknown'])}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" onClick={() => void start({ carouselId: carousel.id })} disabled={pending} className="w-auto!">
            {pending ? t('carousels.scratchStarting') : t('common.retry')}
          </Button>
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">{t('carousels.failedAside')}</p>
      </div>
    </div>
  )
}

/**
 * A conversion that failed, with Try again, which retries it under a new attempt. Its first carousel stays, and is
 * written once the video is ready.
 */
export function ConversionFailedCard({ brandId, post, errorCode, className = '' }: { brandId: string; post: PostSummary; errorCode: ConversionError | null; className?: string }) {
  const { t } = useI18n()
  const router = useRouter()
  const start = useServerFn(startConversion)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function retry() {
    setPending(true)
    setError(null)
    const result = await start({ data: { brandId, postId: post.id } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(t(result ? START_ERROR_KEY[result.error] : ERROR_KEY.unknown))
    setPending(false)
  }

  return (
    <div className={`flex gap-8 p-6 sm:p-8 ${CARD} ${className}`}>
      <Cover post={post} className="hidden w-36 rounded-2xl grayscale sm:block" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-4">
          <GlendyMark size={56} mood="error" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{t('carousels.failedVideoTitle')}</h1>
            <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(post, t)}</p>
          </div>
        </div>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {t(ERROR_KEY[errorCode ?? 'unknown'])}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" onClick={retry} disabled={pending} className="w-auto!">
            {pending ? t('carousels.scratchStarting') : t('common.retry')}
          </Button>
          <Link to="/carousels/new" className={buttonClass('secondary')}>
            {t('carousels.failedPickAnother')}
          </Link>
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">{t('carousels.failedAside')}</p>
      </div>
    </div>
  )
}
