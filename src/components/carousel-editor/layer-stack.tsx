// The layer stack (docs/design/carousel-editor.md, "The layer stack"): the slide's layers front to back with the slide
// itself last. A row selects, and its grip reorders by pointer or arrow keys, as one layer.move.
import { use, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import type { Layer, Slide } from '#/lib/carousel-doc'
import { NONE, Photos, isLayerSelected, layerRowLabel, layerSelection, toggleLayerSelection, type Selection } from './shared'

type Kind = 'text' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'sparkle' | 'photo' | 'slide'

const ICONS: Record<Kind, ReactNode> = {
  text: (
    <>
      <path d="M5 6V4h14v2" />
      <path d="M12 4v16" />
      <path d="M9 20h6" />
    </>
  ),
  rect: <rect x="4" y="4" width="16" height="16" rx="4" />,
  ellipse: <circle cx="12" cy="12" r="8" />,
  line: <path d="M4 12h16" />,
  arrow: (
    <>
      <path d="M4 12h16" />
      <path d="m14 6 6 6-6 6" />
    </>
  ),
  photo: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="m21 16-5-5-8 8" />
    </>
  ),
  sparkle: <path d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z" />,
  slide: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="3" />
      <circle cx="9" cy="9" r="1.5" />
      <path d="M4 17l5-5 4 4 3-3 4 4" />
    </>
  ),
}

const kindOf = (of: Layer | 'slide'): Kind =>
  of === 'slide' ? 'slide' : of.type === 'shape' ? of.shape : of.type === 'html' ? 'sparkle' : of.type

/** The type icon of a layer, or of the slide itself, in a soft tile. */
export function LayerIcon({ of, active }: { of: Layer | 'slide'; active?: boolean }) {
  return (
    <span aria-hidden className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-brand-100 text-brand-700' : 'bg-zinc-100 text-zinc-600'}`}>
      <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
        {ICONS[kindOf(of)]}
      </svg>
    </span>
  )
}

type Drag = { id: string; pointerId: number; startY: number; from: number; mids: number[]; height: number; active: boolean }

type LayerStackProps = {
  slide: Slide
  index: number
  label?: string
  selection: Selection
  onSelect: (selection: Selection) => void
  onOrder: (layer: Layer, toIndex: number) => void
  /** Phones: picking a row moves on to its properties. */
  onOpen?: () => void
}

