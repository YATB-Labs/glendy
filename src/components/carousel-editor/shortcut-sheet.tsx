// The keyboard shortcut sheet (docs/design/carousel-editor.md, "Keyboard shortcuts").
import { CARD, buttonClass } from '#/components/ui'

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['T', 'Add text'],
    ['Enter / double-click', 'Edit the selected text, or crop the selected photo'],
    ['Arrows (Shift for more)', 'Nudge the selected layer'],
    ['⌘C / ⌘X / ⌘V', 'Copy, cut, or paste the selected layer'],
    ['⌘D', 'Duplicate the layer, or the slide when nothing is selected'],
    ['⌘] / ⌘[', 'Bring forward / send back'],
    ['Delete', 'Remove the selected layer'],
    ['⇧ + click / drag', 'Select several layers'],
    ['⌘Z / ⇧⌘Z', 'Undo / redo'],
    ['Page Up / Page Down', 'Previous / next slide'],
    ['⌥← / ⌥→', 'Move the slide left or right'],
    ['Scroll, or drag the background', 'Pan the canvas'],
    ['⌘ + scroll, or pinch', 'Zoom the canvas'],
    ['← / → on the frame handle', 'Preview one second earlier or later (Shift: 0.1 s)'],
    ['Esc', 'Leave crop mode or the text being typed, deselect, drop a preview, close a sheet'],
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
