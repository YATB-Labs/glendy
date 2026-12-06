// The inspector (docs/design/carousel-editor.md, "Layout", "The layer panel", "The slide panel: Remove captions"): the
// slide panel, with everything for the slide and its photo, or the layer panel for a layer, and the layer list under each.
// Every control keeps its value local while it moves and sends one op when it settles.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { duration } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { INPUT, TEXTAREA, buttonClass } from '#/components/ui'
import { MAX_ALTERNATES, MAX_TEXT, round, slidePhoto, type Aspect, type Crop, type Layer, type LayerPatch, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { siteConfig } from '#/lib/site'
import { layerLabel, layerSelection, useMoment, useSource, type Selection } from './shared'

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
  onCrop: (crop: Crop) => void
  onAdjust: () => void
  onDuplicate: () => void
  onRemove: () => void
  /** The slide's alternates, oldest first, and the carousel's shape to draw them in. */
  alternates: Slide[]
  aspect: Aspect
  onAddAlternate: () => void
  onUseAlternate: (alternate: Slide) => void
  onSelect: (selection: Selection) => void
  canRemove: boolean
  /** More cards for the slide's photo, such as Remove captions. */
  photoTools?: ReactNode
}

export function Inspector(props: InspectorProps) {
  const { slide, index, selection, onSelect } = props
  const selected = selection.kind === 'layer' ? selection.id : null
  const layer = slide.layers.find((l) => l.id === selected)
  return (
    <div aria-label="Inspector" role="region">
      {layer ? <LayerPanel {...props} layer={layer} /> : <SlidePanel {...props} adjusting={selection.kind === 'crop'} />}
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
                className="w-full truncate rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-50 aria-[current=true]:bg-brand-50 aria-[current=true]:text-brand-700"
              >
                {layerLabel(l)}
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

function ZoomPhoto({ crop, onCrop }: { crop: Crop } & Pick<InspectorProps, 'onCrop'>) {
  return <CommitRange label="Zoom photo" min={1} max={3} step={0.05} value={crop.zoom} onCommit={(zoom) => onCrop({ ...crop, zoom })} />
}

function SlidePanel(props: InspectorProps & { adjusting: boolean }) {
  return (
    <>
      <h2 className="font-semibold">Slide {props.index + 1}</h2>
      <PhotoSection {...props}>
        <button type="button" onClick={props.onDuplicate} className={buttonClass('secondary', 'sm')}>
          Duplicate slide
        </button>
      </PhotoSection>
      <Alternates {...props} />
    </>
  )
}

/** Other takes on the slide, which keep their place in the carousel: Add alternate saves a copy of it, Use this swaps one in. */
function Alternates({ index, alternates, aspect, onAddAlternate, onUseAlternate }: InspectorProps) {
  const { boardId } = useSource()
  return (
    <section aria-labelledby="alternates-heading" className="mt-6">
      <h3 id="alternates-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        Alternates
      </h3>
      {alternates.length ? (
        <ul className="mt-2 flex flex-wrap gap-3">
          {alternates.map((a, k) => (
            <li key={a.id} data-alternate={a.id} className="flex flex-col items-center gap-1.5">
              <div className="overflow-hidden rounded-lg opacity-60 shadow-soft">
                <CarouselSlide slide={a} aspect={aspect} width={72} photoSrc={(id) => photoUrl(boardId, id)} />
              </div>
              <button type="button" onClick={() => onUseAlternate(a)} className={buttonClass('secondary', 'sm')}>
                Use this<span className="sr-only">: alternate {k + 1} of slide {index + 1}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-zinc-600">Try another take on this slide and keep this one to come back to.</p>
      )}
      <button type="button" onClick={onAddAlternate} disabled={alternates.length >= MAX_ALTERNATES} className={`mt-3 ${buttonClass('secondary', 'sm')}`}>
        Add alternate
      </button>
    </section>
  )
}

/**
 * The slide's photo, on the slide panel and on its own image layer's panel: the moment it shows, Adjust photo, the
 * more cards (Remove captions) and its zoom. `children` are more buttons for the row with Adjust photo.
 */
function PhotoSection({ slide, adjusting, onAdjust, onCrop, photoTools, children }: InspectorProps & { adjusting: boolean; children?: ReactNode }) {
  const photo = slidePhoto(slide)
  const moment = useMoment(photo?.photoId)
  return (
    <>
      <p className="mt-1 text-sm text-zinc-600">
        {!photo ? 'Drawn in layers, with no photo. Pick a moment of your video to add one.' : moment === null ? 'Your own photo' : `From your video at ${duration(moment ?? 0)}`}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {photo && (
          <button type="button" aria-pressed={adjusting} onClick={onAdjust} className={`${buttonClass('secondary', 'sm')} aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}>
            Adjust photo
          </button>
        )}
        {children}
      </div>
      {/* Before the zoom, so a phone's short sheet shows it without scrolling. */}
      {photoTools && <div className="mt-5 space-y-3">{photoTools}</div>}
      {photo && (
        <div className="mt-5">
          <ZoomPhoto crop={photo.crop} onCrop={onCrop} />
        </div>
      )}
    </>
  )
}

function LayerPanel(props: InspectorProps & { layer: Layer }) {
  const { slide, layer, onUpdate, onOrder, onRemoveLayer } = props
  const at = slide.layers.indexOf(layer)
  const update = (patch: LayerPatch) => onUpdate(layer, patch)
  return (
    <>
      <h2 className="font-semibold">{layer.type === 'text' ? 'Text' : layerLabel(layer)}</h2>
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
      {layer.type === 'image' && (
        <>
          {layer.id === slidePhoto(slide)?.id && <PhotoSection {...props} adjusting={false} />}
          <div className="mt-4 space-y-4">
            <p className="text-sm text-zinc-600">Drag the photo to move it, or its corner to resize it.</p>
            <CommitRange label="Opacity" min={0.1} max={1} step={0.05} value={layer.opacity} onCommit={(opacity) => update({ opacity })} />
          </div>
        </>
      )}
      {layer.type === 'html' && (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-zinc-600">{siteConfig.name} drew this layer. Drag it to move it, or its corner to resize it.</p>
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
