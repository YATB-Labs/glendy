// The properties panel (docs/design/carousel-editor.md, "Layout", "The layer panel", "Remove captions"):
// the slide's panel, or a layer's, in sections under a header. The layer
// stack sits above it. Every control keeps its value local while it moves and sends one op when it settles.
import { Fragment, use, useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { duration } from '#/components/carousel'
import { photoUrl } from '#/components/carousel-slide'
import { CARD, INPUT, Picker, TEXTAREA, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { mergeSwatches, orderFonts, type FontName } from '#/lib/brand-kit'
import { DEFAULT_FRAME_BACKGROUND, DEFAULT_STROKE_WIDTH, DEFAULT_TEXT_LETTER_SPACING, DEFAULT_TEXT_LINE_HEIGHT, DESIGN_WIDTH, MAX_TEXT, round, type HtmlLayer, type Layer, type LayerPatch, type PhotoLayer, type ShapeLayer, type Slide, type TextLayer } from '#/lib/carousel-doc'
import { flipPatch, type AlignKind, type DistributeAxis } from '#/lib/carousel-geometry'
import { isLineShape, resolvedShapeStyle } from '#/lib/carousel-shape'
import { extractHtmlColors, extractHtmlTextSlots, replaceHtmlColor, setHtmlTextSlot } from '#/lib/html-layer'
import { LayerIcon } from './layer-stack'
import { BrandKitContext, Photos, layerRowLabel, momentOf, photoSource, useSource } from './shared'

// Layer colors are the creator's content, not UI styling, so they are values in the document.
const SWATCHES = ['#ffffff', '#000000', '#548cff', '#facc15', '#f472b6', '#22c55e']
const HEX = /^#[0-9a-f]{6}$/
function fontOptions(t: I18n['t'], brandFonts: readonly FontName[]) {
  return orderFonts(brandFonts).map(({ font, brand }) => ({
    value: font,
    label: font,
    detail: brand ? t('editor.fontBrand') : undefined,
    icon: (
      <span className="text-base leading-none text-zinc-700" style={{ fontFamily: `'${font}', ui-sans-serif, system-ui` }}>
        {'Aa'}
      </span>
    ),
  }))
}

/**
 * A text field that sends its words once typing settles: on blur, or after 1 second idle. It keeps what the creator is
 * typing while the document catches up, and takes the document's words whenever it isn't focused.
 */
export function DraftText({
  value,
  onCommit,
  label,
  rows = 3,
  inputRef,
  onBlurDone,
}: {
  value: string
  onCommit: (text: string) => void
  label: string
  rows?: number
  inputRef?: RefObject<HTMLTextAreaElement | null>
  onBlurDone?: () => void
}) {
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
      ref={inputRef}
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
        onBlurDone?.()
      }}
      className={TEXTAREA}
    />
  )
}

/** A range input that moves freely and sends one value when the pointer or key lets go. */
/** A slider that saves on release. `onMove` gets each value while it moves, and null once it settles, for a live preview. */
function CommitRange({
  label,
  value,
  min,
  max,
  step,
  format,
  onCommit,
  onMove,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format?: (v: number) => string
  onCommit: (v: number) => void
  onMove?: (v: number | null) => void
}) {
  const [moving, setMoving] = useState<number | null>(null)
  const shown = moving ?? value
  const settle = () => {
    if (moving !== null && moving !== value) onCommit(moving)
    if (moving !== null) onMove?.(null)
    setMoving(null)
  }
  return (
    <label className="block text-sm">
      <span className="mb-1.5 flex items-baseline justify-between gap-2 font-medium text-zinc-700">
        <span>{label}</span>
        {format && <span className="text-xs text-zinc-500 tabular-nums">{format(shown)}</span>}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        onChange={(e) => {
          const next = Number(e.currentTarget.value)
          setMoving(next)
          onMove?.(next)
        }}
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
  const { t } = useI18n()
  const px = Math.round(layer.size * 1080)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const next = Number(draft)
    if (draft !== null && next >= 8 && next <= 400 && next !== px) onUpdate({ size: round(next / 1080) })
    setDraft(null)
  }
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{t('editor.size')}</span>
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

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }

