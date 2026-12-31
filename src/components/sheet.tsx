// Modals: a sheet on the right on desktop and a dialog in the middle, both from the bottom on phones. Escape or a
// click outside closes them and calls onClose.
import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'

/**
 * Handlers for a modal `<dialog>` that close it on a click outside, on its backdrop. The press has to start outside
 * too, so dragging a text selection out of the dialog doesn't close it. The dialog needs `p-0` and content that fills
 * it, so that only the backdrop targets the dialog itself.
 */
export function useBackdropClose() {
  const pressedOutside = useRef(false)
  return {
    onPointerDown: (e: PointerEvent<HTMLDialogElement>) => {
      pressedOutside.current = e.target === e.currentTarget
    },
    onClick: (e: MouseEvent<HTMLDialogElement>) => {
      if (pressedOutside.current && e.target === e.currentTarget) e.currentTarget.close()
    },
  }
}

/** `wide` gives the desktop panel room for a page of detail; on phones it is the same bottom sheet. */
export function Sheet({ open, onClose, labelledBy, wide = false, children }: { open: boolean; onClose: () => void; labelledBy: string; wide?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropClose = useBackdropClose()

  useEffect(() => {
    const d = dialog.current
    if (open && !d?.open) d?.showModal()
    if (!open && d?.open) d.close()
  }, [open])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={labelledBy}
      onClose={onClose}
      {...backdropClose}
      className={`fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl bg-white p-0 shadow-xl outline-none backdrop:bg-zinc-900/35 sm:inset-y-2 sm:end-2 sm:start-auto sm:h-[calc(100dvh-1rem)] sm:max-h-none ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'} sm:rounded-3xl motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out max-sm:motion-safe:starting:open:translate-y-full sm:motion-safe:starting:open:translate-x-full sm:rtl:motion-safe:starting:open:-translate-x-full`}
    >
      {open && (
        // The scroll container takes focus when the dialog opens; it isn't a focus stop, so no ring.
        <div className="flex h-full max-h-[92dvh] flex-col overflow-y-auto outline-none sm:max-h-none">
          <div aria-hidden className="mx-auto mt-2 h-1.5 w-10 flex-none rounded-full bg-zinc-200 sm:hidden" />
          {children}
        </div>
      )}
    </dialog>
  )
}

/**
 * A modal dialog: a centered card on desktop, a bottom sheet on phones. The owner mounts it to open it. Its ×, Escape
 * or a click outside closes it and calls onClose, so the owner unmounts it. `bare` leaves out the padding and the ×.
 * `wide` has room for two columns.
 */
export function Dialog({ labelledBy, onClose, bare = false, wide = false, children }: { labelledBy: string; onClose: () => void; bare?: boolean; wide?: boolean; children: ReactNode }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropClose = useBackdropClose()
  useEffect(() => dialog.current?.showModal(), [])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={labelledBy}
      onClose={onClose}
      {...backdropClose}
      className={`m-auto w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-3xl bg-white p-0 shadow-xl outline-none backdrop:bg-zinc-900/35 max-sm:mb-0 max-sm:max-w-none max-sm:rounded-b-none`}
    >
      {bare ? (
        children
      ) : (
        <div className="relative p-6 sm:p-8">
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => dialog.current?.close()}
            className="absolute top-3 end-3 size-11 cursor-pointer rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:top-5 sm:end-5 sm:size-9"
          >
            ×
          </button>
          {children}
        </div>
      )}
    </dialog>
  )
}

/** The sheet's title row with its close button. */
export function SheetHeader({ id, eyebrow, title, onClose }: { id: string; eyebrow?: ReactNode; title: string; onClose: () => void }) {
  const { t } = useI18n()
  return (
    <div className="flex items-start justify-between gap-3 px-6 pt-4 sm:pt-6">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-medium text-zinc-500">{eyebrow}</p>}
        <h2 id={id} className="truncate text-lg font-semibold">
          {title}
        </h2>
      </div>
      <button type="button" aria-label={t('common.close')} onClick={onClose} className="size-11 flex-none cursor-pointer rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:size-9">
        ×
      </button>
    </div>
  )
}
