// The keyboard shortcut sheet (docs/design/carousel-editor.md, "Keyboard shortcuts").
import { CARD, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const rows: [string, string][] = [
    ['T', t('editor.keyAddText')],
    ['C', t('editor.keyCommentsDoes')],
    [t('editor.keyEnter'), t('editor.keyEnterDoes')],
    [t('editor.keyArrows'), t('editor.keyArrowsDoes')],
    ['⌘C / ⌘X / ⌘V', t('editor.keyClipboardDoes')],
    ['⌘D', t('editor.keyDuplicateDoes')],
    ['⌘] / ⌘[', t('editor.keyOrderDoes')],
    [t('editor.keyDelete'), t('editor.keyDeleteDoes')],
    [t('editor.keyMulti'), t('editor.keyMultiDoes')],
    ['⌘Z / ⇧⌘Z', t('editor.keyUndoDoes')],
    [t('editor.keyPages'), t('editor.keyPagesDoes')],
    ['⌥← / ⌥→', t('editor.keyMoveDoes')],
    [t('editor.keyPan'), t('editor.keyPanDoes')],
    [t('editor.keyZoom'), t('editor.keyZoomDoes')],
    [t('editor.keyHandle'), t('editor.keyHandleDoes')],
    ['Esc', t('editor.keyEscDoes')],
  ]
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-zinc-900/30 p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="keys-heading" className={`w-full max-w-md p-6 ${CARD}`}>
        <h2 id="keys-heading" className="font-semibold">
          {t('editor.keysTitle')}
        </h2>
        <dl className="mt-4 space-y-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt dir="auto" className="font-medium text-zinc-900">{k}</dt>
              <dd className="text-end text-zinc-600">{v}</dd>
            </div>
          ))}
        </dl>
        <button type="button" onClick={onClose} autoFocus className={`mt-5 w-full ${buttonClass('secondary')}`}>
          {t('editor.keysGotIt')}
        </button>
      </div>
    </div>
  )
}