function Swatches({ label, value, onChange, allowNone }: { label: string; value: string | null; onChange: (v: string | null) => void; allowNone?: boolean }) {
  const { t } = useI18n()
  const { colors: brandColors } = use(BrandKitContext)
  const { brand, rest } = mergeSwatches(brandColors, SWATCHES)
  const [hex, setHex] = useState<string | null>(null)
  const [sampling, setSampling] = useState(false)
  const colorInput = useRef<HTMLInputElement>(null)
  const pick = (next: string | null) => next !== value && onChange(next)
  const sampleColor = async () => {
    const EyeDropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
    if (!EyeDropper) {
      colorInput.current?.click()
      return
    }
    setSampling(true)
    try {
      const { sRGBHex } = await new EyeDropper().open()
      const normalized = sRGBHex.trim().toLowerCase()
      if (HEX.test(normalized)) pick(normalized)
    } catch {
      // User pressed Escape or cancelled the eyedropper.
    } finally {
      setSampling(false)
    }
  }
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
            {t('editor.swatchNone')}
          </button>
        )}
        {[...brand, ...rest].map((c, i) => (
          <Fragment key={c}>
            {i === brand.length && i > 0 && <span aria-hidden className="h-5 w-px bg-zinc-200" />}
            <button
              type="button"
              role="radio"
              aria-checked={value === c}
              aria-label={i < brand.length ? t('editor.swatchBrand', { color: c }) : c}
              onClick={() => pick(c)}
              className="size-9 rounded-full border border-zinc-200 aria-checked:ring-2 aria-checked:ring-brand-500 aria-checked:ring-offset-2"
              style={{ background: c }}
            />
          </Fragment>
        ))}
        <button
          type="button"
          aria-label={t('editor.swatchPick', { name: label })}
          title={t('editor.swatchDropper')}
          disabled={sampling}
          onClick={() => void sampleColor()}
          className="flex size-9 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50"
        >
          <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
            <path d="m2 22 1-1h3l9-9" />
            <path d="M3 21v-3l9-9" />
            <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
          </svg>
        </button>
        <label
          title={t('editor.swatchCustomHint')}
          className="relative flex size-9 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-zinc-200 focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2"
          style={{ background: value ?? DEFAULT_FRAME_BACKGROUND }}
        >
          <span className="sr-only">{t('editor.swatchCustom', { name: label })}</span>
          <input
            ref={colorInput}
            type="color"
            value={value && HEX.test(value) ? value : DEFAULT_FRAME_BACKGROUND}
            onChange={(e) => {
              const next = e.currentTarget.value.trim().toLowerCase()
              if (HEX.test(next)) pick(next)
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
        <input
          aria-label={t('editor.swatchHex', { name: label })}
          value={hex ?? value ?? ''}
          placeholder={t('editor.hexPlaceholder')}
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

type PanelProps = {
  slide: Slide
  index: number
  label?: string
  /** The selected layer, or null for the slide's own panel. */
  layer: Layer | null
  /** All selected layers when multi-selecting; length >= 2 renders the multi-layer panel. */
  selectedLayers?: Layer[]
  onUpdate: (layer: Layer, patch: LayerPatch) => void
  onOrder: (layer: Layer, toIndex: number) => void
  onRemoveLayer: (layer: Layer) => void
  onRemoveLayers?: (layers: Layer[]) => void
  onAlign?: (align: AlignKind) => void
  onDistribute?: (axis: DistributeAxis) => void
  onDuplicateLayer: (layer: Layer) => void
  onRepeatLayer?: (layer: Layer) => void
  /** Opens the frame's menu under the ⋯ button, the same one as a right-click on the board. */
  onMenu?: (e: MouseEvent<HTMLButtonElement>) => void
  menuOpen?: boolean
  onBackground?: (color: string | null) => void
  frameActions?: ReactNode
  /** More cards for the selected photo layer, such as Remove captions. */
  photoTools?: ReactNode
  /** A moment previewed on the timeline for the selected photo layer, not saved yet. */
  previewMs?: number | null
  /** Replace's three sources for the selected photo layer. */
  replace?: ReplaceActions
  /** Crop mode on the canvas for the selected photo layer, as a double-click does. */
  onCrop?: () => void
  /** Whether the selected layer is actively in edit mode (e.g. from double-click or Enter). */
  editing?: boolean
  /** Exits edit mode when an inspector field finishes editing. */
  onStopEditing?: () => void
  /** A layer change shown on the canvas while a slider moves, not saved yet; null when it settles. */
  onLive?: (layer: Layer, patch: LayerPatch | null) => void
}

export type ReplaceActions = { fromVideo?: () => void; fromUploads: () => void; uploadNew: (file: File) => void }

export function Properties(props: PanelProps) {
  if (props.selectedLayers && props.selectedLayers.length > 1) {
    return (
      <MultiLayerPanel
        layers={props.selectedLayers}
        onRemove={props.onRemoveLayers}
        onAlign={props.onAlign}
        onDistribute={props.onDistribute}
      />
    )
  }
  return props.layer ? <LayerPanel {...props} layer={props.layer} /> : <SlidePanel {...props} />
}

const ICON = 'size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]'

function IconButton({ label, title, onClick, disabled, describedBy, danger, menuOpen, children }: { label: string; title?: string; onClick: (e: MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; describedBy?: string; danger?: boolean; menuOpen?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup={menuOpen === undefined ? undefined : 'menu'}
      aria-expanded={menuOpen}
      title={title ?? label}
      aria-describedby={describedBy}
      onClick={onClick}
      disabled={disabled}
      className={`flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-500 disabled:text-zinc-300 aria-expanded:bg-zinc-100 lg:size-8 ${danger ? 'text-red-700 not-disabled:hover:bg-red-50' : 'text-zinc-600 not-disabled:hover:bg-zinc-100'}`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className={ICON}>
        {children}
      </svg>
    </button>
  )
}

export const DuplicateIcon = (
  <>
    <rect x="9" y="9" width="11" height="11" rx="3" />
    <path d="M5 15V7a3 3 0 0 1 3-3h8" />
  </>
)
export const TrashIcon = (
  <>
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
    <path d="M9 7V4h6v3" />
  </>
)

function PanelHeader({ of, title, children }: { of: Layer | 'slide'; title: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 pb-1">
      <LayerIcon of={of} active />
      <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h2>
      {children}
    </div>
  )
}

/** A native disclosure under a hairline: the controls for one part of the layer. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="group border-b border-zinc-100 py-3 last:border-b-0">
      <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
        {title}
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 -rotate-90 rtl:rotate-90 fill-none stroke-zinc-400 stroke-2 [stroke-linecap:round] [stroke-linejoin:round] group-open:rotate-0 motion-safe:transition-transform">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="mt-3 space-y-4">{children}</div>
    </details>
  )
}

const ALIGN_BUTTONS: { kind: AlignKind; label: PlainKey; icon: ReactNode }[] = [
  {
    kind: 'left',
    label: 'editor.alignLeft',
    icon: (
      <>
        <path d="M4 4v16" />
        <rect x="8" y="6" width="12" height="4" rx="1" />
        <rect x="8" y="14" width="8" height="4" rx="1" />
      </>
    ),
  },
  {
    kind: 'center',
    label: 'editor.alignCenter',
    icon: (
      <>
        <path d="M12 4v16" />
        <rect x="5" y="6" width="14" height="4" rx="1" />
        <rect x="7" y="14" width="10" height="4" rx="1" />
      </>
    ),
  },
  {
    kind: 'right',
    label: 'editor.alignRight',
    icon: (
      <>
        <path d="M20 4v16" />
        <rect x="4" y="6" width="12" height="4" rx="1" />
        <rect x="8" y="14" width="8" height="4" rx="1" />
      </>
    ),
  },
  {
    kind: 'top',
    label: 'editor.alignTop',
    icon: (
      <>
        <path d="M4 4h16" />
        <rect x="6" y="8" width="4" height="12" rx="1" />
        <rect x="14" y="8" width="4" height="8" rx="1" />
      </>
    ),
  },
  {
    kind: 'middle',
    label: 'editor.alignMiddle',
    icon: (
      <>
        <path d="M4 12h16" />
        <rect x="6" y="5" width="4" height="14" rx="1" />
        <rect x="14" y="7" width="4" height="10" rx="1" />
      </>
    ),
  },
  {
    kind: 'bottom',
    label: 'editor.alignBottom',
    icon: (
      <>
        <path d="M4 20h16" />
        <rect x="6" y="4" width="4" height="12" rx="1" />
        <rect x="14" y="8" width="4" height="8" rx="1" />
      </>
    ),
  },
]

function MultiLayerPanel({
  layers,
  onRemove,
  onAlign,
  onDistribute,
}: {
  layers: Layer[]
  onRemove?: (layers: Layer[]) => void
  onAlign?: (align: AlignKind) => void
  onDistribute?: (axis: DistributeAxis) => void
}) {
  const { t } = useI18n()
  const canDistribute = layers.length >= 3
  return (
    <div>
      <PanelHeader of={layers[0]} title={t('editor.layerCount', { count: layers.length })}>
        {onRemove && (
          <IconButton label={t('editor.deleteLayers')} onClick={() => onRemove(layers)} danger>
            {TrashIcon}
          </IconButton>
        )}
      </PanelHeader>
      {onAlign && (
        <Section title={t('editor.align')}>
          <div className="grid grid-cols-6 gap-1">
            {ALIGN_BUTTONS.map((btn) => (
              <IconButton key={btn.kind} label={t(btn.label)} onClick={() => onAlign(btn.kind)}>
                {btn.icon}
              </IconButton>
            ))}
          </div>
        </Section>
      )}
      {onDistribute && (
        <Section title={t('editor.distribute')}>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-label={t('editor.distributeX')}
              disabled={!canDistribute}
              onClick={() => onDistribute('x')}
              className={buttonClass('secondary', 'sm')}
            >
              {t('editor.horizontal')}
            </button>
            <button
              type="button"
              aria-label={t('editor.distributeY')}
              disabled={!canDistribute}
              onClick={() => onDistribute('y')}
              className={buttonClass('secondary', 'sm')}
            >
              {t('editor.vertical')}
            </button>
          </div>
        </Section>
      )}
    </div>
  )
}

function SlidePanel({ slide, index, label, onMenu, menuOpen = false, onBackground, frameActions }: PanelProps) {
  const { t } = useI18n()
  return (
    <div>
      <PanelHeader of="slide" title={label ?? t('editor.slideNumber', { number: index + 1 })}>
        {onMenu && (
          <IconButton label={t('editor.frameOptions')} onClick={onMenu} menuOpen={menuOpen}>
            <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3.5} />
          </IconButton>
        )}
      </PanelHeader>
      {onBackground && (
        <Section title={t('editor.background')}>
          <Swatches
            key={`${slide.id}-bg`}
            label={t('editor.frameColor')}
            value={slide.background ?? DEFAULT_FRAME_BACKGROUND}
            onChange={(color) => onBackground(color === DEFAULT_FRAME_BACKGROUND ? null : color)}
          />
        </Section>
      )}
      {frameActions}
    </div>
  )
}

/** Plain, Outline and Pill: the three looks a caption usually takes, each one patch of outline and background. */
const TEXT_STYLES = [
  { id: 'plain', label: 'editor.stylePlain', patch: { outline: null, background: null } },
  { id: 'outline', label: 'editor.styleOutline', patch: { outline: '#000000', background: null } },
  { id: 'pill', label: 'editor.stylePill', patch: { outline: null, background: '#000000' } },
] as const

const textStyleOf = (layer: TextLayer) => (layer.background ? 'pill' : layer.outline ? 'outline' : 'plain')

function StylePresets({ layer, onUpdate }: { layer: TextLayer; onUpdate: (patch: LayerPatch) => void }) {
  const { t } = useI18n()
  const current = textStyleOf(layer)
  return (
    <div role="radiogroup" aria-label={t('editor.style')} className="grid grid-cols-3 gap-2">
      {TEXT_STYLES.map((s) => (
        <button
          key={s.id}
          type="button"
          role="radio"
          aria-checked={current === s.id}
          aria-label={t(s.label)}
          title={t(s.label)}
          onClick={() => current !== s.id && onUpdate(s.patch)}
          className="flex h-14 items-center justify-center rounded-2xl bg-zinc-600 ring-offset-2 aria-checked:ring-2 aria-checked:ring-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <span
            className="px-2 text-2xl leading-tight font-extrabold"
            style={{
              fontFamily: `'${layer.font}', ui-sans-serif, system-ui`,
              color: layer.color,
              ...(s.id === 'outline' && { WebkitTextStroke: '0.14em #000000', paintOrder: 'stroke fill' }),
              ...(s.id === 'pill' && { background: '#000000', borderRadius: 999 }),
            }}
          >
            {'Aa'}
          </span>
        </button>
      ))}
    </div>
  )
}

function ArrangeSection({ slide, layer, onUpdate, onOrder, onRepeatLayer, onLive }: Pick<PanelProps, 'slide' | 'onUpdate' | 'onOrder' | 'onRepeatLayer' | 'onLive'> & { layer: Layer }) {
  const { t } = useI18n()
  const at = slide.layers.indexOf(layer)
  return (
    <Section title={t('editor.arrange')}>
      <CommitRange
        label={t('editor.opacity')}
        min={0.1}
        max={1}
        step={0.05}
        value={layer.opacity}
        onCommit={(opacity) => onUpdate(layer, { opacity })}
        onMove={(opacity) => onLive?.(layer, opacity === null ? null : { opacity })}
      />
      <div className="flex gap-2">
        <button type="button" onClick={() => onOrder(layer, at - 1)} disabled={at === 0} className={`flex-1 ${buttonClass('secondary', 'sm')}`} title="⌘[">
          {t('editor.sendBack')}
        </button>
        <button type="button" onClick={() => onOrder(layer, at + 1)} disabled={at === slide.layers.length - 1} className={`flex-1 ${buttonClass('secondary', 'sm')}`} title="⌘]">
          {t('editor.bringForward')}
        </button>
      </div>
      {onRepeatLayer && (
        <button type="button" onClick={() => onRepeatLayer(layer)} className={`w-full ${buttonClass('secondary', 'sm')}`}>
          {t('editor.addToAll')}
        </button>
      )}
    </Section>
  )
}

const MENU_ITEM = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-1.5 text-start hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500'

function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0 fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
      {children}
    </svg>
  )
}

/** Replace: swaps what the photo shows, from the video, from Uploads, or from a new upload, and keeps its box. */
function ReplaceMenu({ actions }: { actions: ReplaceActions }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const { fromVideo } = actions
  const file = useRef<HTMLInputElement>(null)
  const run = (action: () => void) => {
    setOpen(false)
    action()
  }
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
      }}
    >
      <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)} className={buttonClass('secondary', 'sm')}>
        {t('editor.replace')}
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) actions.uploadNew(picked)
        }}
      />
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label={t('editor.replacePhoto')} className={`absolute top-full end-0 z-40 mt-2 w-64 p-2 ${CARD}`}>
            {fromVideo && (
              <button type="button" role="menuitem" autoFocus onClick={() => run(fromVideo)} className={MENU_ITEM}>
                <MenuIcon>
                  <rect x="3" y="6" width="13" height="12" rx="3" />
                  <path d="m16 10 5-3v10l-5-3" />
                </MenuIcon>
                <span>
                  <span className="block text-sm font-semibold">{t('editor.fromVideo')}</span>
                  <span className="block text-xs text-zinc-600">{t('editor.fromVideoHint')}</span>
                </span>
              </button>
            )}
            <button type="button" role="menuitem" autoFocus={!fromVideo} onClick={() => run(actions.fromUploads)} className={MENU_ITEM}>
              <MenuIcon>
                <rect x="4" y="4" width="7" height="7" rx="2" />
                <rect x="13" y="4" width="7" height="7" rx="2" />
                <rect x="4" y="13" width="7" height="7" rx="2" />
                <rect x="13" y="13" width="7" height="7" rx="2" />
              </MenuIcon>
              <span>
                <span className="block text-sm font-semibold">{t('editor.fromUploads')}</span>
                <span className="block text-xs text-zinc-600">{t('editor.fromUploadsHint')}</span>
              </span>
            </button>
            <button type="button" role="menuitem" onClick={() => run(() => file.current?.click())} className={MENU_ITEM}>
              <MenuIcon>
                <path d="M12 15V4m0 0L8 8m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
              </MenuIcon>
              <span>
                <span className="block text-sm font-semibold">{t('editor.uploadNew')}</span>
                <span className="block text-xs text-zinc-600">{t('editor.uploadNewHint')}</span>
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** Where a photo layer's picture came from, Replace, Remove captions for a photo from the video, and its zoom. */
function PhotoSection({
  layer,
  previewMs,
  replace,
  tools,
  onCrop,
  onUpdate,
  onLive,
}: {
  layer: PhotoLayer
  previewMs: number | null
  replace?: ReplaceActions
  tools?: ReactNode
  onCrop?: () => void
  onUpdate: (patch: LayerPatch) => void
  onLive: (patch: LayerPatch | null) => void
}) {
  const { t } = useI18n()
  const { conversionId } = useSource()
  const photos = use(Photos)
  const from = photoSource(layer, photos)
  const moment = momentOf(layer, photos)
  const source = from ?? t('editor.yourPhoto')
  const moved = moment !== null && previewMs !== null && previewMs !== moment
  return (
    <Section title={t('editor.layerPhoto')}>
      <div className="flex items-center gap-3">
        <img src={photoUrl(conversionId, layer.photoId)} alt="" className="size-14 shrink-0 rounded-xl bg-zinc-100 object-cover" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{moment === null ? t('editor.fromUploads') : t('editor.fromVideo')}</p>
          <p className="truncate text-xs text-zinc-600">{moved ? t('editor.photoMoved', { from: source, time: String(duration(previewMs)) }) : source}</p>
        </div>
        {replace && <ReplaceMenu actions={replace} />}
      </div>
      {/* Before the zoom, so a phone's short sheet shows it without scrolling. */}
      {tools}
      {onCrop && (
        <button type="button" onClick={onCrop} className={`w-full ${buttonClass('secondary', 'sm')}`} title={t('editor.cropHint')}>
          {t('editor.crop')}
        </button>
      )}
      <CommitRange
        label={t('editor.zoom')}
        min={1}
        max={3}
        step={0.05}
        value={layer.crop.zoom}
        onCommit={(zoom) => onUpdate({ crop: { ...layer.crop, zoom } })}
        onMove={(zoom) => onLive(zoom === null ? null : { crop: { ...layer.crop, zoom } })}
      />
      <CommitRange
        label={t('editor.corners')}
        min={0}
        max={0.5}
        step={0.01}
        value={layer.cornerRadius ?? 0}
        onCommit={(cornerRadius) => onUpdate({ cornerRadius })}
        onMove={(cornerRadius) => onLive(cornerRadius === null ? null : { cornerRadius })}
      />
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-label={t('editor.flipXLabel')}
          aria-pressed={Boolean(layer.flipX)}
          onClick={() => onUpdate(flipPatch(layer, 'x'))}
          className={FLIP}
        >
          {t('editor.flipX')}
        </button>
        <button
          type="button"
          aria-label={t('editor.flipYLabel')}
          aria-pressed={Boolean(layer.flipY)}
          onClick={() => onUpdate(flipPatch(layer, 'y'))}
          className={FLIP}
        >
          {t('editor.flipY')}
        </button>
      </div>
    </Section>
  )
}

