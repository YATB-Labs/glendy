import { Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { LOCALES, LOCALE_CODES } from '#/i18n/config'
import { useI18n } from '#/i18n/react'
import { authClient } from '#/lib/auth-client'
import { rowStep } from '#/lib/direction'
import { resetPostHogIdentity } from '#/lib/posthog'
import { useSetLanguage } from './language-picker'
import { CARD, FormError, RAIL_LABEL } from './ui'

const ITEM =
  'flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-start text-sm text-zinc-900 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 md:min-h-9'

const focus = (el: HTMLElement | null) => el?.focus()

function Icon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}>
      {children}
    </svg>
  )
}

/** The account at the end of the app sidebar: one button for its menu, which opens up from the sidebar and down from the phone's top bar. */
export function AccountMenu({ name, email, notifications }: { name: string; email: string; notifications: boolean }) {
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<'closed' | 'menu' | 'languages'>('closed')
  const [leaving, setLeaving] = useState(false)
  const open = view !== 'closed'

  function close() {
    button.current?.focus()
    setView('closed')
  }

  async function signOut() {
    setLeaving(true)
    await authClient.signOut({ fetchOptions: { onSuccess: resetPostHogIdentity } })
    await navigate({ to: '/' })
  }

  // The WAI-ARIA APG menu keys. Enter and Space click the focused item, as on any button. A link takes only Enter by itself.
  function onKeyDown(e: KeyboardEvent) {
    if (!open) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      return setView('menu')
    }
    // Not prevented, so Tab goes on from the button.
    if (e.key === 'Tab') return close()
    const items = [...panel.current!.querySelectorAll<HTMLElement>('[role^=menuitem]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const side = rowStep(e.key, e.currentTarget)
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown') items[(at + 1) % items.length].focus()
    else if (e.key === 'ArrowUp') items.at(at <= 0 ? -1 : at - 1)!.focus()
    else if (e.key === ' ' && items[at]?.matches('a')) items[at].click()
    else if (e.key === 'Home') items[0].focus()
    else if (e.key === 'End') items.at(-1)!.focus()
    else if (side === 1 && view === 'menu' && items[at]?.ariaHasPopup) setView('languages')
    else if (side === -1 && view === 'languages') setView('menu')
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A letter goes to the next item that starts with it, accents aside, as in `Picker`.
      const rest = [...items.slice(at + 1), ...items.slice(0, at + 1)]
      rest.find((el) => el.innerText.trim().slice(0, 1).localeCompare(e.key, undefined, { sensitivity: 'base' }) === 0)?.focus()
    } else return
    e.preventDefault()
  }

  return (
    <div className="relative" onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        aria-label={t('common.accountOf', { name })}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setView(open ? 'closed' : 'menu')}
        className="group/item relative flex size-11 cursor-pointer items-center justify-center gap-2.5 rounded-full transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-expanded:bg-zinc-100 md:w-full md:justify-start md:ps-1.5 md:pe-3 rail:size-10 rail:justify-center rail:p-0"
      >
        <span aria-hidden className="grid size-8 flex-none place-items-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">
          {[...name][0]?.toUpperCase()}
        </span>
        <span className={`hidden min-w-0 flex-1 truncate text-start text-sm font-medium text-zinc-900 md:block rail:max-w-60 rail:group-aria-expanded/item:hidden ${RAIL_LABEL}`}>
          <bdi>{name}</bdi>
        </span>
        <Icon className="hidden size-4 text-zinc-400 md:block rail:hidden">
          <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />
        </Icon>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setView('closed')} />
          <div ref={panel} className={`absolute end-0 top-full z-40 mt-2 w-64 p-1.5 md:start-0 md:end-auto md:top-auto md:bottom-full md:mt-0 md:mb-2 md:w-full rail:w-60 ${CARD}`}>
            {view === 'menu' ? (
              <>
                <div className="mx-3 mb-1 border-b border-zinc-100 pt-1.5 pb-2 rtl:text-end">
                  <p className="truncate text-sm text-zinc-500" dir="ltr" title={email}>{email}</p>
                </div>
                <div role="menu" aria-label={t('common.accountOf', { name })}>
                  <button ref={focus} type="button" role="menuitem" tabIndex={-1} aria-haspopup="menu" className={ITEM} onClick={() => setView('languages')}>
                    <Icon className="size-[18px] text-zinc-500">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18M12 3c2.5 2.5 3.8 5.6 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.6-3.8-9S9.5 5.5 12 3Z" />
                    </Icon>
                    <span className="flex-1">{t('common.language')}</span>
                    <span className="min-w-0 truncate text-zinc-500"><bdi>{LOCALES[lang].label}</bdi></span>
                    <Icon className="size-4 text-zinc-400 rtl:-scale-x-100">
                      <path d="m9 6 6 6-6 6" />
                    </Icon>
                  </button>
                  {notifications && (
                    <Link to="/notifications" role="menuitem" tabIndex={-1} className={ITEM} onClick={close}>
                      <Icon className="size-[18px] text-zinc-500">
                        <path d="M18 9a6 6 0 0 0-12 0c0 6-3 7-3 8h18c0-1-3-2-3-8Z" />
                        <path d="M10 21h4" />
                      </Icon>
                      {t('notifications.title')}
                    </Link>
                  )}
                  <button type="button" role="menuitem" tabIndex={-1} className={ITEM} onClick={signOut} disabled={leaving}>
                    <Icon className="size-[18px] text-zinc-500 rtl:-scale-x-100">
                      <path d="M9 21H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h3" />
                      <path d="m16 17 5-5-5-5" />
                      <path d="M21 12H9" />
                    </Icon>
                    {t('common.logOut')}
                  </button>
                </div>
              </>
            ) : (
              <Languages onBack={() => setView('menu')} onClose={close} />
            )}
          </div>
        </>
      )}
    </div>
  )
}

function Languages({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const { t, lang } = useI18n()
  const { pick, pending, failed } = useSetLanguage()
  return (
    <div role="menu" aria-label={t('common.language')}>
      <button type="button" role="menuitem" tabIndex={-1} className={`${ITEM} font-medium`} onClick={onBack}>
        <Icon className="size-4 text-zinc-500 rtl:-scale-x-100">
          <path d="m15 6-6 6 6 6" />
        </Icon>
        <span className="sr-only">{t('common.back')}</span>
        {t('common.language')}
      </button>
      <div role="group" aria-label={t('common.language')} className="mt-1 max-h-64 overflow-y-auto border-t border-zinc-100 p-0.5 pt-1">
        {LOCALE_CODES.map((code) => (
          <button
            key={code}
            ref={code === lang ? focus : undefined}
            type="button"
            role="menuitemradio"
            aria-checked={code === lang}
            aria-disabled={pending || undefined}
            tabIndex={-1}
            className={`${ITEM} aria-checked:font-medium`}
            onClick={() => (code === lang ? onClose() : pick(code))}
          >
            <span className="min-w-0 flex-1 truncate"><bdi>{LOCALES[code].label}</bdi></span>
            {code === lang && (
              <Icon className="size-4 text-brand-600">
                <path d="m5 13 4 4L19 7" />
              </Icon>
            )}
          </button>
        ))}
      </div>
      <FormError message={failed ? t('common.languageFailed') : null} />
    </div>
  )
}
