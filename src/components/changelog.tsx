// Release notes: the pieces /changelog and the app's What's new drawer share, and the drawer.
import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '#/i18n/react'
import { wordsIn } from '#/i18n/resolve'
import { localizePath } from '#/i18n/urls'
import { formatReleaseDate, isExternal, LAUNCH_VERSION, parseBody, videoEmbed, type LocalizedRelease, type Release, type Span } from '#/lib/changelog'
import { markWhatsNewRead } from '#/server/changelog-functions'
import { GlendyMark } from './glendy-mark'
import { RAIL_LABEL } from './ui'

const PILL_SHAPE =
  'inline-flex cursor-pointer items-center justify-center rounded-full border px-3.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500'
const PILL_TOGGLE = `${PILL_SHAPE} border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 aria-pressed:border-transparent aria-pressed:bg-zinc-950 aria-pressed:text-white aria-pressed:hover:bg-zinc-800`
/** A small pill: white with a hairline, black when pressed. */
export const PILL = `${PILL_TOGGLE} h-8 text-[13px]`
/** A small black pill, for the main link of a row. */
export const PILL_PRIMARY = `${PILL_SHAPE} h-8 border-transparent bg-zinc-950 text-[13px] text-white hover:bg-zinc-800`

function Spans({ spans }: { spans: Span[] }) {
  const { lang } = useI18n()
  return spans.map((span, i) =>
    'href' in span ? (
      <a
        key={i}
        href={localizePath(span.href, lang)}
        {...(isExternal(span.href) && { target: '_blank', rel: 'noopener noreferrer' })}
        className="rounded-sm font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 [&_strong]:text-inherit"
      >
        <Spans spans={span.label} />
      </a>
    ) : span.style === 'code' ? (
      <code key={i} className="rounded-md bg-zinc-100 px-1 py-0.5 font-mono text-[0.88em] text-zinc-800">
        {span.text}
      </code>
    ) : span.style === 'bold' ? (
      <strong key={i} className="font-semibold text-zinc-900">
        {span.text}
      </strong>
    ) : (
      span.text
    ),
  )
}

export function ReleaseBody({ release, className }: { release: LocalizedRelease; className: string }) {
  const { lang } = useI18n()
  return (
    <div {...wordsIn(release.lang, lang)} className={`space-y-3 text-zinc-700 ${className}`}>
      {parseBody(release.body).map((block, i) => {
        if (block.kind === 'image')
          return <img key={i} src={block.src} alt={block.alt} width={block.width} height={block.height} loading="lazy" decoding="async" className="my-5 h-auto w-full rounded-xl border border-zinc-200" />
        if (block.kind === 'list')
          return (
            <ul key={i} className="list-disc space-y-1 ps-5 marker:text-zinc-300">
              {block.items.map((item, j) => (
                <li key={j}>
                  <Spans spans={item} />
                </li>
              ))}
            </ul>
          )
        return (
          <p key={i}>
            <Spans spans={block.spans} />
          </p>
        )
      })}
    </div>
  )
}

type Format = 'long' | 'short'
const FORMATS: { format: Format; field: 'longVideoUrl' | 'shortVideoUrl'; label: 'changelogPage.videoLong' | 'changelogPage.videoShort' }[] = [
  { format: 'long', field: 'longVideoUrl', label: 'changelogPage.videoLong' },
  { format: 'short', field: 'shortVideoUrl', label: 'changelogPage.videoShort' },
]
const videosOf = (release: Release) =>
  FORMATS.flatMap(({ format, field, label }) => {
    const url = release[field]
    return url ? [{ format, label, url }] : []
  })

export function VideoPlayer({ url, format, title }: { url: string; format: Format; title: string }) {
  const embed = videoEmbed(url)
  return (
    <div className={`overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 ${format === 'long' ? 'aspect-video w-full max-w-[560px]' : 'aspect-[9/16] w-[150px]'}`}>
      {embed.kind === 'iframe' ? (
        <iframe
          src={embed.src}
          title={title}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="size-full"
        />
      ) : (
        <video src={embed.src} title={title} controls playsInline preload="metadata" className="size-full bg-black object-contain" />
      )}
    </div>
  )
}

/** A release's videos: a long or short tab when it has both, one player when it has one, nothing when it has none. */
export function ReleaseVideos({ release }: { release: Release }) {
  const { t } = useI18n()
  const videos = videosOf(release)
  const [picked, setPicked] = useState<Format>(videos[0]?.format ?? 'long')
  const shown = videos.find((v) => v.format === picked)
  if (!shown) return null
  return (
    <div className="space-y-3">
      {videos.length > 1 && (
        <div role="group" aria-label={t('changelogPage.videoFormat')} className="flex gap-2">
          {videos.map((v) => (
            <button key={v.format} type="button" aria-pressed={v.format === picked} onClick={() => setPicked(v.format)} className={`${PILL_TOGGLE} h-7 text-xs`}>
              {t(v.label)}
            </button>
          ))}
        </div>
      )}
      <VideoPlayer url={shown.url} format={shown.format} title={`${release.title} (${t(shown.label)})`} />
    </div>
  )
}

// Where this browser kept what it had seen, before the server did.
const SEEN_KEY = 'glendy:whats-new-seen'

/**
 * The sidebar's What's new pill and the drawer it opens over the workspace, by itself on load when the newest release is
 * unread. `releases` is newest first, with at least one.
 */
