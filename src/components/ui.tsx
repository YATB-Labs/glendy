import { Link } from '@tanstack/react-router'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import { siteConfig } from '#/lib/site'

// Transparent mascot sizes shipped in public/brand/.
const MARK_SIZES = [16, 32, 48, 64, 128, 180, 192, 256, 512, 1024] as const

export function markSrcSet(size: number) {
  const at = (px: number) => MARK_SIZES.find((s) => s >= px) ?? MARK_SIZES[MARK_SIZES.length - 1]
  return [1, 2, 3].map((x) => `/brand/glendy-${at(size * x)}.png ${x}x`).join(', ')
}

// The Glendy mascot. Wiggles on hover of itself or of the nearest `group` ancestor.
export function GlendyMark({ size = 32, alt = '', className = '' }: { size?: number; alt?: string; className?: string }) {
  const srcSet = markSrcSet(size)
  return (
    <img
      src={srcSet.split(' ')[0]}
      srcSet={srcSet}
      width={size}
      height={size}
      alt={alt}
      draggable={false}
      className={`shrink-0 select-none motion-safe:hover:animate-wiggle motion-safe:group-hover:animate-wiggle ${className}`}
    />
  )
}

export function GlendyLogo() {
  return (
    <Link to="/" className="group inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-zinc-900">
      <GlendyMark size={32} />
      {siteConfig.name}
    </Link>
  )
}

type ButtonVariant = 'primary' | 'secondary' | 'danger'
type ButtonSize = 'md' | 'sm'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white shadow-sm shadow-brand-600/25 hover:bg-brand-700 disabled:bg-brand-500/60 disabled:shadow-none',
  secondary: 'bg-zinc-100 text-zinc-900 hover:bg-zinc-200 disabled:bg-zinc-100 disabled:text-zinc-400',
  danger: 'bg-red-700 text-white hover:bg-red-800 disabled:opacity-60',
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

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }

export function Button({ variant = 'primary', size = 'md', className = '', ...props }: ButtonProps) {
  return <button className={`w-full ${buttonClass(variant, size)} ${className}`} {...props} />
}

const CONTROL =
  'block w-full border border-zinc-200 bg-white px-4 placeholder:text-zinc-400 transition-shadow focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none'
/** Pill text input. */
export const INPUT = `${CONTROL} h-11 rounded-full`
export const SELECT = `${INPUT} select-chevron pr-10`
export const TEXTAREA = `${CONTROL} rounded-3xl py-3`
/** A soft raised panel. Callers add padding. */
export const CARD = 'rounded-3xl border border-zinc-100 bg-white shadow-soft'

export function Field({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-zinc-700">{label}</span>
      <input className={INPUT} {...props} />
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
    <div className="flex min-h-dvh flex-col items-center px-4 py-10 sm:justify-center">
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
