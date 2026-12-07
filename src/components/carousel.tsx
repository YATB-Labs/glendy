// Shared pieces of the video-to-carousel pages: the copy for every status, block reason and error code, and the
// cover, pill and label helpers. Design: docs/design/video-to-carousel.md.
import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { PLATFORM_LABEL } from '#/components/publish'
import { Button, CARD, FormError, buttonClass } from '#/components/ui'
import { MAX_VIDEO_GB, MAX_VIDEO_MINUTES, type BlockReason, type CarouselError, type SourceError, type SourceStatus } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/boards'
import { removeBoardSource, retryBoardTask, retryBoardTurn, sendBoardMessage } from '#/server/carousel/functions'
import { clock, plural } from '#/lib/format'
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

export const ERROR_COPY: Record<SourceError, string> = {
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

/** Why startBoard refused the picked posts, or a board started from scratch. */
export const START_ERROR_COPY: Record<'not_found' | 'message_required' | BlockReason, string> = {
  ...BLOCK_COPY,
  not_found: `${siteConfig.name} can't find one of those posts anymore. Pick another video.`,
  message_required: `Tell ${siteConfig.name} what the carousel should say, then start.`,
}

/** The video's prep steps, and which step each status is on. A ready video is on step 4 while its first carousel is written. */
export const STEPS = ['Grabbing the video and its cover', 'Listening for what you said', 'Watching it second by second', 'Writing your slides', 'Ready to edit'] as const
export const STEP_OF: Record<SourceStatus, number> = { queued: 0, downloading: 0, transcribing: 1, storyboarding: 2, ready: 3, failed: 3 }

export const CAROUSEL_ERROR_COPY: Record<CarouselError, string> = {
  ...ERROR_COPY,
  script_failed: `${siteConfig.name} couldn't write a script for this video. Your video is still prepped, so trying again takes about a minute.`,
  frames_failed: `${siteConfig.name} couldn't cut the photos from your video. Try again.`,
  context_too_large: `That's more video than ${siteConfig.name} can read at once. Remove a video from the board, then carry on.`,
}

const PILL: Record<'busy' | 'ready' | 'failed', [label: string, tone: string]> = {
  busy: ['Converting', 'bg-brand-50 text-brand-700'],
  ready: ['Ready', 'bg-emerald-50 text-emerald-800'],
  failed: ["Couldn't convert", 'bg-red-50 text-red-800'],
}

export function StatusPill({ status }: { status: SourceStatus }) {
  const [label, tone] = PILL[status === 'ready' || status === 'failed' ? status : 'busy']
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
}

type PostLike = Pick<PostSummary, 'platform' | 'accountName' | 'mediaType' | 'surface' | 'durationMs'>

export function kindLabel(post: Pick<PostSummary, 'mediaType' | 'surface'>) {
  if (post.mediaType === 'video') return post.surface === 'reel' ? 'Reel' : 'Video'
  return post.mediaType ? { carousel: 'Carousel', image: 'Photo', text: 'Post', link: 'Post' }[post.mediaType] : 'Post'
}

/** "@dana.cooks" for a handle; a Facebook Page goes by its name. */
export const accountLabel = (post: Pick<PostSummary, 'platform' | 'accountName'>) =>
  post.accountName ? (post.platform === 'facebook' ? post.accountName : `@${post.accountName}`) : PLATFORM_LABEL[post.platform]

/** "TikTok · @dana.cooks" */
export const sourceLabel = (post: PostLike) => `${PLATFORM_LABEL[post.platform]} · ${accountLabel(post)}`

export const duration = (ms: number | null) => (ms === null ? null : clock(ms))

/** "My video · TikTok Reel · 0:48" */
export const titleLine = (post: PostLike & Pick<PostSummary, 'caption'>) =>
  [post.caption || 'Untitled video', `${PLATFORM_LABEL[post.platform]}${post.mediaType === 'video' && post.surface === 'reel' ? ' Reel' : ''}`, duration(post.durationMs)]
    .filter(Boolean)
    .join(' · ')

/** A board's sources in a line: the first one's title line, and how many more; nothing for a board started from scratch. */
export const sourcesLine = (sources: { post: PostLike & Pick<PostSummary, 'caption'> }[]) =>
  sources.length === 0 ? '' : `${titleLine(sources[0].post)}${sources.length > 1 ? ` + ${plural(sources.length - 1, 'more video')}` : ''}`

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

/** What a client says when Glendy is already answering another message on the board. */
export const BUSY_COPY = `${siteConfig.name} is still on your last message. Try again once it's done.`

/** Where Glendy starts: a new message on a board, a failed turn run again, or a failed task run again. */
export type StartTarget = { boardId: string; turnId?: string; taskId?: string }

/**
 * Starts Glendy on a board: a new message, whose turn drafts a new carousel, or a retry of a failed turn or task. Each
 * reloads the page it was asked from, which then follows the work.
 */
export function useStartCarousel() {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start({ boardId, turnId, taskId }: StartTarget) {
    setPending(true)
    setError(null)
    // One id per click, so a submit the network repeats sends one message.
    const result = await (
      taskId
        ? retryBoardTask({ data: { boardId, taskId } })
        : turnId
          ? retryBoardTurn({ data: { boardId, turnId } })
          : sendBoardMessage({ data: { boardId, messageId: crypto.randomUUID() } })
    ).catch(() => null)
    if (!result?.ok) setError(result?.error === 'busy' ? BUSY_COPY : CAROUSEL_ERROR_COPY.unknown)
    else await router.invalidate()
    setPending(false)
  }
  return { start, pending, error }
}

/**
 * A first draft {siteConfig.name} couldn't write, with Try again, which runs its task again. A carousel from before
 * tasks has none to run, so it goes back to the board instead.
 */
export function CarouselFailedCard({ carousel, taskId, className = '' }: { carousel: CarouselView; taskId: string | undefined; className?: string }) {
  const { start, pending, error } = useStartCarousel()
  return (
    <div className={`flex gap-8 p-6 sm:p-8 ${CARD} ${className}`}>
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold tracking-tight">{siteConfig.name} couldn't write your slides</h1>
        <p role="alert" className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {CAROUSEL_ERROR_COPY[carousel.errorCode ?? 'unknown']}
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          {taskId ? (
            <Button type="button" onClick={() => void start({ boardId: carousel.boardId, taskId })} disabled={pending} className="w-auto!">
              {pending ? 'Starting…' : 'Try again'}
            </Button>
          ) : (
            <Link to="/carousels/$boardId" params={{ boardId: carousel.boardId }} className={buttonClass('secondary')}>
              Back to the board
            </Link>
          )}
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
      </div>
    </div>
  )
}

/** What Remove and continue runs again once the source is gone: the failed turn or task, or nothing. */
export type ContinueTarget = { boardId: string; turnId?: string; taskId?: string }

/** Remove and continue: takes one source off the board and runs again what it failed (removeSource). */
export function RemoveAndContinue({ target, sourceId, size }: { target: ContinueTarget; sourceId: string; size?: 'sm' }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function remove() {
    setPending(true)
    setError(null)
    const { boardId, turnId, taskId } = target
    const retry = turnId ? { turnId } : taskId ? { taskId } : undefined
    const result = await removeBoardSource({ data: { boardId, sourceId, retry } }).catch(() => null)
    if (result?.ok) await router.invalidate()
    else setError(result?.error === 'busy' ? BUSY_COPY : `${siteConfig.name} couldn't remove that video. Try again.`)
    setPending(false)
  }
  return (
    <>
      <button type="button" onClick={() => void remove()} disabled={pending} className={buttonClass('secondary', size)}>
        {pending ? 'Removing…' : 'Remove and continue'}
      </button>
      <FormError message={error} />
    </>
  )
}

/**
 * A source video that failed to prep, with Try again: in the editor it runs the failed turn again, which preps the
 * video again first; on a board with no carousel it sends a new message, whose turn does the same. On a board with
 * other sources, Remove and continue takes this one off and runs the turn again without it; on a board with only this
 * one, Pick another video starts over.
 */
export function SourceFailedCard({
  retry,
  post,
  errorCode,
  removable,
  className = '',
}: {
  retry: StartTarget
  post: PostSummary
  errorCode: SourceError | null
  /** This source, when the board has another one to carry on with. */
  removable?: { sourceId: string }
  className?: string
}) {
  const { start, pending, error } = useStartCarousel()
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
          <Button type="button" onClick={() => void start(retry)} disabled={pending} className="w-auto!">
            {pending ? 'Starting…' : 'Try again'}
          </Button>
          {removable ? (
            <RemoveAndContinue target={retry} sourceId={removable.sourceId} />
          ) : (
            <Link to="/carousels/new" className={buttonClass('secondary')}>
              Pick another video
            </Link>
          )}
        </div>
        <FormError message={error} />
        <p className="mt-4 text-xs text-zinc-500">Even beans have off days.</p>
      </div>
    </div>
  )
}
