// The inspector (docs/design/carousel-editor.md, "Layout", "The layer panel", "The Photo panel"): the slide panel with
// nothing selected, the layer panel for a layer, the Photo panel for the photo, and the slide's layer list under each.
// Every control keeps its value local while it moves and sends one op when it settles.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { duration } from '#/components/carousel'
import { INPUT, TEXTAREA, buttonClass } from '#/components/ui'
import { MAX_TEXT, type Crop, type Layer, type LayerPatch, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { layerSelection, lineFrame, round, useSource, type Selection } from './shared'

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

function Segmented({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <div className="flex rounded-full bg-zinc-100 p-1">
        {options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            onClick={() => value !== v && onChange(v)}
            className="h-9 flex-1 rounded-full text-sm font-medium text-zinc-600 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm"
          >
            {l}
          </button>
        ))}
      </div>
    </div>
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
  onPreview: (timeMs: number) => void
  onCrop: (crop: Crop) => void
  onAdjust: () => void
  onDuplicate: () => void
  onRemove: () => void
  onSelect: (selection: Selection) => void
  canRemove: boolean
  /** More cards for the Photo panel, such as Remove captions. */
  photoTools?: ReactNode
}

export function Inspector(props: InspectorProps) {
  const { slide, index, selection, onSelect } = props
  const selected = selection.kind === 'layer' ? selection.id : null
  const layer = slide.layers.find((l) => l.id === selected)
  const photo = selection.kind === 'photo'
  return (
    <div aria-label="Inspector" role="region">
      {layer ? <LayerPanel {...props} layer={layer} /> : photo ? <PhotoPanel {...props} adjusting={selection.adjusting} /> : <SlidePanel {...props} />}
      <section aria-labelledby="layers-heading" className="mt-6">
        <h3 id="layers-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          Layers on slide {index + 1}
        </h3>
        <ol className="mt-2 flex flex-col-reverse gap-1">
          <li>
            <button
              type="button"
              aria-current={photo ? 'true' : undefined}
              onClick={() => !photo && onSelect({ kind: 'photo', adjusting: false })}
              className="w-full truncate rounded-xl px-3 py-2 text-left text-sm text-zinc-600 hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700"
            >
              Photo{slide.photo.timeMs !== null && ` · ${duration(slide.photo.timeMs)}`}
            </button>
          </li>
          {slide.layers.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-current={l.id === selected ? 'true' : undefined}
                onClick={() => onSelect(layerSelection(l.id))}
                className="w-full truncate rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700"
              >
                {l.type === 'text' ? `Text · ${l.text}` : l.shape === 'rect' ? 'Box' : 'Circle'}
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

function ZoomPhoto({ slide, onCrop }: Pick<InspectorProps, 'slide' | 'onCrop'>) {
  return <CommitRange label="Zoom photo" min={1} max={3} step={0.05} value={slide.photo.crop.zoom} onCommit={(zoom) => onCrop({ ...slide.photo.crop, zoom })} />
}

function SlidePanel({ slide, index, onPreview, onCrop, onDuplicate, onRemove, canRemove }: InspectorProps) {
  const { transcript } = useSource()
  const at = slide.photo.timeMs
  const near = at === null ? [] : transcript.filter((s) => s.endMs > at - 4000 && s.startMs < at + 4000)
  return (
    <>
      <h2 className="font-semibold">Slide {index + 1}</h2>
      <section aria-labelledby="said-heading" className="mt-4">
        <h3 id="said-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          What you said around here
        </h3>
        {near.length === 0 ? (
          <p className="mt-2 px-2.5 text-sm text-zinc-600">No speech here.</p>
        ) : (
          <>
            <ol className="mt-2 space-y-1">
              {near.map((s) => (
                <li key={s.startMs}>
                  <button
                    type="button"
                    onClick={() => onPreview(lineFrame(s))}
                    aria-current={at !== null && at >= s.startMs && at < s.endMs ? 'true' : undefined}
                    className="flex w-full gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current=true]:bg-brand-50"
                  >
                    <span className="w-9 shrink-0 pt-0.5 text-xs font-semibold text-brand-700 tabular-nums">{duration(s.startMs)}</span>
                    <span className="text-sm leading-relaxed">{s.text}</span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="mt-1 px-2.5 text-xs text-zinc-500">Pick a line to preview that moment.</p>
          </>
        )}
      </section>
      <div className="mt-5">
        <ZoomPhoto slide={slide} onCrop={onCrop} />
      </div>
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={onDuplicate} className={buttonClass('secondary', 'sm')}>
          Duplicate slide
        </button>
        <button type="button" onClick={onRemove} disabled={!canRemove} className={buttonClass('secondary', 'sm')}>
          Delete slide
        </button>
      </div>
    </>
  )
}

function PhotoPanel({ slide, adjusting, onAdjust, onCrop, photoTools }: InspectorProps & { adjusting: boolean }) {
  return (
    <>
      <h2 className="font-semibold">Photo</h2>
      <p className="mt-1 text-sm text-zinc-600">{slide.photo.timeMs === null ? 'Your own photo' : `From your video at ${duration(slide.photo.timeMs)}`}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" aria-pressed={adjusting} onClick={onAdjust} className={`${buttonClass('secondary', 'sm')} aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}>
          Adjust photo
        </button>
      </div>
      {/* Before the zoom, so a phone's short sheet shows it without scrolling. */}
      {photoTools && <div className="mt-5 space-y-3">{photoTools}</div>}
      <div className="mt-5">
        <ZoomPhoto slide={slide} onCrop={onCrop} />
      </div>
    </>
  )
}

function LayerPanel({ slide, layer, onUpdate, onOrder, onRemoveLayer }: InspectorProps & { layer: Layer }) {
  const at = slide.layers.indexOf(layer)
  const update = (patch: LayerPatch) => onUpdate(layer, patch)
  return (
    <>
      <h2 className="font-semibold">{layer.type === 'text' ? 'Text' : layer.shape === 'rect' ? 'Box' : 'Circle'}</h2>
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
    </>
  )
}
