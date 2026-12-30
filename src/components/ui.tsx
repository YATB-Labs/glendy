import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ComponentProps, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import { rowStep } from '#/lib/direction'
import { siteConfig } from '#/lib/site'
import { GlendyMark } from './glendy-mark'

/**
 * The words beside an icon in the app sidebar. On the collapsed rail they leave the row and become its tooltip, shown on
 * hover and keyboard focus, so the link or button keeps its name. Its parent is `group/item relative`.
 */
export const RAIL_LABEL =
  'rail:pointer-events-none rail:absolute rail:start-full rail:top-1/2 rail:ms-4 rail:-translate-y-1/2 rail:rounded-lg rail:bg-zinc-900 rail:px-2.5 rail:py-1.5 rail:text-xs rail:font-medium rail:tracking-normal rail:whitespace-nowrap rail:text-white rail:opacity-0 rail:group-hover/item:opacity-100 rail:group-focus-visible/item:opacity-100'

/** `reloadDocument`: for a page whose URL names its language, since the home page is in the visitor's own (src/i18n/urls.ts). */
export function GlendyLogo({ reloadDocument }: { reloadDocument?: boolean }) {
  return (
    <Link to="/" reloadDocument={reloadDocument} className="group group/item relative inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-zinc-900">
      <GlendyMark size={32} />
      <span className={RAIL_LABEL}>{siteConfig.name}</span>
    </Link>
  )
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'dangerSoft' | 'quiet' | 'quietDanger' | 'inverse'
type ButtonSize = 'md' | 'sm'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white shadow-sm shadow-brand-600/25 hover:bg-brand-700 disabled:bg-brand-500/60 disabled:shadow-none',
  secondary: 'bg-zinc-100 text-zinc-900 hover:bg-zinc-200 disabled:bg-zinc-100 disabled:text-zinc-400',
  danger: 'bg-red-700 text-white hover:bg-red-800 disabled:opacity-60',
  /** A destructive action that can be undone, so it needs no confirm step. */
  dangerSoft: 'bg-red-50 text-red-700 hover:bg-red-100 disabled:bg-zinc-100 disabled:text-zinc-400',
  /** Beside a row, where a filled button would shout. */
  quiet: 'text-zinc-700 hover:bg-zinc-100 disabled:opacity-50',
  quietDanger: 'text-red-700 hover:bg-red-50 disabled:opacity-50',
  /** For a brand-colored panel. */
  inverse: 'bg-white text-brand-700 shadow-sm hover:bg-brand-50 focus-visible:outline-white',
}

// `sm` stays a 44px touch target on phones.
const BUTTON_SIZES: Record<ButtonSize, string> = {
  md: 'h-11 px-5',
  sm: 'h-11 px-4 sm:h-9',
}

/** Pill button styles, for `<button>` and for links that look like buttons. Presses with a small springy squish. */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return `inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium transition duration-150 ease-[cubic-bezier(0.34,1.56,0.64,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed motion-safe:not-disabled:active:scale-[0.96] ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]}`
}

type ButtonProps = ComponentProps<'button'> & { variant?: ButtonVariant; size?: ButtonSize }

export function Button({ variant = 'primary', size = 'md', className = '', ...props }: ButtonProps) {
  return <button className={`w-full ${buttonClass(variant, size)} ${className}`} {...props} />
}

const CONTROL =
  'block w-full border border-zinc-200 bg-white px-4 placeholder:text-zinc-400 transition-shadow focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none'
/** Pill text input. */
export const INPUT = `${CONTROL} h-11 rounded-full`
export const TEXTAREA = `${CONTROL} rounded-3xl py-3`
/** An on/off switch: a checkbox with `role="switch"` and an `aria-label`. */
export const SWITCH =
  'relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-zinc-300 transition-colors before:absolute before:top-0.5 before:start-0.5 before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-brand-600 checked:before:translate-x-4 rtl:checked:before:-translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:before:transition-none'
/** A checkbox for a choice that applies when the form or action is submitted: a soft square whose tick pops in. For a setting that takes effect at once, use SWITCH. */
export const CHECKBOX =
  'checkbox-tick size-5 shrink-0 cursor-pointer appearance-none rounded-[7px] border-[1.5px] border-zinc-300 bg-white bg-[length:0] bg-center bg-no-repeat transition-all duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:border-brand-500 checked:border-transparent checked:bg-brand-600 checked:bg-[length:12px] checked:shadow-sm checked:shadow-brand-600/30 focus-visible:ring-4 focus-visible:ring-brand-100 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 motion-safe:not-disabled:active:scale-90 motion-reduce:transition-none'
/** A soft raised panel. Callers add padding. */
export const CARD = 'rounded-3xl border border-zinc-100 bg-white shadow-soft'

export type PickerOption = { value: string; label: string; detail?: string; icon?: ReactNode; disabled?: boolean; preview?: boolean }

