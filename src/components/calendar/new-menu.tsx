// What to start from the calendar: a post, or a carousel from scratch or from a video. A day's + and + New open it.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { CARD } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { shortDay, type Day } from '#/lib/calendar'
import { isRtl } from '#/lib/direction'

const WIDTH = 240
const HEIGHT = 240
const ROW =
  'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-2xl px-3 text-start text-sm font-medium text-zinc-900 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500'

const Icon = ({ children }: { children: ReactNode }) => (
  <svg aria-hidden viewBox="0 0 24 24" className="size-5 flex-none fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
    {children}
  </svg>
)

/** By the button at `at` on desktop, a card at the bottom on phones. The owner mounts it to open it. */
export function NewMenu({ day, at, onClose, onPost, onScratch }: { day?: Day; at: DOMRect; onClose: () => void; onPost: () => void; onScratch: () => void }) {
  const { t, locale } = useI18n()
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    menu.current?.showPopover()
    menu.current?.querySelector('button')?.focus()
  }, [])
  // Hiding gives the focus back to the button that opened the menu, so a dialog that opens next returns it there too.
  const pick = (open: () => void) => () => {
    menu.current?.hidePopover()
    open()
  }
  const start = isRtl(document.documentElement) ? window.innerWidth - at.right : at.left
  const x = Math.max(8, Math.min(start, window.innerWidth - WIDTH - 16))
  const y = Math.max(8, Math.min(at.bottom + 6, window.innerHeight - HEIGHT))
  const title = day && shortDay(locale, day)
  return (
    <div
      ref={menu}
      popover="auto"
      role="group"
      aria-label={title ? t('publishing.calendarNewOn', { date: title }) : t('publishing.calendarNew')}
      onToggle={(e) => e.newState === 'closed' && onClose()}
      style={{ '--x': `${x}px`, '--y': `${y}px`, '--w': `${WIDTH}px` } as CSSProperties}
      className={`inset-auto m-0 p-2 max-md:inset-x-2 max-md:bottom-2 max-md:w-auto max-md:backdrop:bg-zinc-900/35 md:top-(--y) md:start-(--x) md:w-(--w) ${CARD}`}
    >
      {title && <p className="px-3 pt-1 pb-1.5 text-xs font-medium text-zinc-500">{title}</p>}
      <button type="button" onClick={pick(onPost)} className={ROW}>
        <Icon>
          <rect x="3" y="4" width="18" height="17" rx="3" />
          <path d="M12 9v7M8.5 12.5h7" />
        </Icon>
        {t('publishing.composerNewPost')}
      </button>
      <p className="mt-1.5 border-t border-zinc-100 px-3 pt-2.5 pb-1 text-xs font-medium text-zinc-500">{t('publishing.calendarNewCarousel')}</p>
      <button type="button" onClick={pick(onScratch)} className={ROW}>
        <Icon>
          <rect x="7" y="4" width="10" height="16" rx="2" />
          <path d="M4 7v10M20 7v10" />
        </Icon>
        {t('carousels.scratchButton')}
      </button>
      <Link to="/carousels/new" search={{ day }} className={ROW}>
        <Icon>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <path d="m10 9 5 3-5 3z" />
        </Icon>
        {t('carousels.listConvertVideo')}
      </Link>
    </div>
  )
}
