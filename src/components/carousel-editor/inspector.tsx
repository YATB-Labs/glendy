// The properties panel (docs/design/carousel-editor.md, "Layout", "The layer panel", "The slide panel: Remove captions"):
// the slide's panel, with everything for the slide and its photo, or a layer's, in sections under a header. The layer
// stack sits above it. Every control keeps its value local while it moves and sends one op when it settles.
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { duration } from "#/components/carousel";
import { photoUrl } from "#/components/carousel-slide";
import { CARD, INPUT, TEXTAREA, buttonClass } from "#/components/ui";
import {
  MAX_TEXT,
  round,
  type Crop,
  type Layer,
  type LayerPatch,
  type PhotoLayer,
  type Slide,
  type TextLayer,
} from "#/lib/carousel-doc";
import { LayerIcon } from "./layer-stack";
import { PhotoNames, layerRowLabel, photoSource, useSource } from "./shared";

// Layer colors are the creator's content, not UI styling, so they are values in the document.
const SWATCHES = [
  "#ffffff",
  "#000000",
  "#548cff",
  "#facc15",
  "#f472b6",
  "#22c55e",
];
const HEX = /^#[0-9a-f]{6}$/;

/**
 * A text field that sends its words once typing settles: on blur, or after 1 second idle. It keeps what the creator is
 * typing while the document catches up, and takes the document's words whenever it isn't focused.
 */
export function DraftText({
  value,
  onCommit,
  label,
  rows = 3,
}: {
  value: string;
  onCommit: (text: string) => void;
  label: string;
  rows?: number;
}) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  const [focused, setFocused] = useState(false);
  if (!focused && value !== synced) {
    setSynced(value);
    setDraft(value);
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const commit = (text: string) => {
    clearTimeout(timer.current);
    if (text !== value) onCommit(text);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <textarea
      aria-label={label}
      value={draft}
      rows={rows}
      maxLength={MAX_TEXT}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const text = e.currentTarget.value;
        setDraft(text);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(text), 1000);
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      className={TEXTAREA}
    />
  );
}

/** A range input that moves freely and sends one value when the pointer or key lets go. */
/** A slider that saves on release. `onMove` gets each value while it moves, and null once it settles, for a live preview. */
function CommitRange({
  label,
  value,
  min,
  max,
  step,
  onCommit,
  onMove,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
  onMove?: (v: number | null) => void;
}) {
  const [moving, setMoving] = useState<number | null>(null);
  const settle = () => {
    if (moving !== null && moving !== value) onCommit(moving);
    if (moving !== null) onMove?.(null);
    setMoving(null);
  };
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={moving ?? value}
        onChange={(e) => {
          const next = Number(e.currentTarget.value);
          setMoving(next);
          onMove?.(next);
        }}
        onPointerUp={settle}
        onKeyUp={settle}
        onBlur={settle}
        className="h-11 w-full accent-brand-600 lg:h-6"
      />
    </label>
  );
}

/** The font size in px at 1080 wide, sent on blur or Enter. */
function SizeField({
  layer,
  onUpdate,
}: {
  layer: TextLayer;
  onUpdate: (patch: LayerPatch) => void;
}) {
  const px = Math.round(layer.size * 1080);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const next = Number(draft);
    if (draft !== null && next >= 8 && next <= 400 && next !== px)
      onUpdate({ size: round(next / 1080) });
    setDraft(null);
  };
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
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className={`${INPUT} max-w-28`}
      />
    </label>
  );
}

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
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
  );
}