const pickerIcon = (icon: ReactNode) => (
  <span aria-hidden className="flex w-7 flex-none items-center justify-center">
    {icon}
  </span>
)

/**
 * A select in the house style: options can carry an icon and a detail line, and an optional action ends the list (such
 * as "New style…"). A select-only combobox per the WAI-ARIA APG: focus stays on the button, arrows move, Enter picks.
 * Given a list of values, it picks several: the list stays open, and `onChange` gets the option toggled.
 * `compact` fits its width to the choice and matches `buttonClass(_, 'sm')`, for toolbars and filters; `hideLabel`
 * keeps the label for screen readers only. Use it for every dropdown: there is no native `<select>` in the app.
 * `onPreview` adds an eye button to each option marked `preview` (Right arrow on the keyboard) that closes the list
 * and hands that option's value over, for a look at it before picking.
 */
export function Picker({
  label,
  value,
  options,
  onChange,
  placeholder,
  action,
  disabled,
  compact,
  hideLabel,
  onPreview,
}: {
  label: string
  value: string | readonly string[]
  options: PickerOption[]
  onChange: (value: string) => void
  placeholder?: string
  action?: { label: string; icon?: ReactNode; onSelect: () => void }
  disabled?: boolean
  compact?: boolean
  hideLabel?: boolean
  onPreview?: (value: string) => void
}) {
  const { t } = useI18n()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [up, setUp] = useState(false)
  const [active, setActive] = useState(0)
  // The action is the row after the options.
  const rows = options.length + (action ? 1 : 0)
  const enabled = (i: number) => i >= 0 && i < rows && (i === options.length || !options[i].disabled)
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < rows; i += dir) if (enabled(i)) return i
    return from
  }
  const multiple = typeof value !== 'string'
  const picked = (v: string) => (multiple ? value.includes(v) : v === value)
  const selected = options.filter((o) => picked(o.value))

  // A dialog can cut off the list's last rows. This measures the list as it opens, so its animation can't scale it.
  useEffect(() => {
    if (open) document.getElementById(`${id}-list`)?.scrollIntoView({ block: 'nearest' })
  }, [open, id])
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, id])

  function show() {
    const box = button.current?.getBoundingClientRect()
    // Open upward when the list would run off the bottom and there's more room above.
    if (box) setUp(window.innerHeight - box.bottom < 320 && box.top > window.innerHeight - box.bottom)
    const current = options.findIndex((o) => picked(o.value))
    setActive(current >= 0 ? current : step(-1, 1))
    setOpen(true)
  }

  function choose(i: number) {
    if (!enabled(i)) return
    if (!multiple || i === options.length) setOpen(false)
    if (i === options.length) action?.onSelect()
    else onChange(options[i].value)
  }

  function preview(i: number) {
    setOpen(false)
    onPreview?.(options[i].value)
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      // Space too: its keyup click is held back below.
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== ' ') return
      e.preventDefault()
      return show()
    }
    if (e.key === 'Tab') return setOpen(false)
    if (e.key === 'ArrowDown') setActive((a) => step(a, 1))
    else if (e.key === 'ArrowUp') setActive((a) => step(a, -1))
    else if (e.key === 'Home') setActive(step(-1, 1))
    else if (e.key === 'End') setActive(step(rows, -1))
    else if (e.key === 'Enter' || e.key === ' ') choose(active)
    else if (rowStep(e.key, e.currentTarget) === 1 && onPreview && options[active]?.preview) preview(active)
    else if (e.key === 'Escape') {
      // Stopped, so a dialog around the picker stays open.
      e.stopPropagation()
      setOpen(false)
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // A letter goes to the next option that starts with it, accents aside, as in a native select.
      const next = options.map((_, i) => (active + 1 + i) % options.length).find((i) => enabled(i) && options[i].label.slice(0, 1).localeCompare(e.key, undefined, { sensitivity: 'base' }) === 0)
      if (next !== undefined) setActive(next)
    } else return
    e.preventDefault()
  }

  const row = (i: number) =>
    `flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl px-3 py-1.5 text-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${i === active ? 'bg-zinc-100' : ''}`
  return (
    <div className={`relative ${compact ? 'inline-block' : ''}`}>
      <span id={`${id}-label`} className={hideLabel ? 'sr-only' : 'mb-1.5 block text-sm font-medium text-zinc-700'}>
        {label}
      </span>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        aria-labelledby={`${id}-label ${id}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        // Firefox clicks on Space's keyup; a pick made on keydown must not reopen the list.
        onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
        className={`${CONTROL} flex ${compact ? 'h-11 sm:h-9' : 'h-12'} cursor-pointer items-center gap-3 rounded-full pe-3 ps-3 text-start text-sm disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {selected[0]?.icon && pickerIcon(selected[0].icon)}
        <span className={`min-w-0 flex-1 truncate ${selected.length ? 'font-medium text-zinc-900' : 'ps-1 text-zinc-400'}`}>
          <bdi>{selected.length ? selected.map((o) => o.label).join(', ') : (placeholder ?? t('common.pickOne'))}</bdi>
        </span>
        <svg aria-hidden viewBox="0 0 16 16" className={`size-4 flex-none fill-none stroke-zinc-500 stroke-2 [stroke-linecap:round] [stroke-linejoin:round] motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-labelledby={`${id}-label`}
            aria-multiselectable={multiple || undefined}
            className={`absolute inset-x-0 z-40 max-h-80 ${compact ? 'w-max max-w-[min(20rem,calc(100vw-6rem))] min-w-full' : ''} overflow-y-auto p-1.5 motion-safe:transition motion-safe:duration-150 motion-safe:starting:opacity-0 ${up ? 'bottom-full mb-2' : 'top-full mt-2'} ${CARD}`}
          >
            {options.map((o, i) => (
              <li
                key={o.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={picked(o.value)}
                aria-disabled={o.disabled || undefined}
                onClick={() => choose(i)}
                onMouseMove={() => enabled(i) && setActive(i)}
                // Keeps focus on the button.
                onMouseDown={(e) => e.preventDefault()}
                className={row(i)}
              >
                {pickerIcon(o.icon)}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-zinc-900"><bdi>{o.label}</bdi></span>
                  {o.detail && <span className={`block text-xs text-zinc-500 ${compact ? '' : 'truncate'}`}>{o.detail}</span>}
                </span>
                {picked(o.value) && (
                  <svg aria-hidden viewBox="0 0 16 16" className="size-4 flex-none fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                    <path d="m3.5 8.5 3 3 6-7" />
                  </svg>
                )}
                {onPreview && o.preview && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t('common.previewOption', { option: o.label })}
                    title={t('common.previewHint')}
                    onClick={(e) => {
                      e.stopPropagation()
                      preview(i)
                    }}
                    className="-me-1.5 flex size-8 flex-none cursor-pointer items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white hover:text-brand-700 max-sm:size-11"
                  >
                    <svg aria-hidden viewBox="0 0 20 20" className="size-4 fill-none stroke-current stroke-[1.6]">
                      <path d="M1.5 10s3-6 8.5-6 8.5 6 8.5 6-3 6-8.5 6S1.5 10 1.5 10Z" />
                      <circle cx="10" cy="10" r="2.6" />
                    </svg>
                  </button>
                )}
              </li>
            ))}
            {action && (
              <li
                id={`${id}-${options.length}`}
                role="option"
                aria-selected={false}
                onClick={() => choose(options.length)}
                onMouseMove={() => setActive(options.length)}
                onMouseDown={(e) => e.preventDefault()}
                className={`mt-1.5 border-t border-zinc-100 font-medium text-brand-700 ${row(options.length)}`}
              >
                {pickerIcon(action.icon)}
                {action.label}
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  )
}

export function Field({
  label,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'children'> & { label: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <input className={INPUT} {...props} />
    </label>
  )
}

/** A setting that takes effect at once: its name, an optional hint, and the switch. */
export function SwitchField({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-6 text-sm">
      <span>
        <span className="block font-medium text-zinc-700">{label}</span>
        {hint && <span className="block text-xs text-zinc-500">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className={SWITCH} />
    </label>
  )
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {message}
    </p>
  )
}

export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center px-4 pt-20 pb-10 sm:justify-center sm:pt-10">
      <div className="mb-8">
        <GlendyLogo />
      </div>
      <div className={`w-full max-w-sm p-6 sm:p-8 ${CARD}`}>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-zinc-600">{subtitle}</p> : null}
        <div className="mt-6 space-y-4">{children}</div>
      </div>
    </div>
  )
}

export function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 text-xs text-zinc-500">
      <span className="h-px flex-1 bg-zinc-200" />
      {label}
      <span className="h-px flex-1 bg-zinc-200" />
    </div>
  )
}

/**
 * An icon-only copy button: the usual two-squares glyph, a check for a moment after. `label` names what it copies for
 * screen readers. `text` is written inside the click, so Safari allows it.
 */
export function CopyButton({ text, label, className = '' }: { text: string; label: string; className?: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function copy() {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={t('common.copy')}
      aria-label={copied ? t('common.copied') : label}
      className={`grid size-11 flex-none cursor-pointer place-items-center rounded-full text-zinc-600 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9 ${copied ? 'text-brand-700' : ''} ${className}`}
    >
      <svg viewBox="0 0 24 24" aria-hidden className="size-[18px] fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
        {copied ? (
          <path d="M20 6 9 17l-5-5" />
        ) : (
          <>
            <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
          </>
        )}
      </svg>
      <span role="status" className="sr-only">
        {copied ? t('common.copied') : ''}
      </span>
    </button>
  )
}