const FLIP = `${buttonClass('secondary', 'sm')} aria-pressed:bg-brand-50 aria-pressed:text-brand-700 aria-pressed:hover:bg-brand-100`

function PhotoAdjustSection({ layer, onUpdate, onLive }: { layer: PhotoLayer; onUpdate: (patch: LayerPatch) => void; onLive: (patch: LayerPatch | null) => void }) {
  const { t } = useI18n()
  const adjusted = Boolean(layer.brightness || layer.contrast || layer.saturation)
  return (
    <Section title={t('editor.adjust')}>
      <CommitRange
        label={t('editor.brightness')}
        min={-1}
        max={1}
        step={0.05}
        value={layer.brightness ?? 0}
        onCommit={(brightness) => onUpdate({ brightness })}
        onMove={(brightness) => onLive(brightness === null ? null : { brightness })}
      />
      <CommitRange
        label={t('editor.contrast')}
        min={-1}
        max={1}
        step={0.05}
        value={layer.contrast ?? 0}
        onCommit={(contrast) => onUpdate({ contrast })}
        onMove={(contrast) => onLive(contrast === null ? null : { contrast })}
      />
      <CommitRange
        label={t('editor.saturation')}
        min={-1}
        max={1}
        step={0.05}
        value={layer.saturation ?? 0}
        onCommit={(saturation) => onUpdate({ saturation })}
        onMove={(saturation) => onLive(saturation === null ? null : { saturation })}
      />
      {adjusted && (
        <button type="button" onClick={() => onUpdate({ brightness: 0, contrast: 0, saturation: 0 })} className={`w-full ${buttonClass('secondary', 'sm')}`}>
          {t('editor.reset')}
        </button>
      )}
    </Section>
  )
}