function Swatches({
  label,
  value,
  onChange,
  allowNone,
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  allowNone?: boolean;
}) {
  const [hex, setHex] = useState<string | null>(null);
  const pick = (next: string | null) => next !== value && onChange(next);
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
          value={hex ?? value ?? ""}
          placeholder="#hex"
          onChange={(e) => setHex(e.currentTarget.value.trim().toLowerCase())}
          onBlur={() => {
            if (hex !== null && HEX.test(hex)) pick(hex);
            setHex(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className={`${INPUT} h-9 w-24 px-3 text-xs`}
        />
      </div>
    </div>
  );
}

type PanelProps = {
  slide: Slide;
  index: number;
  /** The slide's photo is in crop mode. */
  adjusting: boolean;
  /** The selected layer, or null for the slide's own panel. */
  layer: Layer | null;
  onUpdate: (layer: Layer, patch: LayerPatch) => void;
  onOrder: (layer: Layer, toIndex: number) => void;
  onRemoveLayer: (layer: Layer) => void;
  onDuplicateLayer: (layer: Layer) => void;
  onCrop: (crop: Crop) => void;
  onAdjust: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  canRemove: boolean;
  /** More cards for the slide's photo, such as Remove captions. */
  photoTools?: ReactNode;
  /** A moment previewed on the timeline for the selected photo layer, not saved yet. */
  previewMs?: number | null;
  /** Replace's three sources for the selected photo layer. */
  replace?: ReplaceActions;
  /** A layer change shown on the canvas while a slider moves, not saved yet; null when it settles. */
  onLive?: (layer: Layer, patch: LayerPatch | null) => void;
};

export type ReplaceActions = {
  fromVideo: () => void;
  fromUploads: () => void;
  uploadNew: (file: File) => void;
};

export function Properties(props: PanelProps) {
  return props.layer ? (
    <LayerPanel {...props} layer={props.layer} />
  ) : (
    <SlidePanel {...props} />
  );
}

const ICON =
  "size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]";

function IconButton({
  label,
  title,
  onClick,
  disabled,
  describedBy,
  danger,
  children,
}: {
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  describedBy?: string;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      aria-describedby={describedBy}
      onClick={onClick}
      disabled={disabled}
      className={`flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-brand-500 disabled:text-zinc-300 lg:size-8 ${danger ? "text-red-700 not-disabled:hover:bg-red-50" : "text-zinc-600 not-disabled:hover:bg-zinc-100"}`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className={ICON}>
        {children}
      </svg>
    </button>
  );
}

const DuplicateIcon = (
  <>
    <rect x="9" y="9" width="11" height="11" rx="3" />
    <path d="M5 15V7a3 3 0 0 1 3-3h8" />
  </>
);
const TrashIcon = (
  <>
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
    <path d="M9 7V4h6v3" />
  </>
);

function PanelHeader({
  of,
  title,
  children,
}: {
  of: Layer | "slide";
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 pb-1">
      <LayerIcon of={of} active />
      <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">
        {title}
      </h2>
      {children}
    </div>
  );
}

/** A native disclosure under a hairline: the controls for one part of the layer. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details
      open
      className="group border-b border-zinc-100 py-3 last:border-b-0"
    >
      <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
        {title}
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-4 -rotate-90 fill-none stroke-zinc-400 stroke-2 [stroke-linecap:round] [stroke-linejoin:round] group-open:rotate-0 motion-safe:transition-transform"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="mt-3 space-y-4">{children}</div>
    </details>
  );
}

function ZoomPhoto({
  crop,
  onCrop,
}: { crop: Crop } & Pick<PanelProps, "onCrop">) {
  return (
    <CommitRange
      label="Zoom photo"
      min={1}
      max={3}
      step={0.05}
      value={crop.zoom}
      onCommit={(zoom) => onCrop({ ...crop, zoom })}
    />
  );
}

function SlidePanel({
  slide,
  index,
  adjusting,
  onAdjust,
  onCrop,
  onDuplicate,
  onRemove,
  canRemove,
  photoTools,
}: PanelProps) {
  return (
    <div>
      <PanelHeader of="slide" title={`Slide ${index + 1}`}>
        <IconButton
          label="Duplicate slide"
          title="Duplicate slide ⌘D"
          onClick={onDuplicate}
        >
          {DuplicateIcon}
        </IconButton>
        {/* Undo brings a deleted slide back, so there is no confirm step. */}
        <IconButton
          label="Delete slide"
          onClick={onRemove}
          disabled={!canRemove}
          describedBy={canRemove ? undefined : "delete-slide-hint"}
          danger
        >
          {TrashIcon}
        </IconButton>
      </PanelHeader>
      {!canRemove && (
        <p id="delete-slide-hint" className="pb-1 text-xs text-zinc-500">
          A carousel needs at least one slide.
        </p>
      )}
      {slide.photo && (
        <Section title="Photo">
          <p className="text-sm text-zinc-600">
            {slide.photo.timeMs === null
              ? "Your own photo"
              : `From your video at ${duration(slide.photo.timeMs)}`}
          </p>
          <button
            type="button"
            aria-pressed={adjusting}
            onClick={onAdjust}
            className={`${buttonClass("secondary", "sm")} aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}
          >
            Adjust photo
          </button>
          {/* Before the zoom, so a phone's short sheet shows it without scrolling. */}
          {photoTools}
          <ZoomPhoto crop={slide.photo.crop} onCrop={onCrop} />
        </Section>
      )}
    </div>
  );
}

/** Plain, Outline and Pill: the three looks a caption usually takes, each one patch of outline and background. */
const TEXT_STYLES = [
  { id: "plain", label: "Plain", patch: { outline: null, background: null } },
  {
    id: "outline",
    label: "Outline",
    patch: { outline: "#000000", background: null },
  },
  {
    id: "pill",
    label: "Pill",
    patch: { outline: null, background: "#000000" },
  },
] as const;

const textStyleOf = (layer: TextLayer) =>
  layer.background ? "pill" : layer.outline ? "outline" : "plain";

function StylePresets({
  layer,
  onUpdate,
}: {
  layer: TextLayer;
  onUpdate: (patch: LayerPatch) => void;
}) {
  const current = textStyleOf(layer);
  return (
    <div
      role="radiogroup"
      aria-label="Style"
      className="grid grid-cols-3 gap-2"
    >
      {TEXT_STYLES.map((s) => (
        <button
          key={s.id}
          type="button"
          role="radio"
          aria-checked={current === s.id}
          aria-label={s.label}
          title={s.label}
          onClick={() => current !== s.id && onUpdate(s.patch)}
          className="flex h-14 items-center justify-center rounded-2xl bg-zinc-600 ring-offset-2 aria-checked:ring-2 aria-checked:ring-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500"
        >
          <span
            className="px-2 text-2xl leading-tight font-extrabold"
            style={{
              fontFamily: "'TikTok Sans', ui-sans-serif, system-ui",
              color: layer.color,
              ...(s.id === "outline" && {
                WebkitTextStroke: "0.14em #000000",
                paintOrder: "stroke fill",
              }),
              ...(s.id === "pill" && {
                background: "#000000",
                borderRadius: 999,
              }),
            }}
          >
            Aa
          </span>
        </button>
      ))}
    </div>
  );
}

function ArrangeSection({
  slide,
  layer,
  onUpdate,
  onOrder,
  onLive,
}: Pick<PanelProps, "slide" | "onUpdate" | "onOrder" | "onLive"> & {
  layer: Layer;
}) {
  const at = slide.layers.indexOf(layer);
  return (
    <Section title="Arrange">
      <CommitRange
        label="Opacity"
        min={0.1}
        max={1}
        step={0.05}
        value={layer.opacity}
        onCommit={(opacity) => onUpdate(layer, { opacity })}
        onMove={(opacity) =>
          onLive?.(layer, opacity === null ? null : { opacity })
        }
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onOrder(layer, at - 1)}
          disabled={at === 0}
          className={`flex-1 ${buttonClass("secondary", "sm")}`}
          title="⌘["
        >
          Back
        </button>
        <button
          type="button"
          onClick={() => onOrder(layer, at + 1)}
          disabled={at === slide.layers.length - 1}
          className={`flex-1 ${buttonClass("secondary", "sm")}`}
          title="⌘]"
        >
          Forward
        </button>
      </div>
    </Section>
  );
}

const MENU_ITEM =
  "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-1.5 text-left hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500";

function MenuIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-5 shrink-0 fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
    >
      {children}
    </svg>
  );
}

/** Replace: swaps what the photo shows, from the video, from Uploads, or from a new upload, and keeps its box. */
function ReplaceMenu({ actions }: { actions: ReplaceActions }) {
  const [open, setOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const run = (action: () => void) => {
    setOpen(false);
    action();
  };
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className={buttonClass("secondary", "sm")}
      >
        Replace
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (picked) actions.uploadNew(picked);
        }}
      />
      {open && (
        <>
          <div
            aria-hidden
            className="fixed inset-0 z-30"
            onClick={() => setOpen(false)}
          />
          <div
            role="menu"
            aria-label="Replace photo"
            className={`absolute top-full right-0 z-40 mt-2 w-64 p-2 ${CARD}`}
          >
            <button
              type="button"
              role="menuitem"
              autoFocus
              onClick={() => run(actions.fromVideo)}
              className={MENU_ITEM}
            >
              <MenuIcon>
                <rect x="3" y="6" width="13" height="12" rx="3" />
                <path d="m16 10 5-3v10l-5-3" />
              </MenuIcon>
              <span>
                <span className="block text-sm font-semibold">
                  From the video
                </span>
                <span className="block text-xs text-zinc-600">
                  Opens the frame timeline
                </span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => run(actions.fromUploads)}
              className={MENU_ITEM}
            >
              <MenuIcon>
                <rect x="4" y="4" width="7" height="7" rx="2" />
                <rect x="13" y="4" width="7" height="7" rx="2" />
                <rect x="4" y="13" width="7" height="7" rx="2" />
                <rect x="13" y="13" width="7" height="7" rx="2" />
              </MenuIcon>
              <span>
                <span className="block text-sm font-semibold">
                  From your uploads
                </span>
                <span className="block text-xs text-zinc-600">
                  Opens the Uploads tab
                </span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => run(() => file.current?.click())}
              className={MENU_ITEM}
            >
              <MenuIcon>
                <path d="M12 15V4m0 0L8 8m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
              </MenuIcon>
              <span>
                <span className="block text-sm font-semibold">Upload new</span>
                <span className="block text-xs text-zinc-600">
                  From your computer
                </span>
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Where a photo layer's picture came from, Replace, and its zoom. */
function PhotoSection({
  layer,
  previewMs,
  replace,
  onUpdate,
  onLive,
}: {
  layer: PhotoLayer;
  previewMs: number | null;
  replace?: ReplaceActions;
  onUpdate: (patch: LayerPatch) => void;
  onLive: (patch: LayerPatch | null) => void;
}) {
  const { conversionId } = useSource();
  const names = use(PhotoNames);
  const from = photoSource(layer, names);
  const moved =
    layer.timeMs !== null && previewMs !== null && previewMs !== layer.timeMs
      ? ` · moved to ${duration(previewMs)}, not saved yet`
      : "";
  return (
    <Section title="Photo">
      <div className="flex items-center gap-3">
        <img
          src={photoUrl(conversionId, layer.photoId)}
          alt=""
          className="size-14 shrink-0 rounded-xl bg-zinc-100 object-cover"
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            {layer.timeMs === null ? "From your uploads" : "From the video"}
          </p>
          <p className="truncate text-xs text-zinc-600">{`${from ?? "Your photo"}${moved}`}</p>
        </div>
        {replace && <ReplaceMenu actions={replace} />}
      </div>
      <CommitRange
        label="Zoom"
        min={1}
        max={3}
        step={0.05}
        value={layer.crop.zoom}
        onCommit={(zoom) => onUpdate({ crop: { ...layer.crop, zoom } })}
        onMove={(zoom) =>
          onLive(zoom === null ? null : { crop: { ...layer.crop, zoom } })
        }
      />
    </Section>
  );
}

function LayerPanel({
  slide,
  layer,
  onUpdate,
  onOrder,
  onRemoveLayer,
  onDuplicateLayer,
  previewMs = null,
  replace,
  onLive,
}: PanelProps & { layer: Layer }) {
  const update = (patch: LayerPatch) => onUpdate(layer, patch);
  return (
    <div>
      <PanelHeader
        of={layer}
        title={
          layer.type === "text"
            ? "Text"
            : layer.type === "photo"
              ? "Photo"
              : layerRowLabel(layer)
        }
      >
        <IconButton
          label="Duplicate"
          title="Duplicate ⌘D"
          onClick={() => onDuplicateLayer(layer)}
        >
          {DuplicateIcon}
        </IconButton>
        <IconButton label="Delete" onClick={() => onRemoveLayer(layer)} danger>
          {TrashIcon}
        </IconButton>
      </PanelHeader>
      {layer.type === "text" && (
        <>
          <Section title="Text">
            <DraftText
              key={layer.id}
              label="Text"
              value={layer.text}
              onCommit={(text) => update({ text })}
            />
            <StylePresets layer={layer} onUpdate={update} />
            <Segmented
              label="Weight"
              value={String(layer.weight)}
              options={[
                ["400", "Regular"],
                ["700", "Bold"],
                ["800", "Heavy"],
              ]}
              onChange={(v) =>
                update({ weight: Number(v) as TextLayer["weight"] })
              }
            />
            <div className="flex items-end gap-3">
              <SizeField
                key={`${layer.id}-size`}
                layer={layer}
                onUpdate={update}
              />
              <div className="min-w-0 flex-1">
                <Segmented
                  label="Align"
                  value={layer.align}
                  options={[
                    ["left", "Left"],
                    ["center", "Center"],
                    ["right", "Right"],
                  ]}
                  onChange={(v) => update({ align: v as TextLayer["align"] })}
                />
              </div>
            </div>
          </Section>
          <Section title="Color">
            <Swatches
              key={`${layer.id}-color`}
              label="Text color"
              value={layer.color}
              onChange={(color) => color && update({ color })}
            />
            <Swatches
              key={`${layer.id}-outline`}
              label="Outline"
              value={layer.outline}
              onChange={(outline) => update({ outline })}
              allowNone
            />
            <Swatches
              key={`${layer.id}-pill`}
              label="Pill behind text"
              value={layer.background}
              onChange={(background) => update({ background })}
              allowNone
            />
          </Section>
        </>
      )}
      {layer.type === "photo" && (
        <PhotoSection
          layer={layer}
          previewMs={previewMs}
          replace={replace}
          onUpdate={update}
          onLive={(patch) => onLive?.(layer, patch)}
        />
      )}
      {layer.type === "shape" && (
        <Section title="Fill">
          <Swatches
            key={`${layer.id}-fill`}
            label="Fill"
            value={layer.fill}
            onChange={(fill) => fill && update({ fill })}
          />
        </Section>
      )}
      <ArrangeSection
        slide={slide}
        layer={layer}
        onUpdate={onUpdate}
        onOrder={onOrder}
        onLive={onLive}
      />
    </div>
  );
}
