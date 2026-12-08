// The inspector (docs/design/carousel-editor.md, "Layout", "The layer panel", "The slide panel: Remove captions"): the
// slide panel, or the layer panel for a layer (a photo's has its crop, fit, corners and Remove captions), and the layer
// list under each.
// Every control keeps its value local while it moves and sends one op when it settles.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { duration } from '#/components/carousel'
import { photoUrl, sourceId } from '#/components/carousel-slide'
import { INPUT, Segmented, TEXTAREA, buttonClass } from '#/components/ui'
import { MAX_TEXT, round, type Crop, type ImageLayer, type Layer, type LayerPatch, type Slide, type TextLayer } from '#/lib/carousel-doc'
import type { BrandLibrary } from './library'
import { clamp, imageName, layerLabel, layerSelection, selectedId, useLayerMoment, useSource, type Selection } from './shared'

// Layer colors are the creator's content, not UI styling, so they are values in the document.
const SWATCHES = ['#ffffff', '#000000', '#548cff', '#facc15', '#f472b6', '#22c55e']
const HEX = /^#[0-9a-f]{6}$/

/**
 * A text field that sends its words once typing settles: on blur, or after 1 second idle. It keeps what the creator is
 * typing while the document catches up, and takes the document's words whenever it isn't focused.
 */
export function DraftText({ value, onCommit, label, rows = 3 }: { value: string; onCommit: (text: string) => void; label: string; rows?: number }) {
  const [draft, setDraft] = useState(value)
  const [synced, setSynced] = useState(value)
  const [focused, setFocused] = useState(false)
  if (!focused && value !== synced) {
    setSynced(value)
    setDraft(value)
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const commit = (text: string) => {
    clearTimeout(timer.current)
    if (text !== value) onCommit(text)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <textarea
      aria-label={label}
      value={draft}
      rows={rows}
      maxLength={MAX_TEXT}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const text = e.currentTarget.value
        setDraft(text)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => commit(text), 1000)
      }}
      onBlur={() => {
        setFocused(false)
        commit(draft)
      }}
      className={TEXTAREA}
    />
  )
}

/** A range input that moves freely and sends one value when the pointer or key lets go. */
function CommitRange({ label, value, min, max, step, onCommit }: { label: string; value: number; min: number; max: number; step: number; onCommit: (v: number) => void }) {
  const [moving, setMoving] = useState<number | null>(null)
  const settle = () => {
    if (moving !== null && moving !== value) onCommit(moving)
    setMoving(null)
  }
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={moving ?? value}
        onChange={(e) => setMoving(Number(e.currentTarget.value))}
        onPointerUp={settle}
        onKeyUp={settle}
        onBlur={settle}
        className="h-11 w-full accent-brand-600 lg:h-6"
      />
    </label>
  )
}

/** The font size in px at 1080 wide, sent on blur or Enter. */
function SizeField({ layer, onUpdate }: { layer: TextLayer; onUpdate: (patch: LayerPatch) => void }) {
  const px = Math.round(layer.size * 1080)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const next = Number(draft)
    if (draft !== null && next >= 8 && next <= 400 && next !== px) onUpdate({ size: round(next / 1080) })
    setDraft(null)
  }
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">Size</span>
      <input
        type="number"
        inputMode="numeric"
        min={8}
        max={400}
        value={draft ?? px}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        className={`${INPUT} max-w-28`}
      />
    </label>
  )
}

