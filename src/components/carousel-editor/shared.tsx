// Pieces every part of the carousel editor shares: the prepped video it works on, transcript lookups, and sizing.
import { createContext, use, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { duration } from '#/components/carousel'
import type { Layer, PhotoLayer } from '#/lib/carousel-doc'
import type { SheetView } from '#/server/carousel/conversions'

export type Segment = { startMs: number; endMs: number; text: string }

/** The prepped video behind the carousel: its file for previews, its length, what was said and its storyboard. */
export type EditorSource = { conversionId: string; videoUrl: string | null; durationMs: number; transcript: Segment[]; sheets: SheetView[] }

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

/** The names of the uploads the carousel's photo layers show, by photo id. */
export const PhotoNames = createContext<Record<string, string>>({})

/** Where a photo layer's picture came from: its video moment, such as "0:12", or its upload's name. */
export const photoSource = (layer: PhotoLayer, names: Record<string, string>) => (layer.timeMs !== null ? duration(layer.timeMs) : (names[layer.photoId] ?? null))

/** A row in the layer stack: its icon says the type, so the label is just the words, the name, "Box", "Circle" or "Photo · 0:12". */
export const layerRowLabel = (layer: Layer, names: Record<string, string> = {}) => {
  switch (layer.type) {
    case 'text':
      return layer.text.trim() || 'Text'
    case 'html':
      return layer.name || 'Layer'
    case 'shape':
      return layer.shape === 'rect' ? 'Box' : 'Circle'
    case 'photo': {
      const from = photoSource(layer, names)
      return from ? `Photo · ${from}` : 'Photo'
    }
  }
}

/** What the editor calls a layer: "Text · Ship it", an html layer's name, "Box", "Circle" or "Photo · 0:12". */
export const layerLabel = (layer: Layer, names: Record<string, string> = {}) => (layer.type === 'text' ? `Text · ${layer.text}` : layerRowLabel(layer, names))

/** What the canvas and the inspector act on within the current slide: the slide itself, a layer (maybe being typed in), or its photo in crop mode. */
export type Selection = { kind: 'none' } | { kind: 'layer'; id: string; editing: boolean } | { kind: 'crop' }

export const NONE: Selection = { kind: 'none' }
export const layerSelection = (id: string): Selection => ({ kind: 'layer', id, editing: false })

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
