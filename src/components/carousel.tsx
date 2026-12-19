// Shared pieces of the video-to-carousel pages: the copy for every status, block reason and error code, and the
// cover, pill and label helpers. Design: docs/design/video-to-carousel.md.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useRef, useState } from 'react'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { GlendyMark } from '#/components/glendy-mark'
import { PLATFORM_LABEL } from '#/components/publish'
import { Dialog } from '#/components/sheet'
import { STYLE_NONE, StylePicker } from '#/components/style-picker'
import { Button, CARD, Field, FormError, buttonClass } from '#/components/ui'
import { MAX_VIDEO_GB, MAX_VIDEO_MINUTES, type BlockReason, type CarouselError, type ConversionError, type ConversionStatus } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import { startCarousel, startConversion, startScratchCarousel, startStyledScratchCarousel } from '#/server/carousel/functions'
import { clock } from '#/lib/format'
import { siteConfig } from '#/lib/site'

export const BLOCK_COPY: Record<BlockReason, string> = {
  already_carousel: "This post is already a carousel, so there's nothing to convert. Pick a video instead.",
  photo: `This is a photo. ${siteConfig.name} converts videos.`,
  no_video: 'This post has no video.',
  too_long: `This video is longer than ${MAX_VIDEO_MINUTES} minutes. ${siteConfig.name} handles up to ${MAX_VIDEO_MINUTES} for now.`,
}

/** The reason in a word or two, for a disabled Convert button on a small card. */
export const BLOCK_SHORT: Record<BlockReason, string> = {
  already_carousel: 'Already a carousel',
  photo: 'Photos are already slides',
  no_video: 'No video to convert',
  too_long: `Over ${MAX_VIDEO_MINUTES} minutes`,
}

export const ERROR_COPY: Record<ConversionError, string> = {
  post_unavailable: 'The post looks private or deleted, so the download failed. Make it public, then try again.',
  not_a_video: 'This post turned out to be a slideshow, not a video.',
  too_long: BLOCK_COPY.too_long,
  too_large: `This video file is over ${MAX_VIDEO_GB} GB. ${siteConfig.name} can't process it yet.`,
  scrape_failed: `${siteConfig.name} couldn't reach the video. Try again in a few minutes.`,
  download_failed: 'The download kept failing. Try again.',
  transcribe_failed: `${siteConfig.name} couldn't transcribe the audio. Try again.`,
  storyboard_failed: `${siteConfig.name} couldn't read the video's frames. Try again.`,
  unknown: `Something went wrong on ${siteConfig.name}'s side. Try again.`,
}

/** Hosted AI generation needs prepaid wallet credit. StartError adds a link to Billing. */
export const WALLET_EMPTY = 'Your wallet is empty. Add credit in Billing, then try again.'

/** Why startConversion refused a post. */
export const START_ERROR_COPY: Record<'not_found' | 'insufficient_funds' | BlockReason, string> = {
  ...BLOCK_COPY,
  not_found: `${siteConfig.name} can't find that post anymore. Pick another video.`,
  insufficient_funds: WALLET_EMPTY,
}

/** A start error, with a link to Billing when it is WALLET_EMPTY. */
export function StartError({ message }: { message: string | null }) {
  if (message !== WALLET_EMPTY) return <FormError message={message} />
  return (
    <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {message}
      <Link to="/billing" className="font-medium text-brand-700 underline-offset-2 hover:underline">
        Add credit
      </Link>
    </p>
  )
}

/** The video's prep steps, and which step each status is on. A ready video is on step 4 while its first carousel is written. */
export const STEPS = ['Grabbing the video and its cover', 'Listening for what you said', 'Watching it second by second', 'Writing your slides', 'Ready to edit'] as const
export const STEP_OF: Record<ConversionStatus, number> = { queued: 0, downloading: 0, transcribing: 1, storyboarding: 2, ready: 3, failed: 3 }

export const CAROUSEL_ERROR_COPY: Record<CarouselError, string> = {
  script_failed: `${siteConfig.name} couldn't write a script for this video. Your video is still prepped, so trying again takes about a minute.`,
  frames_failed: `${siteConfig.name} couldn't cut the photos from your video. Try again.`,
  not_ready: `This video isn't prepped yet. ${siteConfig.name} writes slides as soon as it is.`,
  unknown: `Something went wrong on ${siteConfig.name}'s side. Try again.`,
}

