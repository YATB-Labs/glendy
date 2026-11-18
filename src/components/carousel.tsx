// Shared pieces of the video-to-carousel pages: the copy for every status, block reason and error code, and the
// cover, pill and label helpers. Design: docs/design/video-to-carousel.md.
import { useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { PLATFORM_LABEL } from '#/components/publish'
import { MAX_VIDEO_GB, MAX_VIDEO_MINUTES, type BlockReason, type CarouselError, type ConversionError, type ConversionStatus } from '#/lib/carousel'
import type { PostSummary } from '#/server/carousel/conversions'

export const BLOCK_COPY: Record<BlockReason, string> = {
  already_carousel: "This post is already a carousel, so there's nothing to convert. Pick a video instead.",
  photo: 'This is a photo. Glendy converts videos.',
  no_video: 'This post has no video.',
  too_long: `This video is longer than ${MAX_VIDEO_MINUTES} minutes. Glendy handles up to ${MAX_VIDEO_MINUTES} for now.`,
}

export const ERROR_COPY: Record<ConversionError, string> = {
  post_unavailable: 'The post looks private or deleted, so the download failed. Make it public, then try again.',
  not_a_video: 'This post turned out to be a slideshow, not a video.',
  too_long: BLOCK_COPY.too_long,
  too_large: `This video file is over ${MAX_VIDEO_GB} GB. Glendy can't process it yet.`,
  scrape_failed: "Glendy couldn't reach the video. Try again in a few minutes.",
  download_failed: 'The download kept failing. Try again.',
  transcribe_failed: "Glendy couldn't transcribe the audio. Try again.",
  storyboard_failed: "Glendy couldn't read the video's frames. Try again.",
  unknown: "Something went wrong on Glendy's side. Try again.",
}

/** Why startConversion refused a post. */
export const START_ERROR_COPY: Record<'not_found' | BlockReason, string> = {
  ...BLOCK_COPY,
  not_found: "Glendy can't find that post anymore. Pick another video.",
}

/** The converting checklist, and which step each status is on. A ready video is on step 4 while its first carousel is written. */
export const STEPS = ['Grabbing the video and its cover', 'Listening for what you said', 'Watching it second by second', 'Writing your slides', 'Ready to edit'] as const
export const STEP_OF: Record<ConversionStatus, number> = { queued: 0, downloading: 0, transcribing: 1, storyboarding: 2, ready: 3, failed: 3 }

export const CAROUSEL_ERROR_COPY: Record<CarouselError, string> = {
  script_failed: "Glendy couldn't write a script for this video. Your video is still prepped, so trying again takes about a minute.",
  frames_failed: "Glendy couldn't cut the photos from your video. Try again.",
  not_ready: "This video isn't prepped yet. Glendy writes slides as soon as it is.",
  unknown: "Something went wrong on Glendy's side. Try again.",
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

type PostLike = Pick<PostSummary, 'platform' | 'accountName' | 'mediaType' | 'surface' | 'durationMs'>

export function kindLabel(post: Pick<PostSummary, 'mediaType' | 'surface'>) {
  if (post.mediaType === 'video') return post.surface === 'reel' ? 'Reel' : 'Video'
  return { carousel: 'Carousel', image: 'Photo', text: 'Post', link: 'Post' }[post.mediaType]
}

/** "@dana.cooks" for a handle; a Facebook Page goes by its name. */
export const accountLabel = (post: Pick<PostSummary, 'platform' | 'accountName'>) =>
  post.accountName ? (post.platform === 'facebook' ? post.accountName : `@${post.accountName}`) : PLATFORM_LABEL[post.platform]

/** "TikTok · @dana.cooks" */
export const sourceLabel = (post: PostLike) => `${PLATFORM_LABEL[post.platform]} · ${accountLabel(post)}`

export function duration(ms: number | null) {
  if (ms === null) return null
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** "My video · TikTok Reel · 0:48" */
export const titleLine = (post: PostLike & Pick<PostSummary, 'caption'>) =>
  [post.caption || 'Untitled video', `${PLATFORM_LABEL[post.platform]}${post.mediaType === 'video' && post.surface === 'reel' ? ' Reel' : ''}`, duration(post.durationMs)]
    .filter(Boolean)
    .join(' · ')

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

/** The post's cover from R2, or a soft placeholder with a play mark. Decorative: the caption sits beside it. */
export function Cover({ post, className = '' }: { post: Pick<PostSummary, 'id' | 'hasCover'>; className?: string }) {
  return (
    <div className={`relative aspect-[9/16] shrink-0 overflow-hidden bg-zinc-100 ${className}`}>
      {post.hasCover ? (
        <img src={`/api/posts/${post.id}/cover`} alt="" loading="lazy" className="size-full object-cover" />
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