function ShapeSection({ layer, onUpdate, onLive }: { layer: ShapeLayer; onUpdate: (patch: LayerPatch) => void; onLive: (patch: LayerPatch | null) => void }) {
  const { t } = useI18n()
  const style = resolvedShapeStyle(layer)
  const line = isLineShape(layer.shape)
  const maxRadiusPx = Math.max(0, Math.round((Math.min(layer.w, layer.h) / 2) * DESIGN_WIDTH))
  return (
    <Section title={line ? layerRowLabel(t, layer) : t('editor.style')}>
      {line ? (
        <Swatches key={`${layer.id}-stroke`} label={t('editor.color')} value={style.stroke} onChange={(stroke) => stroke && onUpdate({ stroke })} />
      ) : (
        <>
          <Swatches
            key={`${layer.id}-fill`}
            label={t('editor.fill')}
            value={style.fill}
            allowNone
            onChange={(fill) =>
              onUpdate(fill ? { fill } : style.stroke ? { fill: null } : { fill: null, stroke: style.fill ?? '#548cff', strokeWidth: style.strokeWidth || DEFAULT_STROKE_WIDTH })
            }
          />
          <Swatches
            key={`${layer.id}-stroke`}
            label={t('editor.border')}
            value={style.stroke}
            allowNone
            onChange={(stroke) =>
              onUpdate(
                stroke
                  ? { stroke, ...(style.strokeWidth === 0 && { strokeWidth: DEFAULT_STROKE_WIDTH }) }
                  : style.fill
                    ? { stroke: null }
                    : { stroke: null, fill: style.stroke ?? '#548cff' },
              )
            }
          />
        </>
      )}
      {style.stroke && (
        <CommitRange
          key={`${layer.id}-sw`}
          label={t('editor.thickness')}
          min={2}
          max={36}
          step={1}
          value={Math.max(2, Math.round(style.strokeWidth * DESIGN_WIDTH))}
          onCommit={(px) => onUpdate({ strokeWidth: round(px / DESIGN_WIDTH) })}
          onMove={(px) => onLive(px === null ? null : { strokeWidth: round(px / DESIGN_WIDTH) })}
        />
      )}
      {layer.shape === 'rect' && (
        <CommitRange
          key={`${layer.id}-radius`}
          label={t('editor.corners')}
          min={0}
          max={maxRadiusPx}
          step={1}
          value={Math.min(maxRadiusPx, Math.round(style.radius * DESIGN_WIDTH))}
          onCommit={(px) => onUpdate({ radius: round(px / DESIGN_WIDTH) })}
          onMove={(px) => onLive(px === null ? null : { radius: round(px / DESIGN_WIDTH) })}
        />
      )}
    </Section>
  )
}

