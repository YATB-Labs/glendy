import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { CarouselViewer, type ViewerCarousel } from '#/components/carousel-viewer'
import { CARD, INPUT, buttonClass } from '#/components/ui'
import type { PostError } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'
import { MAX_CAROUSELS, STYLE_ERROR_COPY, type StyleError } from '#/lib/styles'
import { addCarousel, fetchStyle, removeCarousel, retryCarousel } from '#/server/styles/functions'
import type { InspirationCarouselView } from '#/server/styles/inspiration'

export const PLATFORM = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' } as const

const PILL: Record<InspirationCarouselView['state'], string> = {
  processing: 'bg-zinc-100 text-zinc-600',
  ready: 'bg-brand-50 text-brand-700',
  failed: 'bg-red-50 text-red-800',
  not_a_carousel: 'bg-red-50 text-red-800',
}

const NOT_A_CAROUSEL = {
  video: "That's a video, so it can't be an inspiration carousel. Link a TikTok photo post or an Instagram carousel instead.",
  other: "That's a single post, not a carousel. Link a TikTok photo post or an Instagram carousel instead.",
}

function failedCopy(code: PostError | null) {
  return code === 'post_unavailable'
    ? `This post is private or was deleted, so ${siteConfig.name} couldn't download it. Make it public, then try again.`
    : `${siteConfig.name} couldn't download it this time. Try again in a few minutes.`
}

const load = (styleId: string) =>
  fetchStyle({ data: { styleId } })
    .then((r) => (r.ok ? r.style.inspirationCarousels : null))
    .catch(() => null)

export function status(c: InspirationCarouselView) {
  if (c.state === 'ready') return `${c.slides.length} ${c.slides.length === 1 ? 'slide' : 'slides'}`
  if (c.state === 'processing') return 'Downloading…'
  return c.state === 'failed' ? "Couldn't download" : 'Not a carousel'
}

/**
 * Design B's "Inspiration carousels": paste a TikTok or Instagram link, watch it download, and see its slides.
 * `ensureCreated` saves a brand-new style first, so a link can be the first thing added.
 */
export function InspirationCarousels({ styleId, initial, ensureCreated }: { styleId: string; initial: InspirationCarouselView[]; ensureCreated: () => Promise<boolean> }) {
  const [carousels, setCarousels] = useState(initial)
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<StyleError | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const downloading = carousels.some((c) => c.state === 'processing')

  const refresh = () => load(styleId).then((latest) => latest && setCarousels(latest))

  // Polls while a link downloads; each tick reads the style through its operation.
  useEffect(() => {
    if (!downloading) return
    const timer = setInterval(() => void load(styleId).then((latest) => latest && setCarousels(latest)), 2000)
    return () => clearInterval(timer)
  }, [downloading, styleId])

  async function add(e: FormEvent) {
    e.preventDefault()
    if (pending || !url.trim()) return
    setPending(true)
    setError(null)
    const result = (await ensureCreated()) ? await addCarousel({ data: { styleId, url } }).catch(() => null) : null
    setPending(false)
    if (!result?.ok) return setError(result?.error ?? 'unsupported_url')
    setUrl('')
    await refresh()
  }

  async function act(fn: typeof retryCarousel | typeof removeCarousel, postId: string) {
    await fn({ data: { styleId, postId } }).catch(() => null)
    await refresh()
  }

  const viewed = carousels.find((c) => c.postId === viewing && c.slides.length > 0)
  const ready = carousels.filter((c) => c.state === 'ready').length
  const full = carousels.length >= MAX_CAROUSELS
  return (
    <section aria-labelledby="carousels-heading" className="mt-8">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="carousels-heading" className="text-lg font-semibold tracking-tight">
          Inspiration carousels
        </h2>
        {carousels.length > 0 && (
          <span className="text-sm text-zinc-500">
            {carousels.length} {carousels.length === 1 ? 'link' : 'links'} · {ready} ready
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-zinc-600">
        Link a TikTok or Instagram carousel. {siteConfig.name} saves its slides and caption and studies how it’s put together.
      </p>

      <form onSubmit={add} className="mt-4 flex flex-wrap gap-2">
        <label htmlFor="carousel-url" className="sr-only">
          Link to a TikTok or Instagram post
        </label>
        <input
          id="carousel-url"
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.instagram.com/p/…"
          autoComplete="off"
          disabled={full}
          aria-invalid={error !== null}
          aria-describedby={error ? 'carousel-url-error' : undefined}
          className={`min-w-0 flex-[1_1_18rem] ${INPUT}`}
        />
        <button type="submit" disabled={pending || full || !url.trim()} className={buttonClass('primary')}>
          {pending ? 'Adding…' : 'Add carousel'}
        </button>
      </form>
      {(error || full) && (
        <p id="carousel-url-error" role={error ? 'alert' : undefined} className={`mt-2 text-sm ${error ? 'text-red-700' : 'text-zinc-500'}`}>
          {STYLE_ERROR_COPY[error ?? 'too_many_carousels']}
        </p>
      )}

      {carousels.length > 0 && (
        <ul className="mt-4 flex flex-col gap-3">
          {carousels.map((c) => (
            <CarouselCard
              key={c.postId}
              carousel={c}
              styleId={styleId}
              onView={() => setViewing(c.postId)}
              onRetry={() => void act(retryCarousel, c.postId)}
              onRemove={() => void act(removeCarousel, c.postId)}
            />
          ))}
        </ul>
      )}
      <CarouselViewer carousel={viewed ? toViewer(styleId, viewed) : null} onClose={() => setViewing(null)} />
    </section>
  )
}

export const handleOf = (c: InspirationCarouselView) => (c.author ? `@${c.author}` : PLATFORM[c.platform])
export const slideUrl = (styleId: string, assetId: string) => `/api/styles/${styleId}/slides/${assetId}`

export const toViewer = (styleId: string, c: InspirationCarouselView): ViewerCarousel => ({
  title: handleOf(c),
  eyebrow: `${PLATFORM[c.platform]} · ${status(c)}`,
  caption: c.caption,
  link: { href: c.permalink, label: `Open on ${PLATFORM[c.platform]}` },
  slides: c.slides.map((s) => ({ id: s.assetId, src: slideUrl(styleId, s.assetId) })),
})

// How many 4rem tiles fit the card at each container width, smallest first. The class names are spelled out so
// Tailwind generates them.
const TIERS = [
  { slots: 3, show: 'flex', hide: 'hidden' },
  { slots: 4, show: '@2xs:flex', hide: '@2xs:hidden' },
  { slots: 5, show: '@sm:flex', hide: '@sm:hidden' },
  { slots: 6, show: '@md:flex', hide: '@md:hidden' },
  { slots: 7, show: '@lg:flex', hide: '@lg:hidden' },
  { slots: 8, show: '@xl:flex', hide: '@xl:hidden' },
  { slots: 9, show: '@2xl:flex', hide: '@2xl:hidden' },
]
/** Slides shown at a tier: all of them if they fit, else one slot fewer to leave room for "+N". */
const shownAt = (slots: number, total: number) => (total <= slots ? total : slots - 1)
const tierClass = (visible: (slots: number) => boolean) => TIERS.map((t) => (visible(t.slots) ? t.show : t.hide)).join(' ')

export const TILE = 'aspect-[4/5] w-16 flex-none overflow-hidden rounded-xl bg-zinc-100'

/** A carousel's slides as a row of small tiles, with "+N" for what doesn't fit the card's width. */
export function SlideStrip({ slides }: { slides: { key: string; src: string }[] }) {
  const total = slides.length
  return (
    <ul aria-hidden className="flex gap-2">
      {slides.slice(0, TIERS.at(-1)!.slots).map((s, i) => (
        <li key={s.key} className={`${TILE} ${tierClass((slots) => i < shownAt(slots, total))}`}>
          <img src={s.src} alt="" loading="lazy" className="size-full object-cover" />
        </li>
      ))}
      {TIERS.filter((t) => total > t.slots).map((t) => (
        <li key={t.slots} className={`${TILE} items-center justify-center text-sm font-medium text-zinc-600 ${tierClass((slots) => slots === t.slots)}`}>
          +{total - shownAt(t.slots, total)}
        </li>
      ))}
    </ul>
  )
}

export function Dots() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
      <circle cx="3" cy="8" r="1.5" />
      <circle cx="8" cy="8" r="1.5" />
      <circle cx="13" cy="8" r="1.5" />
    </svg>
  )
}

