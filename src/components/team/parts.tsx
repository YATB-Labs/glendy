// What the Team page, the team switcher and an invite's page share.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CARD } from '#/components/ui'
import type { PlainKey } from '#/i18n/translate'
import type { Role } from '#/lib/team'

export const ROLE = { owner: 'team.owner', admin: 'team.admin', member: 'team.member' } as const satisfies Record<Role, PlainKey>

export function Icon({ className = 'size-5', children }: { className?: string; children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}>
      {children}
    </svg>
  )
}

const TONES = ['bg-brand-600', 'bg-violet-600', 'bg-emerald-700', 'bg-amber-700', 'bg-rose-700']

/** A team's initial, in a color that stays the same for its name. */
export function TeamMark({ name, className = 'size-8 rounded-lg text-sm' }: { name: string; className?: string }) {
  const tone = TONES[[...name].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % TONES.length]
  return (
    <span aria-hidden className={`grid flex-none place-items-center font-semibold text-white ${tone} ${className}`}>
      {[...name][0]?.toUpperCase()}
    </span>
  )
}

export const MENU_ITEM =
  'flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-1.5 text-start text-sm text-zinc-900 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50'

const Items = ({ close, children }: { close: () => void; children: (close: () => void) => ReactNode }) => children(close)

/** A button and the menu it opens. `children` get `close`, so a pick closes it. */
export function Menu({ label, trigger, buttonClassName, className, children }: { label: string; trigger: ReactNode; buttonClassName: string; className: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  function close() {
    button.current?.focus()
    setOpen(false)
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    // Not prevented, so Tab goes on from the button.
    if (e.key === 'Tab') return close()
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^=menuitem]:not(:disabled)')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown') items[(at + 1) % items.length]?.focus()
    else if (e.key === 'ArrowUp') items.at(at <= 0 ? -1 : at - 1)?.focus()
    else if (e.key === 'Home') items[0]?.focus()
    else if (e.key === 'End') items.at(-1)?.focus()
    else return
    e.preventDefault()
  }
  return (
    <div className="relative" onKeyDown={onKeyDown}>
      <button ref={button} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className={buttonClassName}>
        {trigger}
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label={label} className={`absolute top-full z-40 mt-2 p-1.5 ${CARD} ${className}`}>
            <Items close={close}>{children}</Items>
          </div>
        </>
      )}
    </div>
  )
}
