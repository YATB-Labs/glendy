import { useEffect, useState, type FormEvent } from 'react'
import { CARD, INPUT, buttonClass } from '#/components/ui'
import type { PostError } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'
import { MAX_CAROUSELS, STYLE_ERROR_COPY, type StyleError } from '#/lib/styles'
import { addCarousel, fetchStyle, removeCarousel, retryCarousel } from '#/server/styles/functions'
import type { InspirationCarouselView } from '#/server/styles/inspiration'

const PLATFORM = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' } as const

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

function status(c: InspirationCarouselView) {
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
          {carousels.map((c) => {
            const handle = c.author ? `@${c.author}` : PLATFORM[c.platform]
            const note = c.state === 'failed' ? failedCopy(c.errorCode) : c.state === 'not_a_carousel' ? NOT_A_CAROUSEL[c.mediaType === 'video' ? 'video' : 'other'] : null
            return (
              <li key={c.postId} data-carousel={c.postId} className={`flex flex-wrap items-center gap-4 p-4 ${CARD}`}>
                <div className="flex min-w-0 flex-[1_1_15rem] flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-700">{PLATFORM[c.platform]}</span>
                    <a href={c.permalink} target="_blank" rel="noreferrer" className="text-sm font-semibold hover:underline">
                      {handle}
                    </a>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${PILL[c.state]}`}>{status(c)}</span>
                  </div>
                  {c.caption && <p className="truncate text-sm text-zinc-600">{c.caption}</p>}
                  {note && <p className="text-sm text-red-700">{note}</p>}
                </div>
                {c.slides.length > 0 && (
                  <div className="flex max-w-full gap-1.5 overflow-x-auto">
                    {c.slides.map((s, i) => (
                      <img
                        key={s.assetId}
                        src={`/api/styles/${styleId}/slides/${s.assetId}`}
                        alt={`Slide ${i + 1}`}
                        loading="lazy"
                        className="aspect-[4/5] w-14 flex-none rounded-xl bg-zinc-100 object-cover"
                      />
                    ))}
                  </div>
                )}
                {c.state === 'processing' && (
                  <div aria-hidden className="flex gap-1.5">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <div key={i} className="aspect-[4/5] w-14 flex-none rounded-xl bg-zinc-100 motion-safe:animate-pulse" />
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  {c.state === 'failed' && (
                    <button type="button" onClick={() => void act(retryCarousel, c.postId)} className={buttonClass('secondary', 'sm')}>
                      Try again
                    </button>
                  )}
                  <button type="button" onClick={() => void act(removeCarousel, c.postId)} aria-label={`Remove ${handle}`} className={buttonClass('secondary', 'sm')}>
                    Remove
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
