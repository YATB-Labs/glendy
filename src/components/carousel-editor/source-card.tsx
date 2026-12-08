// The source card (docs/design/carousel-editor.md, "The source card"): where a selected photo slot gets its picture,
// from a moment of the source video or from the brand's library. A fixed height, so switching tabs never moves the canvas.
import { useEffect, useEffectEvent, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { CARD, Segmented, buttonClass } from '#/components/ui'
import type { ImageLayer } from '#/lib/carousel-doc'
import { hasFiles, imageFiles, imageName } from './shared'
import type { BrandAssetView, BrandLibrary } from './library'

export type SourceTab = 'video' | 'library'

/** The tab a slot opens on: where its picture is from, else the library when it holds photos, else the video. */
export function defaultTab(layer: ImageLayer, hasVideo: boolean, libraryHasPhotos: boolean): SourceTab {
  const kind = layer.source?.kind
  if (kind === 'library') return 'library'
  if (kind === 'frame' || kind === 'edit') return hasVideo ? 'video' : 'library'
  return libraryHasPhotos || !hasVideo ? 'library' : 'video'
}

const TILE = 'relative aspect-square overflow-hidden rounded-2xl'
const CHECK = (
  <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 fill-none stroke-current stroke-[3] [stroke-linecap:round] [stroke-linejoin:round]">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
)

type SourceCardProps = {
  layer: ImageLayer
  /** The slide's position, from 0. */
  index: number
  tab: SourceTab
  onTab: (tab: SourceTab) => void
  /** The carousel has a source video to pick a moment from. */
  hasVideo: boolean
  library: BrandLibrary
  onPick: (asset: BrandAssetView) => void
  /** Opens the file picker; the chosen files fill this slot. */
  onUpload: () => void
  /** Files dropped on the library: they join it and fill nothing. */
  onDropFiles: (files: File[]) => void
  /** The video tab's content: the timeline. */
  timeline: ReactNode
  className?: string
}

export function SourceCard({ layer, index, tab, onTab, hasVideo, library, onPick, onUpload, onDropFiles, timeline, className = 'h-72' }: SourceCardProps) {
  return (
    <section aria-labelledby="source-heading" className={`flex w-full max-w-4xl flex-col p-4 ${CARD} ${className}`}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="source-heading" className="mr-auto text-sm font-semibold">
          {imageName(layer)} <span className="font-normal text-zinc-500">· slide {index + 1}</span>
        </h2>
        {hasVideo && <Segmented hideLabel label="Photo source" value={tab} options={[['video', 'Video'], ['library', 'Library']]} onChange={(v) => onTab(v as SourceTab)} />}
        <button type="button" onClick={onUpload} className={buttonClass('secondary', 'sm')}>
          Upload
        </button>
      </div>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {tab === 'video' && hasVideo ? timeline : <LibraryGrid layer={layer} library={library} onPick={onPick} onUpload={onUpload} onDropFiles={onDropFiles} />}
      </div>
    </section>
  )
}

type GridProps = { layer: ImageLayer; library: BrandLibrary; onPick: (asset: BrandAssetView) => void; onUpload: () => void; onDropFiles: (files: File[]) => void }

function LibraryGrid({ layer, library, onPick, onUpload, onDropFiles }: GridProps) {
  const { assets, uploads, loaded, hasMore, loadingMore } = library
  const activeId = layer.source?.kind === 'library' ? layer.source.assetId : null
  const grid = useRef<HTMLDivElement>(null)
  const options = useRef<(HTMLElement | null)[]>([])
  // Roving tabindex: one tile is in the tab order, the active one to begin with.
  const [focusAt, setFocusAt] = useState(() => Math.max(0, assets.findIndex((a) => a.id === activeId)))
  const [over, setOver] = useState(false)
  const at = Math.min(focusAt, Math.max(0, assets.length - 1))

  const more = useRef<HTMLButtonElement>(null)
  const loadMore = useEffectEvent(() => void library.more())
  useEffect(() => {
    const el = more.current
    if (!el || !hasMore) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && loadMore())
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, assets.length])

  const focus = (i: number) => {
    const next = Math.max(0, Math.min(assets.length - 1, i))
    setFocusAt(next)
    // After the roving tabindex has moved with this render.
    requestAnimationFrame(() => options.current[next]?.focus())
  }
  function onKeyDown(e: KeyboardEvent, i: number, asset: BrandAssetView) {
    const columns = grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(' ').length : 4
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
    if (step !== undefined) {
      e.preventDefault()
      e.stopPropagation()
      focus(i + step)
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      focus(e.key === 'Home' ? 0 : assets.length - 1)
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      // Not the editor's Delete, which would remove the selected layer.
      e.preventDefault()
      e.stopPropagation()
      void library.remove(asset)
      focus(Math.min(i, assets.length - 2))
    }
  }

  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setOver(true)
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setOver(false)
      onDropFiles(imageFiles(e.dataTransfer.files))
    },
  }
  const ring = over ? 'ring-2 ring-brand-500 ring-offset-2' : ''

  if (!loaded) {
    return (
      <div aria-hidden className="grid grid-cols-4 gap-2 lg:grid-cols-8">
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} className={`${TILE} bg-zinc-100 motion-safe:animate-pulse`} />
        ))}
      </div>
    )
  }

  if (assets.length === 0 && uploads.length === 0) {
    return (
      <div {...drop} className={`flex h-full min-h-32 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-zinc-300 p-4 text-center ${ring}`}>
        <p className="text-sm font-medium text-zinc-700">Add photos once, use them on any slide.</p>
        <button type="button" onClick={onUpload} className={buttonClass('secondary', 'sm')}>
          Upload
        </button>
      </div>
    )
  }

  return (
    <div {...drop} className={`rounded-2xl ${ring}`}>
      <div ref={grid} className="grid grid-cols-4 gap-2 lg:grid-cols-8">
        <button
          type="button"
          onClick={onUpload}
          className={`${TILE} flex flex-col items-center justify-center gap-0.5 border-2 border-dashed border-zinc-300 text-xs font-medium text-zinc-600 hover:border-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500`}
        >
          <span aria-hidden className="text-lg leading-none">
            +
          </span>
          Upload
        </button>
        {uploads.map((u) => (
          <span key={u.id} aria-hidden className={`${TILE} bg-zinc-100`}>
            <img src={u.previewUrl} alt="" draggable={false} className="size-full object-cover opacity-60" />
            <span className="absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.6)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-shimmer" />
          </span>
        ))}
        <div role="listbox" aria-label="Your photos" className="contents">
          {assets.map((asset, i) => {
            const active = asset.id === activeId
            return (
              <div key={asset.id} role="presentation" className={`group ${TILE} bg-zinc-100`}>
                <button
                  ref={(el) => void (options.current[i] = el)}
                  type="button"
                  role="option"
                  aria-selected={active}
                  aria-label={asset.fileName}
                  tabIndex={i === at ? 0 : -1}
                  onClick={() => onPick(asset)}
                  onFocus={() => setFocusAt(i)}
                  onKeyDown={(e) => onKeyDown(e, i, asset)}
                  className={`absolute inset-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-brand-500 ${active ? 'ring-2 ring-brand-500 ring-inset' : ''}`}
                >
                  <img src={asset.url} alt="" loading="lazy" draggable={false} className="size-full rounded-2xl object-cover" />
                </button>
                {active && (
                  <span aria-hidden className="pointer-events-none absolute right-1.5 bottom-1.5 flex size-5 items-center justify-center rounded-full bg-brand-600 text-white">
                    {CHECK}
                  </span>
                )}
                {/* Pointer only: Delete on a focused tile does the same for the keyboard. */}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden
                  title="Remove from your library"
                  onClick={() => void library.remove(asset)}
                  className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-zinc-900/60 text-sm leading-none text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-zinc-900/80 max-lg:opacity-100"
                >
                  ×
                </button>
              </div>
            )
          })}
        </div>
      </div>
      {hasMore && (
        <button ref={more} type="button" disabled={loadingMore} onClick={() => void library.more()} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  )
}

/** "Removed from your library. Slides using it keep it. · Undo", for the asset just removed. */
export function LibraryToast({ library, className = 'bottom-20' }: { library: BrandLibrary; className?: string }) {
  const { toast } = library
  if (!toast) return null
  return (
    <p role="status" className={`absolute inset-x-4 ${className} z-10 mx-auto flex w-fit max-w-full items-center gap-3 rounded-full bg-zinc-900 py-1.5 pr-1.5 pl-4 text-sm text-white shadow-soft`}>
      Removed from your library. Slides using it keep it.
      <button type="button" onClick={() => void library.restore(toast)} className="h-9 rounded-full px-3 font-semibold text-brand-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-brand-500">
        Undo
      </button>
    </p>
  )
}