const PILL: Record<'busy' | 'ready' | 'failed', [label: string, tone: string]> = {
  busy: ['Converting', 'bg-brand-50 text-brand-700'],
  ready: ['Ready', 'bg-emerald-50 text-emerald-800'],
  failed: ["Couldn't convert", 'bg-red-50 text-red-800'],
}

export function StatusPill({ status }: { status: ConversionStatus }) {
  const [label, tone] = PILL[status === 'ready' || status === 'failed' ? status : 'busy']
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
}

type PostLike = Pick<PostSummary, 'platform' | 'accountName' | 'mediaType' | 'surface' | 'durationMs'> & { permalink?: string }

export const isScratchPost = (post: { permalink?: string }) => post.permalink === ''

export function kindLabel(post: Pick<PostSummary, 'mediaType' | 'surface'>) {
  if (post.mediaType === 'video') return post.surface === 'reel' ? 'Reel' : 'Video'
  return post.mediaType ? { carousel: 'Carousel', image: 'Photo', text: 'Post', link: 'Post' }[post.mediaType] : 'Post'
}

/** "@dana.cooks" for a handle; a Facebook Page goes by its name. */
export const accountLabel = (post: Pick<PostSummary, 'platform' | 'accountName'>) =>
  post.accountName ? (post.platform === 'facebook' ? post.accountName : `@${post.accountName}`) : PLATFORM_LABEL[post.platform]

/** "TikTok · @dana.cooks", or "From scratch" for blank carousels. */
export const sourceLabel = (post: PostLike) => (isScratchPost(post) ? 'From scratch' : `${PLATFORM_LABEL[post.platform]} · ${accountLabel(post)}`)

export const duration = (ms: number | null) => (ms === null ? null : clock(ms))

/** "My video · TikTok Reel · 0:48", or the carousel title for blank carousels. */
export const titleLine = (post: PostLike & Pick<PostSummary, 'caption'>) =>
  isScratchPost(post)
    ? post.caption || 'Untitled carousel'
    : [post.caption || 'Untitled video', `${PLATFORM_LABEL[post.platform]}${post.mediaType === 'video' && post.surface === 'reel' ? ' Reel' : ''}`, duration(post.durationMs)]
        .filter(Boolean)
        .join(' · ')

/** Opens the create-from-scratch dialog to start from a style or an empty freeform board. */
export function StartScratchButton({
  brandId,
  variant = 'primary',
  label = 'Create from scratch',
}: {
  brandId?: string
  variant?: 'primary' | 'secondary'
  label?: string
}) {
  const glendyAgent = useGlendyAgentEnabled()
  const createBlank = useServerFn(startScratchCarousel)
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(crypto.randomUUID())

  async function startBlankDirectly() {
    setPending(true)
    setError(null)
    const result = await createBlank({ data: { brandId, requestId: requestId.current } }).catch(() => null)
    if (result?.ok) {
      return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.conversionId, carouselId: result.carousel.id } })
    }
    setPending(false)
    setError(`${siteConfig.name} couldn't start a blank carousel. Try again.`)
  }

  return (
    <div className="inline-flex flex-col items-start gap-2">
      <Button
        type="button"
        variant={variant}
        disabled={pending}
        onClick={() => {
          if (glendyAgent) setOpen(true)
          else void startBlankDirectly()
        }}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
          <path d="M8 3v10M3 8h10" />
        </svg>
        {pending ? 'Opening board…' : label}
      </Button>
      <FormError message={error} />
      {glendyAgent && open && <StartScratchDialog brandId={brandId} onClose={() => setOpen(false)} />}
    </div>
  )
}

