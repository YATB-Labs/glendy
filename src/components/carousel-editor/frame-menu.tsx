// A frame's menu, from a right-click on the board or the ⋯ in its panel (docs/design/carousel-editor.md, "Canvas interactions").
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CARD } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { isRtl } from '#/lib/direction'
import { DuplicateIcon, TrashIcon } from './inspector'

/** The frame, and where in the window its menu opens. */
export type FrameMenuAt = { id: string; x: number; y: number }

export const FRAME_MENU_WIDTH = 240
// Three rows, the separator and the padding, so the menu stays in the window.
const HEIGHT = 154
const ITEM = 'flex min-h-10 w-full items-center gap-3 rounded-xl px-3 text-start text-sm hover:bg-zinc-50 focus:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500'

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5 shrink-0 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
      {children}
    </svg>
  )
}

export function FrameMenu({ at, onCopyId, onDuplicate, onDelete, onClose }: { at: FrameMenuAt; onCopyId: () => void; onDuplicate: () => void; onDelete: () => void; onClose: () => void }) {
  const { t } = useI18n()
  // Read while rendering, before autoFocus moves the focus into the menu.
  const [opener] = useState(() => document.activeElement)
  const close = () => {
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    onClose()
  }
  const run = (action: () => void) => {
    close()
    action()
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // The editor's own shortcuts act on the selected frame or layer, which may not be this frame.
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      close()
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      run(onDuplicate)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')]
      const from = items.findIndex((item) => item === document.activeElement)
      items.at((from + (e.key === 'ArrowDown' ? 1 : -1)) % items.length)?.focus()
    }
  }

  const left = isRtl(document.documentElement) ? at.x - FRAME_MENU_WIDTH : at.x
  return createPortal(
    <>
      <div aria-hidden className="fixed inset-0 z-40" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())} />
      <div
        role="menu"
        aria-label={t('editor.frame')}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        style={{ width: FRAME_MENU_WIDTH, left: Math.max(8, Math.min(left, innerWidth - FRAME_MENU_WIDTH - 8)), top: Math.max(8, Math.min(at.y, innerHeight - HEIGHT - 8)) }}
        className={`fixed z-50 p-2 outline-none ${CARD}`}
      >
        <button type="button" role="menuitem" autoFocus onClick={() => run(onCopyId)} className={ITEM}>
          <Icon>
            <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
          </Icon>
          {t('editor.copyFrameId')}
        </button>
        <button type="button" role="menuitem" aria-keyshortcuts="Meta+D Control+D" onClick={() => run(onDuplicate)} className={ITEM}>
          <Icon>{DuplicateIcon}</Icon>
          <span className="flex-1">{t('editor.duplicateFrame')}</span>
          <span aria-hidden className="text-xs text-zinc-500 pointer-coarse:hidden">{'⌘D'}</span>
        </button>
        <div role="separator" className="my-1 border-t border-zinc-100" />
        {/* Undo brings a deleted frame back, so there is no confirm step. */}
        <button type="button" role="menuitem" onClick={() => run(onDelete)} className={`${ITEM} text-red-700`}>
          <Icon>{TrashIcon}</Icon>
          {t('editor.deleteFrame')}
        </button>
      </div>
    </>,
    document.body,
  )
}