export function WhatsNew({ releases, unread }: { releases: LocalizedRelease[]; unread: boolean }) {
  const { t } = useI18n()
  const router = useRouter()
  const latest = releases[0].slug
  const pill = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [seenSlug, setSeenSlug] = useState<string>()
  const dot = unread && seenSlug !== latest

  async function markSeen() {
    setSeenSlug(latest)
    try {
      await markWhatsNewRead({ data: { slug: latest } })
      // The cached loader data still says unread, for a return from a page outside the app shell.
      await router.invalidate({ filter: (match) => match.routeId === '/_app' })
      localStorage.removeItem(SEEN_KEY)
    } catch {
      // Nothing was saved, so the next load shows it again.
    }
  }

  // Only on load: a release that turns up mid-session shows the dot and leaves the workspace alone.
  const showUnread = useEffectEvent(() => {
    if (!unread) return
    let seenHere = false
    try {
      seenHere = localStorage.getItem(SEEN_KEY) === latest
    } catch {
      // Storage is blocked: not seen.
    }
    if (!seenHere) setOpen(true)
    void markSeen()
  })
  useEffect(() => {
    // On a timer the cleanup clears, so StrictMode's second run doesn't open and save twice.
    const tick = setTimeout(() => showUnread())
    return () => clearTimeout(tick)
  }, [])

  return (
    <>
      <button
        ref={pill}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (dot) void markSeen()
          setOpen((o) => !o)
        }}
        className="group group/item relative flex h-10 w-full cursor-pointer items-center gap-2 rounded-full border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 rail:w-10 rail:justify-center rail:px-0"
      >
        <GlendyMark size={20} animated={false} />
        <span className={RAIL_LABEL}>{t('changelogPage.whatsNew')}</span>
        {dot && <span role="img" aria-label={t('changelogPage.unread')} className="ms-auto size-2 flex-none rounded-full bg-brand-500 rail:absolute rail:end-0.5 rail:top-0.5" />}
      </button>
      {open && <WhatsNewDrawer releases={releases} pill={pill} onClose={() => setOpen(false)} />}
    </>
  )
}

function WhatsNewDrawer({ releases, pill, onClose }: { releases: LocalizedRelease[]; pill: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { t, lang, locale } = useI18n()
  const panel = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState<string | undefined>(releases[0].slug)
  function dismiss(refocus: boolean) {
    onClose()
    if (refocus) pill.current?.focus()
  }
  const close = useEffectEvent(dismiss)

  // No backdrop: the workspace stays usable. Escape or a press outside the drawer and its pill closes it.
  useEffect(() => {
    closeButton.current?.focus()
    // A modal can already be open on load (the Accounts sheet, after OAuth). It owns these events; the drawer waits behind.
    const modalOpen = () => document.querySelector('dialog:modal')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modalOpen()) close(true)
    }
    const onPointer = (e: PointerEvent) => {
      if (modalOpen()) return
      const target = e.target as Node
      if (!panel.current?.contains(target) && !pill.current?.contains(target)) close(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [pill])

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={t('changelogPage.whatsNew')}
      className="fixed inset-y-0 end-0 z-50 flex w-full flex-col border-s border-zinc-200 bg-white shadow-[-16px_0_40px_-24px_rgb(9_9_11/0.35)] rtl:shadow-[16px_0_40px_-24px_rgb(9_9_11/0.35)] sm:w-[380px] motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out motion-safe:starting:translate-x-full rtl:motion-safe:starting:-translate-x-full"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-2">
        <div>
          <h2 className="font-display text-xl font-[650] tracking-tight text-zinc-950">{t('changelogPage.whatsNew')}</h2>
          <p className="mt-0.5 text-xs text-zinc-500">{t('changelogPage.latest')}</p>
        </div>
        <button
          ref={closeButton}
          type="button"
          aria-label={t('common.close')}
          onClick={() => dismiss(true)}
          className="grid size-8 flex-none cursor-pointer place-items-center rounded-full border border-zinc-200 text-lg leading-none text-zinc-500 transition-colors hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          ×
        </button>
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto px-5">
        {releases.map((release) => {
          const isOpen = expanded === release.slug
          const video = videosOf(release)[0]
          const words = wordsIn(release.lang, lang)
          return (
            <li key={release.slug} className="border-b border-zinc-200 last:border-b-0">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setExpanded(isOpen ? undefined : release.slug)}
                className="w-full cursor-pointer py-3.5 text-start focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                <span className="block text-xs text-zinc-500">
                  {formatReleaseDate(release.date, locale)}
                  {release.version === LAUNCH_VERSION && ` · ${release.version}`}
                </span>
                <span {...words} className="mt-0.5 block text-base font-semibold text-zinc-950">{release.title}</span>
              </button>
              {isOpen && (
                <div className="space-y-3 pb-4">
                  <p {...words} className="text-sm leading-[1.55] text-zinc-600">{release.summary}</p>
                  {video && <VideoPlayer url={video.url} format={video.format} title={release.title} />}
                  <ReleaseBody release={release} className="text-[13.5px] leading-[1.6]" />
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <div className="border-t border-zinc-200 p-4">
        <Link to="/changelog" className="flex h-10 w-full items-center justify-center rounded-full bg-zinc-950 text-sm font-medium text-white transition-colors hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          {t('changelogPage.seeAll')}
        </Link>
      </div>
    </div>,
    document.body,
  )
}