// The names extractHtmlColors gives a color, sometimes numbered: "Fill 2".
const COLOR_ROLE: Record<string, PlainKey> = {
  Text: 'editor.roleText',
  Background: 'editor.roleBackground',
  Border: 'editor.roleBorder',
  Fill: 'editor.roleFill',
  Stroke: 'editor.roleStroke',
  Gradient: 'editor.roleGradient',
  Color: 'editor.roleColor',
}

function colorName(t: I18n['t'], label: string) {
  const [role, number] = label.split(' ')
  return number ? `${t(COLOR_ROLE[role])} ${number}` : t(COLOR_ROLE[role])
}

/** Words and solid colors of an html layer, edited in place (src/lib/html-layer.ts) so typing never becomes markup. */
function HtmlSection({
  layer,
  editing,
  onStopEditing,
  onUpdate,
}: {
  layer: HtmlLayer
  editing?: boolean
  onStopEditing?: () => void
  onUpdate: (patch: LayerPatch) => void
}) {
  const { t } = useI18n()
  const slots = extractHtmlTextSlots(layer.html)
  const colors = extractHtmlColors(layer.html)
  const firstField = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!editing || slots.length === 0) return
    const el = firstField.current
    if (!el) return
    el.focus()
    el.select()
  }, [editing, layer.id, slots.length])

  if (slots.length === 0 && colors.length === 0) return null

  return (
    <>
      {slots.length > 0 && (
        <Section title={t('editor.layerText')}>
          {slots.map((slot, i) => {
            const label = slots.length === 1 ? t('editor.layerText') : t('editor.textNumbered', { number: i + 1 })
            const rows = slots.length === 1 ? 3 : slot.text.includes('\n') || slot.text.length > 40 ? 2 : 1
            return (
              <div key={`${layer.id}-text-${i}`}>
                {slots.length > 1 && <span className="mb-1 block text-xs font-medium text-zinc-600">{label}</span>}
                <DraftText
                  inputRef={i === 0 ? firstField : undefined}
                  label={label}
                  value={slot.text}
                  rows={rows}
                  onBlurDone={editing ? onStopEditing : undefined}
                  onCommit={(text) => {
                    const html = setHtmlTextSlot(layer.html, i, text)
                    if (html !== null && html !== layer.html) onUpdate({ html })
                  }}
                />
              </div>
            )
          })}
        </Section>
      )}
      {colors.length > 0 && (
        <Section title={t('editor.colors')}>
          {colors.map((c, i) => (
            <Swatches
              key={`${layer.id}-color-${i}-${c.hex}`}
              label={colorName(t, c.label)}
              value={c.hex}
              onChange={(next) => {
                if (!next) return
                const html = replaceHtmlColor(layer.html, c.hex, next)
                if (html !== null && html !== layer.html) onUpdate({ html })
              }}
            />
          ))}
        </Section>
      )}
    </>
  )
}

