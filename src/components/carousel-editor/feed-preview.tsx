// Feed preview inside Share: a neutral phone frame showing the picked slides as a swipeable post with per-platform
// safe-zone bands, so the creator can spot text covered by captions or action rails before exporting or posting.
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { FullScreenViewer, THUMB_HEIGHT } from '#/components/full-screen-viewer'
import { useReducedMotion } from '#/components/glendy-mark'
import { PhoneFrame } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { Dialog } from '#/components/sheet'
import { Picker, SWITCH } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { aspectLabel, aspectRatio, type Aspect, type Slide } from '#/lib/carousel-doc'
import {
  PREVIEW_PLATFORMS,
  TIKTOK_SAFE_ZONES,
  clampSlideIndex,
  defaultPreviewPlatform,
  fitSlideSize,
  instagramCropFraction,
  instagramSupportsAspect,
  resolvePreviewAccount,
  resolvePreviewCaption,
  type PreviewPlatform,
} from '#/lib/safe-zones'
import { Chevron, useSize, useSource } from './shared'

export type PreviewAccount = {
  platform: string
  name: string
  caption: string
}

const MAX_DOTS = 10

export function FeedPreview({
  slides,
  initialIndex,
  aspect,
  caption,
  accounts,
  onClose,
}: {
  slides: Slide[]
  initialIndex: number
  aspect: Aspect
  caption: string
  accounts: PreviewAccount[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const { conversionId } = useSource()
  const [platform, setPlatform] = useState<PreviewPlatform>(() =>
    defaultPreviewPlatform(aspect, accounts.map((a) => a.platform)),
  )
  const [safeZones, setSafeZones] = useState(true)
  const igSupported = instagramSupportsAspect(aspect)

  return (
    <Dialog labelledBy="feed-preview-heading" onClose={onClose}>
      <h2 id="feed-preview-heading" className="text-xl font-semibold tracking-tight">
        {t('common.preview')}
      </h2>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <Picker
          label={t('editorPanels.previewPlatform')}
          hideLabel
          compact
          value={platform}
          options={PREVIEW_PLATFORMS.map((p) => ({ value: p, label: PLATFORM_LABEL[p] }))}
          onChange={(v) => setPlatform(v as PreviewPlatform)}
        />
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-zinc-700">
          <input
            type="checkbox"
            role="switch"
            checked={safeZones}
            onChange={(e) => setSafeZones(e.currentTarget.checked)}
            className={SWITCH}
          />
          {t('editorPanels.previewSafeZones')}
        </label>
      </div>

      <div className="mt-5">
        <PhoneCarousel
          slides={slides}
          initialIndex={initialIndex}
          aspect={aspect}
          platform={platform}
          account={resolvePreviewAccount(platform, accounts)}
          caption={resolvePreviewCaption(platform, caption, accounts).trim()}
          safeZones={safeZones}
          photoSrc={(id) => photoUrl(conversionId, id)}
          expandable
          className="w-[min(256px,calc(56dvh*0.5))]"
        />
      </div>

      {platform === 'instagram' && !igSupported && (
        <p role="status" className="mt-3 text-center text-xs text-amber-800">
          {t('editorPanels.previewBadAspect', { aspect: aspectLabel(aspect) })}
        </p>
      )}
    </Dialog>
  )
}

/** The slides as a swipeable post in a phone, `className` wide, with buttons beside it (unless `arrows` is false) and dots under it. */
export function PhoneCarousel({
  slides,
  initialIndex = 0,
  aspect,
  platform,
  account,
  caption = '',
  safeZones = false,
  photoSrc,
  arrows = true,
  expandable = false,
  className,
}: {
  slides: Slide[]
  /** The slide to open on. Out of range opens on the nearest one. */
  initialIndex?: number
  aspect: Aspect
  platform: PreviewPlatform
  account: string | null
  caption?: string
  safeZones?: boolean
  photoSrc: (photoId: string) => string
  arrows?: boolean
  /** Whether a slide opens at full size, from a click on it or the button in its corner. */
  expandable?: boolean
  className: string
}) {
  const { t } = useI18n()
  const still = useReducedMotion()
  const [index, setIndex] = useState(initialIndex)
  const [expanded, setExpanded] = useState(false)
  const pager = useRef<HTMLDivElement>(null)
  // The slide a button or key is scrolling to, so the slides passed on the way don't count as current.
  const target = useRef<number | null>(null)
  const count = slides.length
  const current = clampSlideIndex(index, count)
  const cropBand = platform === 'instagram' ? instagramCropFraction(aspect) : 0

  function go(to: number) {
    const next = clampSlideIndex(to, count)
    setIndex(next)
    const el = pager.current
    if (!el || el.clientWidth <= 0) return
    target.current = next
    el.scrollTo({ left: next * el.clientWidth, behavior: still ? 'auto' : 'smooth' })
  }

  function onScroll() {
    const el = pager.current
    if (!el || el.clientWidth <= 0) return
    const at = el.scrollLeft / el.clientWidth
    if (target.current !== null && Math.abs(at - target.current) > 0.02) return
    target.current = null
    setIndex(clampSlideIndex(at, count))
  }

  /** The user takes over the scroll. */
  const release = () => {
    target.current = null
  }

  const expand = expandable ? () => setExpanded(true) : undefined

  return (
    <>
      <div dir="ltr" className="flex items-center justify-center gap-3">
        {arrows && count > 1 && (
          <button
            type="button"
            aria-label={t('editorPanels.previewPrevious')}
            disabled={current === 0}
            onClick={() => go(current - 1)}
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-zinc-100 text-zinc-700 transition-colors hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-default disabled:opacity-30"
          >
            <Chevron flip />
          </button>
        )}

        <div className={`shrink-0 ${className}`}>
          <PhoneFrame>
            {platform === 'tiktok' ? (
              <div className="relative size-full bg-zinc-950">
                <SlidePager
                  key="tiktok"
                  pagerRef={pager}
                  slides={slides}
                  aspect={aspect}
                  photoSrc={photoSrc}
                  current={current}
                  onScroll={onScroll}
                  onTouch={release}
                  onGo={go}
                  onExpand={expand}
                />
                {safeZones && <TikTokSafeZones account={account} caption={caption} />}
                {/* Above the caption band and clear of the action rail. */}
                {expand && <ExpandButton onClick={expand} className="start-2 bottom-[24%]" />}
              </div>
            ) : (
              <div className="flex size-full flex-col justify-center bg-white text-zinc-900">
                <div aria-hidden className="flex flex-none items-center gap-2 px-3 py-2.5">
                  <span className="size-5 rounded-full bg-zinc-200" />
                  {account ? (
                    <span className="truncate text-[11px] font-semibold text-zinc-800">{account}</span>
                  ) : (
                    <span className="h-2.5 w-20 rounded-full bg-zinc-200" />
                  )}
                </div>

                <div className="relative min-h-0 flex-1 bg-zinc-100">
                  <SlidePager
                    key="instagram"
                    pagerRef={pager}
                    slides={slides}
                    aspect={aspect}
                    photoSrc={photoSrc}
                    current={current}
                    onScroll={onScroll}
                    onTouch={release}
                    onGo={go}
                    onExpand={expand}
                  />
                  {count > 1 && (
                    <span
                      aria-hidden
                      className={`pointer-events-none absolute top-2 end-2 rounded-full bg-zinc-950/65 px-2 py-0.5 text-[10px] font-medium text-white tabular-nums ${safeZones ? 'ring-1 ring-dashed ring-white/80' : ''}`}
                    >
                      {current + 1}/{count}
                    </span>
                  )}
                  {safeZones && cropBand > 0 && (
                    <div aria-hidden className="pointer-events-none absolute inset-0">
                      <div
                        style={{ height: `${cropBand * 100}%` }}
                        className="absolute inset-x-0 top-0 border-b border-dashed border-white/70 bg-zinc-950/55"
                      />
                      <div
                        style={{ height: `${cropBand * 100}%` }}
                        className="absolute inset-x-0 bottom-0 border-t border-dashed border-white/70 bg-zinc-950/55"
                      />
                    </div>
                  )}
                  {expand && <ExpandButton onClick={expand} className="end-2 bottom-2" />}
                </div>

                <div aria-hidden className="flex-none px-3 pt-2.5 pb-4">
                  <div className="flex items-center gap-2">
                    <span className="size-3.5 rounded-full bg-zinc-200" />
                    <span className="size-3.5 rounded-full bg-zinc-200" />
                    <span className="size-3.5 rounded-full bg-zinc-200" />
                  </div>
                  {caption ? (
                    <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-zinc-700">{caption}</p>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      <span className="block h-2 w-4/5 rounded-full bg-zinc-200" />
                      <span className="block h-2 w-3/5 rounded-full bg-zinc-100" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </PhoneFrame>
        </div>

        {arrows && count > 1 && (
          <button
            type="button"
            aria-label={t('editorPanels.previewNext')}
            disabled={current === count - 1}
            onClick={() => go(current + 1)}
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-zinc-100 text-zinc-700 transition-colors hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-default disabled:opacity-30"
          >
            <Chevron />
          </button>
        )}
      </div>

      {count > 1 && (
        <div className="mt-4 flex items-center justify-center gap-1.5" aria-live="polite">
          {count > MAX_DOTS ? (
            <span aria-hidden className="text-xs text-zinc-500 tabular-nums">
              {current + 1} / {count}
            </span>
          ) : (
            slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={t('editorPanels.previewGoTo', { number: i + 1 })}
                aria-current={i === current}
                onClick={() => go(i)}
                className={`h-1.5 cursor-pointer rounded-full transition-all focus-visible:outline-2 focus-visible:outline-brand-500 ${i === current ? 'w-4 bg-brand-500' : 'w-1.5 bg-zinc-300 hover:bg-zinc-400'}`}
              />
            ))
          )}
          <span className="sr-only">
            {t('editorPanels.previewPosition', { number: current + 1, total: count })}
          </span>
        </div>
      )}

      {expanded && (
        <FullScreenViewer
          label={t('editorPanels.previewFullSize')}
          items={slides.map((slide, i) => ({
            id: slide.id,
            label: t('editorPanels.nOfTotal', { number: i + 1, total: count }),
            goLabel: t('editorPanels.previewGoTo', { number: i + 1 }),
            thumb: <CarouselSlide slide={slide} aspect={aspect} width={THUMB_HEIGHT * aspectRatio(aspect)} photoSrc={photoSrc} />,
            fit: ({ width, height }) => fitSlideSize(width, height, aspect),
            draw: ({ width }) => <CarouselSlide slide={slide} aspect={aspect} width={width} photoSrc={photoSrc} />,
          }))}
          index={current}
          words={{ previous: t('editorPanels.previewPrevious'), next: t('editorPanels.previewNext'), position: t('editorPanels.previewPosition', { number: current + 1, total: count }), role: t('editorPanels.previewRoleSlide') }}
          onGo={go}
          onClose={() => setExpanded(false)}
        />
      )}
    </>
  )
}

function ExpandButton({ onClick, className }: { onClick: () => void; className: string }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      aria-label={t('editorPanels.previewExpand')}
      title={t('editorPanels.previewExpand')}
      onClick={onClick}
      className={`absolute flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-md transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-brand-500 ${className}`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      </svg>
    </button>
  )
}

function SlidePager({
  pagerRef,
  slides,
  aspect,
  photoSrc,
  current,
  onScroll,
  onTouch,
  onGo,
  onExpand,
}: {
  pagerRef: RefObject<HTMLDivElement | null>
  slides: Slide[]
  aspect: Aspect
  photoSrc: (photoId: string) => string
  current: number
  onScroll: () => void
  onTouch: () => void
  onGo: (to: number) => void
  onExpand?: () => void
}) {
  const { t } = useI18n()
  const [viewportRef, viewport] = useSize<HTMLDivElement>()
  const count = slides.length
  const slideSize = fitSlideSize(viewport.width, viewport.height, aspect)

  // Keep the pager on the current slide after a platform switch or resize. Not when `current` changes: that comes from
  // a scroll under way, and moving the pager then stops it between two slides.
  const align = useEffectEvent(() => {
    const el = pagerRef.current
    if (el) el.scrollLeft = current * el.clientWidth
  })
  useEffect(() => align(), [viewport.width])

  return (
    <div ref={viewportRef} className="size-full">
      <div
        ref={pagerRef}
        tabIndex={0}
        role="group"
        aria-roledescription={t('editorPanels.previewRoleCarousel')}
        aria-label={t('editorPanels.slideCount', { count })}
        onScroll={onScroll}
        onPointerDown={onTouch}
        onWheel={onTouch}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            onGo(current + 1)
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            onGo(current - 1)
          }
        }}
        className="flex size-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((s, i) => (
          <div
            key={s.id}
            role="group"
            aria-roledescription={t('editorPanels.previewRoleSlide')}
            aria-label={t('editorPanels.nOfTotal', { number: i + 1, total: count })}
            onClick={onExpand}
            className={`flex size-full flex-none snap-center items-center justify-center ${onExpand ? 'cursor-zoom-in' : ''}`}
          >
            {slideSize.width > 0 && (
              <CarouselSlide slide={s} aspect={aspect} width={slideSize.width} photoSrc={photoSrc} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function TikTokSafeZones({ account, caption }: { account: string | null; caption: string }) {
  const top = TIKTOK_SAFE_ZONES.find((b) => b.id === 'top')!
  const right = TIKTOK_SAFE_ZONES.find((b) => b.id === 'right')!
  const bottom = TIKTOK_SAFE_ZONES.find((b) => b.id === 'bottom')!
  return (
    <div aria-hidden data-safe-zones="tiktok" className="pointer-events-none absolute inset-0">
      <div
        style={{ top: `${top.top * 100}%`, height: `${top.height * 100}%` }}
        className="absolute inset-x-0 flex items-end justify-center gap-2 border-b border-dashed border-white/45 bg-zinc-950/45 pb-2"
      >
        <span className="h-1.5 w-10 rounded-full bg-white/40" />
        <span className="h-1.5 w-10 rounded-full bg-white/70" />
      </div>

      <div
        style={{
          top: `${right.top * 100}%`,
          left: `${right.left * 100}%`,
          width: `${right.width * 100}%`,
          height: `${right.height * 100}%`,
        }}
        className="absolute flex flex-col items-center justify-around rounded-s-xl border-y border-s border-dashed border-white/45 bg-zinc-950/45 py-2"
      >
        <span className="size-4 rounded-full bg-white/55" />
        <span className="size-4 rounded-full bg-white/55" />
        <span className="size-4 rounded-full bg-white/55" />
        <span className="size-4 rounded-full bg-white/55" />
      </div>

      <div
        style={{ top: `${bottom.top * 100}%`, height: `${bottom.height * 100}%` }}
        className="absolute inset-x-0 flex flex-col justify-end border-t border-dashed border-white/45 bg-zinc-950/55 px-3 pb-3 text-white"
      >
        {account ? (
          <p className="truncate text-[11px] font-semibold">{account}</p>
        ) : (
          <span className="h-2 w-16 rounded-full bg-white/60" />
        )}
        {caption ? (
          <p dir="auto" className="mt-1 line-clamp-2 text-[10px] leading-snug text-white/90">{caption}</p>
        ) : (
          <div className="mt-1.5 space-y-1">
            <span className="block h-1.5 w-4/5 rounded-full bg-white/40" />
            <span className="block h-1.5 w-3/5 rounded-full bg-white/30" />
          </div>
        )}
      </div>
    </div>
  )
}
