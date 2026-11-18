// The Script view and the keyboard shortcut sheet (docs/design/carousel-editor.md, "Script view" and "Keyboard shortcuts").
import { duration } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { ASPECT_RATIO, type Aspect, type CarouselDoc, type Slide } from '#/lib/carousel-doc'
import { DraftText } from './inspector'
import { segmentAt, useSize, useSource } from './shared'

function SlideThumb({ slide, aspect }: { slide: Slide; aspect: Aspect }) {
  const { conversionId } = useSource()
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div ref={ref} className="overflow-hidden rounded-2xl" style={{ aspectRatio: ASPECT_RATIO[aspect] }}>
      {width > 0 && <CarouselSlide slide={slide} aspect={aspect} width={width} photoUrl={photoUrl(conversionId, slide.photo.photoId)} />}
    </div>
  )
}

/** Every slide's words in one list. Each field writes its own text layer, so the slides stay the one source of truth. */
export function ScriptView({ doc, onSelect, onText }: { doc: CarouselDoc; onSelect: (id: string) => void; onText: (slideId: string, layerId: string, text: string) => void }) {
  const { transcript } = useSource()
  return (
    <div className="w-full max-w-2xl">
      <h2 className="font-semibold">Script</h2>
      <p className="mt-0.5 text-sm text-zinc-600">Every slide's words in one place. Edits land on the slides.</p>
      <ol aria-label="Script" className="mt-4 space-y-3">
        {doc.slides.map((s, i) => (
          <li key={s.id} className={`flex gap-4 p-3 ${CARD}`}>
            <button type="button" onClick={() => onSelect(s.id)} aria-label={`Open slide ${i + 1}`} className="w-20 shrink-0">
              <SlideThumb slide={s} aspect={doc.aspect} />
            </button>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs text-zinc-500">
                {s.photo.timeMs !== null && <span className="font-semibold text-brand-700 tabular-nums">{duration(s.photo.timeMs)} · </span>}“{segmentAt(transcript, s.photo.timeMs).text}”
              </p>
              {s.layers.map((l) => (l.type === 'text' ? <DraftText key={l.id} label={`Slide ${i + 1} text`} value={l.text} rows={1} onCommit={(text) => onText(s.id, l.id, text)} /> : null))}
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['T', 'Add text'],
    ['Enter / double-click', 'Edit the selected text'],
    ['Arrows (Shift for more)', 'Nudge the selected layer'],
    ['⌘D', 'Duplicate the layer, or the slide when nothing is selected'],
    ['⌘] / ⌘[', 'Bring forward / send back'],
    ['Delete', 'Remove the selected layer'],
    ['⌘Z / ⇧⌘Z', 'Undo / redo'],
    ['Page Up / Page Down', 'Previous / next slide'],
    ['⌥← / ⌥→', 'Move the slide left or right'],
    ['Scroll, or drag the background', 'Pan the canvas'],
    ['⌘ + scroll, or pinch', 'Zoom the canvas'],
    ['← / → on the frame handle', 'Preview one second earlier or later (Shift: 0.1 s)'],
    ['Esc', 'Deselect, leave crop mode, drop a preview, close a sheet'],
  ]
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-zinc-900/30 p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="keys-heading" className={`w-full max-w-md p-6 ${CARD}`}>
        <h2 id="keys-heading" className="font-semibold">
          Keyboard shortcuts
        </h2>
        <dl className="mt-4 space-y-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="font-medium text-zinc-900">{k}</dt>
              <dd className="text-right text-zinc-600">{v}</dd>
            </div>
          ))}
        </dl>
        <button type="button" onClick={onClose} autoFocus className={`mt-5 w-full ${buttonClass('secondary')}`}>
          Got it
        </button>
      </div>
    </div>
  )
}
