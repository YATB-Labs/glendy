// Pieces every part of the carousel editor shares: the prepped video it works on, transcript lookups, and sizing.
import { createContext, use, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { ImageLayer, Layer } from '#/lib/carousel-doc'
import type { SheetView } from '#/server/carousel/conversions'

export type Segment = { startMs: number; endMs: number; text: string }

/** The prepped video behind the carousel: its file for previews, its length, what was said and its storyboard. */
export type EditorSource = { conversionId: string; brandId: string; videoUrl: string | null; durationMs: number; transcript: Segment[]; sheets: SheetView[] }

export const SourceContext = createContext<EditorSource | null>(null)

export function useSource() {
  const source = use(SourceContext)
  if (!source) throw new Error('useSource needs a SourceContext')
  return source
}

const NO_SPEECH: Segment = { startMs: 0, endMs: 0, text: 'No speech here' }

/** The line said at `ms`, or the last one before it. */
export const segmentAt = (transcript: Segment[], ms: number | null) =>
  ms === null ? NO_SPEECH : (transcript.find((s) => ms >= s.startMs && ms < s.endMs) ?? transcript.filter((s) => s.startMs <= ms).at(-1) ?? NO_SPEECH)

export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n))

/** The image files among dropped or pasted ones. */
export const imageFiles = (files: Iterable<File>) => [...files].filter((f) => f.type.startsWith('image/'))
/** A drag that carries files, as opposed to text or a link. */
export const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')

/** The video moment each photo shows, as far as the editor knows: null for a photo not from the video. */
export type Moments = ReadonlyMap<string, number | null>

export const MomentsContext = createContext<{ moments: Moments; remember: (photos: { photoId: string; timeMs: number | null }[]) => void }>({
  moments: new Map(),
  remember: () => {},
})

/** The moment a photo shows: a number for a frame of the video or an edit of one, null otherwise, undefined for no photo. */
export function useMoment(photoId: string | null | undefined) {
  const { moments } = use(MomentsContext)
  return photoId ? (moments.get(photoId) ?? null) : undefined
}

/** The moment of the video an image layer shows: its frame's time, or the moment an edit of one shows. Null for a library photo, an empty slot or your own photo. */
export function useLayerMoment(layer: ImageLayer | null) {
  const { moments } = use(MomentsContext)
  const source = layer?.source
  return source?.kind === 'frame' ? source.timeMs : source?.kind === 'edit' ? (moments.get(source.photoId) ?? null) : null
}

/** What the editor calls an image layer: "Person" for a person placeholder, its own name, or "Photo". */
export const imageName = (layer: ImageLayer) => (layer.role === 'person' ? 'Person' : layer.name || 'Photo')

/** What the editor calls a layer: "Text · Ship it", an html layer's name ("Person · a spot for your photo" for a person placeholder), "Photo", "Box" or "Circle". */
export const layerLabel = (layer: Layer) =>
  layer.type === 'text'
    ? `Text · ${layer.text}`
    : layer.type === 'html'
      ? `${layer.name || 'Layer'}${layer.role === 'person' ? ' · a spot for your photo' : ''}`
      : layer.type === 'image'
        ? imageName(layer)
        : layer.shape === 'rect'
          ? 'Box'
          : 'Circle'

/** What the canvas and the inspector act on within the current slide: the slide itself, a layer (maybe being typed in), or an image layer in crop mode. */
export type Selection = { kind: 'none' } | { kind: 'layer'; id: string; editing: boolean } | { kind: 'crop'; id: string }

export const NONE: Selection = { kind: 'none' }
export const layerSelection = (id: string): Selection => ({ kind: 'layer', id, editing: false })
/** The layer a selection acts on: the selected one, or the one in crop mode. */
export const selectedId = (selection: Selection) => (selection.kind === 'none' ? null : selection.id)

/** Measures an element, so a slide renders at any size from the same document. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

export function MiniButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-11 items-center justify-center rounded-full bg-white text-sm text-zinc-700 shadow-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-40 lg:size-7"
    >
      {children}
    </button>
  )
}
