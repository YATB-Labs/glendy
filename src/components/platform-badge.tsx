import type { Platform } from '#/server/social/types'

/** A platform's mark for the corner of an account's avatar: place it in a `relative` box. */
export function PlatformBadge({ platform }: { platform: Platform }) {
  if (platform === 'tiktok') {
    return (
      <span className="absolute end-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 rtl:-translate-x-0.5 items-center justify-center rounded-full bg-zinc-900 text-white ring-2 ring-white">
        <svg viewBox="0 0 16 16" fill="currentColor" className="size-2">
          <path d="M11.4 3.2A3 3 0 0 1 10.6 1H8.4v9.2a1.7 1.7 0 1 1-1.2-1.6V6.3a4 4 0 1 0 3.4 3.9V5.6a5.1 5.1 0 0 0 3 1V4.4a3 3 0 0 1-2.2-1.2Z" />
        </svg>
      </span>
    )
  }
  if (platform === 'instagram') {
    return (
      <span className="absolute end-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 rtl:-translate-x-0.5 items-center justify-center rounded-full bg-pink-600 text-white ring-2 ring-white">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-2">
          <rect x="2.5" y="2.5" width="11" height="11" rx="3" />
          <circle cx="8" cy="8" r="2.3" />
        </svg>
      </span>
    )
  }
  if (platform === 'youtube') {
    return (
      <span className="absolute end-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 rtl:-translate-x-0.5 items-center justify-center rounded-full bg-red-600 text-white ring-2 ring-white">
        <svg viewBox="0 0 16 16" fill="currentColor" className="size-2">
          <path d="M5 2.8v10.4a.6.6 0 0 0 .9.5l8.2-5.2a.6.6 0 0 0 0-1L5.9 2.3a.6.6 0 0 0-.9.5Z" />
        </svg>
      </span>
    )
  }
  return (
    <span className="absolute end-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 rtl:-translate-x-0.5 items-center justify-center rounded-full bg-brand-600 text-white ring-2 ring-white">
      <svg viewBox="0 0 16 16" fill="currentColor" className="size-2">
        <path d="M9.6 14V8.6h1.8l.3-2.1H9.6V5.1c0-.6.2-1 1-1h1.1V2.2c-.2 0-.9-.1-1.7-.1-1.7 0-2.8 1-2.8 2.9v1.5H5.4v2.1h1.8V14h2.4Z" />
      </svg>
    </span>
  )
}