export function LayerStack({ slide, index, label, selection, onSelect, onOrder, onOpen }: LayerStackProps) {
  const { t } = useI18n()
  const photos = use(Photos)
  const display = [...slide.layers].reverse()
  const selectedKey = selection.kind === 'layer' ? selection.id : selection.kind === 'none' ? 'slide' : null
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState<{ id: string; dy: number; target: number; height: number } | null>(null)
  const rows = useRef(new Map<string, HTMLLIElement>())

  // A tap on the canvas lands on a row you can see.
  useEffect(() => {
    if (selectedKey) rows.current.get(selectedKey)?.scrollIntoView({ block: 'nearest' })
  }, [selectedKey])

  // Display index to document index: the document runs back to front.
  const order = (from: number, to: number) => onOrder(display[from], display.length - 1 - to)

  const targetAt = (d: Drag, y: number) => d.mids.filter((m, j) => j !== d.from && m < y).length

  function down(e: PointerEvent<HTMLButtonElement>, id: string, from: number) {
    if (e.button !== 0) return
    const mids = display.map((l) => {
      const r = rows.current.get(l.id)!.getBoundingClientRect()
      return r.top + r.height / 2
    })
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, pointerId: e.pointerId, startY: e.clientY, from, mids, height: rows.current.get(id)!.offsetHeight, active: false }
  }

  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    if (!d.active && Math.abs(e.clientY - d.startY) < 4) return
    d.active = true
    setDragging({ id: d.id, dy: e.clientY - d.startY, target: targetAt(d, e.clientY), height: d.height })
  }

  function up(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    drag.current = null
    setDragging(null)
    if (d?.active && e.type === 'pointerup') {
      const to = targetAt(d, e.clientY)
      if (to !== d.from) order(d.from, to)
    }
  }

  function keys(e: KeyboardEvent, from: number) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    // The editor's own arrow keys nudge the selected layer; on a grip they only reorder.
    e.preventDefault()
    e.stopPropagation()
    const to = from + (e.key === 'ArrowUp' ? -1 : 1)
    if (to >= 0 && to < display.length) order(from, to)
  }

  // While one row is dragged, the rows it passes make room.
  const shift = (i: number, from: number, target: number) => (from < target && i > from && i <= target ? -1 : from > target && i >= target && i < from ? 1 : 0)
  const from = dragging ? display.findIndex((l) => l.id === dragging.id) : -1

  const pick = (selection: Selection) => {
    onSelect(selection)
    onOpen?.()
  }
  const row = 'flex h-11 min-w-0 items-center gap-2 rounded-xl text-start text-sm lg:h-9'

  return (
    <div>
      <div className="flex items-baseline gap-2 px-2 pb-2">
        <h2 className="text-[15px] font-semibold">{t('editor.layers')}</h2>
        <span className="text-sm text-zinc-400">{slide.layers.length}</span>
      </div>
      <ol aria-label={t('editor.layerStackLabel')} className="lg:max-h-[40dvh] lg:overflow-y-auto">
        {display.map((l, i) => {
          const selected = isLayerSelected(selection, l.id)
          const label = layerRowLabel(t, l, photos)
          const lifted = dragging?.id === l.id
          const dy = dragging ? (lifted ? dragging.dy : shift(i, from, dragging.target) * dragging.height) : 0
          return (
            <li
              key={l.id}
              ref={(el) => {
                if (el) rows.current.set(l.id, el)
                else rows.current.delete(l.id)
              }}
              style={dy ? { transform: `translateY(${dy}px)` } : undefined}
              className={`group relative flex items-center rounded-xl ${selected ? 'bg-brand-50 text-brand-700' : 'hover:bg-zinc-50'} ${lifted ? 'z-10 bg-white shadow-soft ring-1 ring-brand-500' : 'motion-safe:transition-transform motion-reduce:transition-none'}`}
            >
              <button
                type="button"
                aria-label={t('editor.layerReorder', { name: label })}
                onPointerDown={(e) => down(e, l.id, i)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                onKeyDown={(e) => keys(e, i)}
                className={`flex h-11 w-7 shrink-0 touch-none items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-600 focus-visible:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500 lg:h-9 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 ${lifted ? 'cursor-grabbing lg:opacity-100' : 'cursor-grab'} ${selected ? 'lg:opacity-100' : ''}`}
              >
                <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-current">
                  <circle cx="9" cy="6" r="1.6" />
                  <circle cx="15" cy="6" r="1.6" />
                  <circle cx="9" cy="12" r="1.6" />
                  <circle cx="15" cy="12" r="1.6" />
                  <circle cx="9" cy="18" r="1.6" />
                  <circle cx="15" cy="18" r="1.6" />
                </svg>
              </button>
              <button
                type="button"
                aria-current={selected ? 'true' : undefined}
                onClick={(e) => {
                  if (e.shiftKey) return onSelect(toggleLayerSelection(selection, l.id))
                  pick(layerSelection(l.id))
                }}
                className={`${row} flex-1 pe-3`}
              >
                <LayerIcon of={l} active={selected} />
                <span className="truncate">{label}</span>
              </button>
            </li>
          )
        })}
        <li
          ref={(el) => {
            if (el) rows.current.set('slide', el)
            else rows.current.delete('slide')
          }}
          className="sticky bottom-0 mt-1 border-t border-zinc-100 bg-white pt-1"
        >
          <button
            type="button"
            aria-current={selectedKey === 'slide' ? 'true' : undefined}
            onClick={() => {
              if (selection.kind !== 'none') onSelect(NONE)
              onOpen?.()
            }}
            className={`${row} w-full pe-3 ps-7 hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700`}
          >
            <LayerIcon of="slide" active={selectedKey === 'slide'} />
            <span className="truncate">{label ?? t('editor.slideNumber', { number: index + 1 })}</span>
          </button>
        </li>
      </ol>
    </div>
  )
}