function Swatches({ label, value, onChange, allowNone }: { label: string; value: string | null; onChange: (v: string | null) => void; allowNone?: boolean }) {
  const [hex, setHex] = useState<string | null>(null)
  const pick = (next: string | null) => next !== value && onChange(next)
  return (
    <div role="radiogroup" aria-label={label} className="text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        {allowNone && (
          <button
            type="button"
            role="radio"
            aria-checked={value === null}
            onClick={() => pick(null)}
            className="h-9 rounded-full border border-zinc-200 px-3 text-xs font-medium aria-checked:ring-2 aria-checked:ring-brand-500 aria-checked:ring-offset-2"
          >
            None
          </button>
        )}
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={c}
            onClick={() => pick(c)}
            className="size-9 rounded-full border border-zinc-200 aria-checked:ring-2 aria-checked:ring-brand-500 aria-checked:ring-offset-2"
            style={{ background: c }}
          />
        ))}
        <input
          aria-label={`${label} hex`}
          value={hex ?? value ?? ''}
          placeholder="#hex"
          onChange={(e) => setHex(e.currentTarget.value.trim().toLowerCase())}
          onBlur={() => {
            if (hex !== null && HEX.test(hex)) pick(hex)
            setHex(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className={`${INPUT} h-9 w-24 px-3 text-xs`}
        />
      </div>
    </div>
  )
}

type InspectorProps = {
  slide: Slide
  index: number
  selection: Selection
  onUpdate: (layer: Layer, patch: LayerPatch) => void
  onOrder: (layer: Layer, toIndex: number) => void
  onRemoveLayer: (layer: Layer) => void
  onCrop: (layer: ImageLayer, crop: Crop) => void
  /** Turns crop mode on or off for a photo. */
  onCropMode: (layerId: string) => void
  /** Empties a photo slot, keeping the slot. */
  onRemovePhoto: (layer: ImageLayer) => void
  library: BrandLibrary
  onDuplicate: () => void
  onRemove: () => void
  onSelect: (selection: Selection) => void
  canRemove: boolean
  /** Remove captions, for the slide's photo from the video. */
  photoTools?: ReactNode
}

export function Inspector(props: InspectorProps) {
  const { slide, index, selection, onSelect } = props
  const selected = selectedId(selection)
  const layer = slide.layers.find((l) => l.id === selected)
  return (
    <div aria-label="Inspector" role="region">
      {layer ? <LayerPanel {...props} layer={layer} /> : <SlidePanel {...props} />}
      <section aria-labelledby="layers-heading" className="mt-6">
        <h3 id="layers-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          Layers on slide {index + 1}
        </h3>
        <ol className="mt-2 flex flex-col-reverse gap-1">
          <li>
            <button
              type="button"
              aria-current={layer ? undefined : 'true'}
              onClick={() => layer && onSelect({ kind: 'none' })}
              className="w-full truncate rounded-xl px-3 py-2 text-left text-sm text-zinc-600 hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700"
            >
              The slide itself
            </button>
          </li>
          {slide.layers.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-current={l.id === selected ? 'true' : undefined}
                onClick={() => onSelect(layerSelection(l.id))}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700"
              >
                {l.type === 'image' && <Thumb layer={l} />}
                <span className="truncate">{layerLabel(l)}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>
      {!layer && <DeleteSlide onRemove={props.onRemove} canRemove={props.canRemove} />}
    </div>
  )
}

/** Last in the slide panel, apart from the everyday tools. Undo brings the slide back, so there is no confirm step. */
function DeleteSlide({ onRemove, canRemove }: Pick<InspectorProps, 'onRemove' | 'canRemove'>) {
  return (
    <div className="mt-6 border-t border-zinc-100 pt-4">
      <button type="button" onClick={onRemove} disabled={!canRemove} aria-describedby={canRemove ? undefined : 'delete-slide-hint'} className={`w-full ${buttonClass('dangerSoft', 'sm')}`}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
          <path d="M4 7h16" />
          <path d="M10 11v6M14 11v6" />
          <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
          <path d="M9 7V4h6v3" />
        </svg>
        Delete slide
      </button>
      {!canRemove && (
        <p id="delete-slide-hint" className="mt-1.5 text-center text-xs text-zinc-500">
          A carousel needs at least one slide.
        </p>
      )}
    </div>
  )
}

/** A photo row's 24px picture, or a dashed box while its slot is empty. */
function Thumb({ layer }: { layer: ImageLayer }) {
  const { conversionId, brandId } = useSource()
  const id = sourceId(layer.source)
  return id ? (
    <img src={photoUrl(conversionId, id, brandId)} alt="" draggable={false} className="size-6 shrink-0 rounded-lg bg-zinc-100 object-cover" />
  ) : (
    <span aria-hidden className="size-6 shrink-0 rounded-lg border border-dashed border-zinc-300" />
  )
}

function SlidePanel(props: InspectorProps) {
  return (
    <>
      <h2 className="font-semibold">Slide {props.index + 1}</h2>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={props.onDuplicate} className={buttonClass('secondary', 'sm')}>
          Duplicate slide
        </button>
      </div>
    </>
  )
}

/** Where a photo comes from, after its name: "0:08" for a moment of the video, "Library", "empty" or "removed from library". */
function useSourceNote(layer: ImageLayer, library: BrandLibrary) {
  const moment = useLayerMoment(layer)
  const { source } = layer
  if (!source) return 'empty'
  if (source.kind === 'library') return library.isRemoved(source.assetId) ? 'removed from library' : 'Library'
  return moment === null ? 'Photo' : duration(moment)
}

function PhotoPanel({ layer, library, selection, onUpdate, onCrop, onCropMode, photoTools }: InspectorProps & { layer: ImageLayer }) {
  const note = useSourceNote(layer, library)
  const cropping = selection.kind === 'crop'
  const update = (patch: LayerPatch) => onUpdate(layer, patch)
  const shorter = Math.min(layer.w, layer.h)
  return (
    <>
      <h2 className="font-semibold">
        {imageName(layer)} <span className="font-normal text-zinc-500">· {note}</span>
      </h2>
      {/* Remove captions works on the slide's photo from the video, so it is on that photo's panel. */}
      {photoTools && <div className="mt-4 space-y-3">{photoTools}</div>}
      <div className="mt-4 space-y-4">
        {layer.source && layer.fit === 'cover' && (
          <>
            <button type="button" aria-pressed={cropping} onClick={() => onCropMode(layer.id)} className={`${buttonClass('secondary', 'sm')} aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}>
              Crop
            </button>
            <CommitRange label="Zoom" min={1} max={3} step={0.05} value={layer.crop.zoom} onCommit={(zoom) => onCrop(layer, { ...layer.crop, zoom })} />
          </>
        )}
        <Segmented label="Fit" value={layer.fit} options={[['cover', 'Fill'], ['contain', 'Fit']]} onChange={(fit) => update({ fit: fit as ImageLayer['fit'] })} />
        {/* Half the shorter side is a pill, or a circle on a square. */}
        <CommitRange label="Corners" min={0} max={0.5} step={0.01} value={clamp(layer.radius / shorter, 0, 0.5)} onCommit={(v) => update({ radius: round(v * shorter) })} />
        <CommitRange label="Opacity" min={0.1} max={1} step={0.05} value={layer.opacity} onCommit={(opacity) => update({ opacity })} />
      </div>
    </>
  )
}

function LayerPanel(props: InspectorProps & { layer: Layer }) {
  const { slide, layer, onUpdate, onOrder, onRemoveLayer, onRemovePhoto } = props
  const at = slide.layers.indexOf(layer)
  const update = (patch: LayerPatch) => onUpdate(layer, patch)
  return (
    <>
      {layer.type === 'image' ? <PhotoPanel {...props} layer={layer} /> : <h2 className="font-semibold">{layer.type === 'text' ? 'Text' : layerLabel(layer)}</h2>}
      {layer.type === 'text' && (
        <div className="mt-4 space-y-4">
          <DraftText key={layer.id} label="Text" value={layer.text} onCommit={(text) => update({ text })} />
          <SizeField key={`${layer.id}-size`} layer={layer} onUpdate={update} />
          <Segmented label="Weight" value={String(layer.weight)} options={[['400', 'Regular'], ['700', 'Bold'], ['800', 'Heavy']]} onChange={(v) => update({ weight: Number(v) as TextLayer['weight'] })} />
          <Segmented label="Align" value={layer.align} options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} onChange={(v) => update({ align: v as TextLayer['align'] })} />
          <Swatches key={`${layer.id}-color`} label="Text color" value={layer.color} onChange={(color) => color && update({ color })} />
          <Swatches key={`${layer.id}-outline`} label="Outline" value={layer.outline} onChange={(outline) => update({ outline })} allowNone />
          <Swatches key={`${layer.id}-pill`} label="Pill behind text" value={layer.background} onChange={(background) => update({ background })} allowNone />
        </div>
      )}
      {layer.type === 'shape' && (
        <div className="mt-4 space-y-4">
          <Swatches key={`${layer.id}-fill`} label="Fill" value={layer.fill} onChange={(fill) => fill && update({ fill })} />
          <CommitRange label="Opacity" min={0.1} max={1} step={0.05} value={layer.opacity} onCommit={(opacity) => update({ opacity })} />
        </div>
      )}
      {layer.type === 'html' && (
        <div className="mt-4 space-y-4">
          <CommitRange label="Opacity" min={0.1} max={1} step={0.05} value={layer.opacity} onCommit={(opacity) => update({ opacity })} />
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={() => onOrder(layer, at + 1)} disabled={at === slide.layers.length - 1} className={buttonClass('secondary', 'sm')} title="⌘]">
          Forward
        </button>
        <button type="button" onClick={() => onOrder(layer, at - 1)} disabled={at === 0} className={buttonClass('secondary', 'sm')} title="⌘[">
          Back
        </button>
        <button type="button" onClick={() => onRemoveLayer(layer)} className={buttonClass('secondary', 'sm')} title="Delete">
          Delete
        </button>
      </div>
      {layer.type === 'image' && layer.source && (
        <button type="button" onClick={() => onRemovePhoto(layer)} className="mt-3 text-sm font-medium text-zinc-500 hover:text-zinc-900 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          Remove photo
        </button>
      )}
    </>
  )
}