function StartScratchDialog({ brandId, onClose }: { brandId?: string; onClose: () => void }) {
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
    const result = await createBlank({ data: { brandId, requestId: blankRequestId.current } }).catch(() => null)
    if (result?.ok) {
      return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.conversionId, carouselId: result.carousel.id } })
    }
    setPending(null)
    setError(`${siteConfig.name} couldn't start a blank carousel. Try again.`)
  }

  async function startStyled() {
    if (!isStyled) return startBlank()
    setPending('styled')
    setError(null)
    const result = await createStyled({
      data: { brandId, styleId: chosen, topic: topic.trim() || undefined, requestId: styledRequestId.current },
    }).catch(() => null)
    if (result?.ok) {
      return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.conversionId, carouselId: result.carousel.id } })
    }
    setPending(null)
    if (result?.error === 'insufficient_funds') return setError(WALLET_EMPTY)
    if (result?.error === 'style_empty') return setError('That style is empty. Add a slide or instructions to use it.')
    setError(`${siteConfig.name} couldn't start your carousel. Try again.`)
  }

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pr-8 text-lg font-semibold tracking-tight">
        Create from scratch
      </h2>
      <form
        className="mt-5 space-y-4 text-left"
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
          noneOption={{ label: 'Blank', detail: 'Start on an empty slide' }}
          defaultToNone
          disabled={pending !== null}
        />
        {isStyled && (
          <Field
            label="Topic"
            value={topic}
            onChange={(e) => updateTopic(e.target.value)}
            placeholder={`Optional topic for ${siteConfig.name} to draft`}
            maxLength={500}
            disabled={pending !== null}
          />
        )}
        <StartError message={error} />
        <div className="flex flex-col gap-2 pt-1 sm:flex-row">
          <Button type="submit" disabled={pending !== null || !chosen}>
            {pending === 'styled' ? 'Starting…' : pending === 'blank' ? 'Opening board…' : isStyled ? `Draft with ${siteConfig.name}` : 'Start blank'}
          </Button>
          {isStyled && (
            <Button type="button" variant="secondary" onClick={() => void startBlank()} disabled={pending !== null} className="sm:w-auto sm:flex-none">
              {pending === 'blank' ? 'Opening…' : 'Start blank'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

// UTC, so the server render and the browser agree.
export const day = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/** "just now", "5 minutes ago", "yesterday", then a date. */
export function ago(date: Date, now = Date.now()) {
  const minutes = Math.round((now - date.getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return relative.format(-minutes, 'minute')
  if (minutes < 24 * 60) return relative.format(-Math.round(minutes / 60), 'hour')
  if (minutes < 7 * 24 * 60) return relative.format(-Math.round(minutes / 1440), 'day')
  return day.format(date)
}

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
    if (!result?.ok) setError(result?.error === 'insufficient_funds' ? WALLET_EMPTY : CAROUSEL_ERROR_COPY[result?.error === 'not_ready' ? 'not_ready' : 'unknown'])
    else if ('carouselId' in input) await router.invalidate()
    else await navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: result.carousel.conversionId, carouselId: result.carousel.id } })
    setPending(false)
  }
  return { start, pending, error }
}

/** A first draft {siteConfig.name} couldn't write, with Try again. */
export function CarouselFailedCard({ carousel, className = '' }: { carousel: CarouselView; className?: string }) {
  const { start, pending, error } = useStartCarousel()
  return (
    <div className={`flex gap-8 p-6 sm:p-8 ${CARD} ${className}`}>
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold tracking-tight">{siteConfig.name} couldn't write your slides</h1>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {CAROUSEL_ERROR_COPY[carousel.errorCode ?? 'unknown']}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" onClick={() => void start({ carouselId: carousel.id })} disabled={pending} className="w-auto!">
            {pending ? 'Starting…' : 'Try again'}
          </Button>
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
      </div>
    </div>
  )
}

/**
 * A conversion that failed, with Try again, which retries it under a new attempt. Its first carousel stays, and is
 * written once the video is ready.
 */
export function ConversionFailedCard({ brandId, post, errorCode, className = '' }: { brandId: string; post: PostSummary; errorCode: ConversionError | null; className?: string }) {
  const router = useRouter()
  const start = useServerFn(startConversion)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function retry() {
    setPending(true)
    setError(null)
    const result = await start({ data: { brandId, postId: post.id } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(result ? START_ERROR_COPY[result.error] : ERROR_COPY.unknown)
    setPending(false)
  }

  return (
    <div className={`flex gap-8 p-6 sm:p-8 ${CARD} ${className}`}>
      <Cover post={post} className="hidden w-36 rounded-2xl grayscale sm:block" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-4">
          <GlendyMark size={56} mood="error" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{siteConfig.name} couldn't get this video</h1>
            <p className="mt-0.5 truncate text-sm text-zinc-600">{titleLine(post)}</p>
          </div>
        </div>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {ERROR_COPY[errorCode ?? 'unknown']}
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