export const MENU_ITEM = 'flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-9'

/** A card's "more" menu: what `children` adds (menu items styled with MENU_ITEM), then Remove from style. */
export function CardMenu({ label, onRemove, children }: { label: string; onRemove: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const item = MENU_ITEM
  return (
    <div
      className="relative z-10"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
      }}
    >
      <button
        type="button"
        aria-label={`More for ${label}`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className="flex size-11 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
      >
        <Dots />
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label={label} className={`absolute top-full right-0 z-40 mt-1 w-56 p-2 ${CARD}`}>
            <div role="none" onClick={() => setOpen(false)}>
              {children}
            </div>
            <button type="button" role="menuitem" onClick={() => (setOpen(false), onRemove())} className={`${item} text-red-700`}>
              Remove from style
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function CarouselCard({
  carousel: c,
  styleId,
  onView,
  onRetry,
  onRemove,
}: {
  carousel: InspirationCarouselView
  styleId: string
  onView: () => void
  onRetry: () => void
  onRemove: () => void
}) {
  const handle = handleOf(c)
  const note = c.state === 'failed' ? failedCopy(c.errorCode) : c.state === 'not_a_carousel' ? NOT_A_CAROUSEL[c.mediaType === 'video' ? 'video' : 'other'] : null
  const viewable = c.slides.length > 0
  return (
    <li data-carousel={c.postId} className={`@container relative flex flex-col gap-3 p-4 transition-colors has-[>button:hover]:bg-zinc-50 ${CARD}`}>
      {viewable && (
        <button
          type="button"
          onClick={onView}
          aria-label={`View ${handle}'s carousel`}
          className="absolute inset-0 cursor-pointer rounded-[inherit] focus-visible:outline-2 focus-visible:outline-brand-500"
        />
      )}
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700">{PLATFORM[c.platform]}</span>
            <span className="text-sm font-semibold">{handle}</span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${PILL[c.state]}`}>{status(c)}</span>
          </div>
          {c.caption && <p className="truncate text-sm text-zinc-600">{c.caption}</p>}
        </div>
        <CardMenu label={handle} onRemove={onRemove}>
          <a role="menuitem" href={c.permalink} target="_blank" rel="noreferrer" className={MENU_ITEM}>
            Open on {PLATFORM[c.platform]} ↗
          </a>
        </CardMenu>
      </div>
      {viewable && <SlideStrip slides={c.slides.map((s) => ({ key: s.assetId, src: slideUrl(styleId, s.assetId) }))} />}
      {c.state === 'processing' && (
        <div aria-hidden className="flex gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`${TILE} motion-safe:animate-pulse`} />
          ))}
        </div>
      )}
      {note && <p className="text-sm text-red-700">{note}</p>}
      {c.state === 'failed' && (
        <div>
          <button type="button" onClick={onRetry} className={buttonClass('secondary', 'sm')}>
            Try again
          </button>
        </div>
      )}
    </li>
  )
}