function LayerPanel({ slide, layer, editing, onStopEditing, onUpdate, onOrder, onRemoveLayer, onDuplicateLayer, onRepeatLayer, previewMs = null, replace, photoTools, onCrop, onLive }: PanelProps & { layer: Layer }) {
  const { t } = useI18n()
  const { fonts: brandFonts } = use(BrandKitContext)
  const update = (patch: LayerPatch) => onUpdate(layer, patch)
  return (
    <div>
      <PanelHeader of={layer} title={layer.type === 'text' ? t('editor.layerText') : layer.type === 'photo' ? t('editor.layerPhoto') : layerRowLabel(t, layer)}>
        <IconButton label={t('editor.duplicate')} title={t('editor.duplicateHint')} onClick={() => onDuplicateLayer(layer)}>
          {DuplicateIcon}
        </IconButton>
        <IconButton label={t('common.delete')} onClick={() => onRemoveLayer(layer)} danger>
          {TrashIcon}
        </IconButton>
      </PanelHeader>
      {layer.type === 'text' && (
        <>
          <Section title={t('editor.layerText')}>
            <DraftText key={layer.id} label={t('editor.layerText')} value={layer.text} onCommit={(text) => update({ text })} />
            <StylePresets layer={layer} onUpdate={update} />
            <Picker label={t('editor.font')} value={layer.font} options={fontOptions(t, brandFonts)} onChange={(font) => update({ font: font as TextLayer['font'] })} />
            <Segmented label={t('editor.weight')} value={String(layer.weight)} options={[['400', t('editor.weightRegular')], ['700', t('editor.weightBold')], ['800', t('editor.weightHeavy')]]} onChange={(v) => update({ weight: Number(v) as TextLayer['weight'] })} />
            <div className="flex items-end gap-3">
              <SizeField key={`${layer.id}-size`} layer={layer} onUpdate={update} />
              <div className="min-w-0 flex-1">
                <Segmented label={t('editor.align')} value={layer.align} options={[['left', t('editor.left')], ['center', t('editor.center')], ['right', t('editor.right')]]} onChange={(v) => update({ align: v as TextLayer['align'] })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <CommitRange
                key={`${layer.id}-lh`}
                label={t('editor.lineHeight')}
                min={0.7}
                max={2.5}
                step={0.05}
                value={layer.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT}
                format={(v) => v.toFixed(2)}
                onCommit={(lineHeight) => update({ lineHeight })}
                onMove={(lineHeight) => onLive?.(layer, lineHeight === null ? null : { lineHeight })}
              />
              <CommitRange
                key={`${layer.id}-ls`}
                label={t('editor.spacing')}
                min={-0.05}
                max={0.3}
                step={0.01}
                value={layer.letterSpacing ?? DEFAULT_TEXT_LETTER_SPACING}
                format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}em`}
                onCommit={(letterSpacing) => update({ letterSpacing })}
                onMove={(letterSpacing) => onLive?.(layer, letterSpacing === null ? null : { letterSpacing })}
              />
            </div>
          </Section>
          <Section title={t('editor.color')}>
            <Swatches key={`${layer.id}-color`} label={t('editor.textColor')} value={layer.color} onChange={(color) => color && update({ color })} />
            <Swatches key={`${layer.id}-outline`} label={t('editor.outline')} value={layer.outline} onChange={(outline) => update({ outline })} allowNone />
            <Swatches key={`${layer.id}-pill`} label={t('editor.pillBehind')} value={layer.background} onChange={(background) => update({ background })} allowNone />
          </Section>
        </>
      )}
      {layer.type === 'photo' && (
        <>
          <PhotoSection layer={layer} previewMs={previewMs} replace={replace} tools={photoTools} onCrop={onCrop} onUpdate={update} onLive={(patch) => onLive?.(layer, patch)} />
          <PhotoAdjustSection layer={layer} onUpdate={update} onLive={(patch) => onLive?.(layer, patch)} />
        </>
      )}
      {layer.type === 'shape' && (
        <ShapeSection layer={layer} onUpdate={update} onLive={(patch) => onLive?.(layer, patch)} />
      )}
      {layer.type === 'html' && (
        <HtmlSection layer={layer} editing={editing} onStopEditing={onStopEditing} onUpdate={update} />
      )}
      <ArrangeSection slide={slide} layer={layer} onUpdate={onUpdate} onOrder={onOrder} onRepeatLayer={onRepeatLayer} onLive={onLive} />
    </div>
  )
}
