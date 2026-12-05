// What glendy may do with each account, one switch per feature, and the Allow buttons on locked screens
// (docs/design/connected-accounts.md, "Access"). Only while the picker is on (COMMENT_AUTO_REPLY_ENABLED).
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useRef, useState } from 'react'
import type { AccessAllow, AccessState, ConnectFeature } from '#/lib/connect'
import { siteConfig } from '#/lib/site'
import type { ReturnTo } from '#/server/social/connections'
import { switchFeature } from '#/server/social/functions'
import type { Platform } from '#/server/social/types'
import { FEATURE_COPY, LABEL } from './connect-card'
import { SWITCH, buttonClass } from './ui'

export type Access = { feature: ConnectFeature; state: AccessState; allow: AccessAllow; required: boolean; removable: boolean }

const SWITCH_ERROR = {
  not_found: `${siteConfig.name} can't change this account right now. Reconnect it first.`,
  last_feature: 'Keep at least one on. To stop everything, disconnect the account.',
  required: `${siteConfig.name} needs this for everything else. To stop everything, disconnect the account.`,
  unavailable: `The platform can't give ${siteConfig.name} that mix yet.`,
  rate_limited: 'Too many tries. Wait a minute, then try again.',
} as const

/** Switches one feature on a connection: a change in glendy, or off to the platform's consent screen. */
export function useSwitchFeature(brandId: string, connectionId: string, returnTo: ReturnTo) {
  const router = useRouter()
  const run = useServerFn(switchFeature)
  const busy = useRef(false)
  const [pending, setPending] = useState<ConnectFeature | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Back from the platform's consent screen restores this page as it was left, mid-switch.
  useEffect(() => {
    const restored = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      busy.current = false
      setPending(null)
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])
  async function set(feature: ConnectFeature, on: boolean) {
    if (busy.current) return
    busy.current = true
    setPending(feature)
    setError(null)
    try {
      const result = await run({ data: { brandId, connectionId, feature, on, returnTo } })
      if (!result.ok) setError(SWITCH_ERROR[result.error])
      else if (result.authorizeUrl) return window.location.assign(result.authorizeUrl)
      else await router.invalidate()
    } catch {
      setError("Couldn't change that. Try again.")
    }
    busy.current = false
    setPending(null)
  }
  return { set, pending, error }
}

function hint(platform: Platform, a: Access) {
  if (a.state === 'declined') return `${LABEL[platform]} didn't allow this, so it's off.`
  if (a.state === 'ask') return a.allow ? `Turning this on asks ${LABEL[platform]}.` : `${LABEL[platform]} can't give this with the rest yet.`
  if (a.state === 'on' && a.required) return `${FEATURE_COPY[a.feature].detail} Always on: everything else needs it.`
  if (a.state === 'on' && !a.removable) return `${FEATURE_COPY[a.feature].detail} Keep at least one on.`
  return FEATURE_COPY[a.feature].detail
}

/** The Accounts sheet's switches for one connection. A declined feature has buttons instead: ask again, or stop asking. */
export function AccessList({ platform, brandId, connectionId, access }: { platform: Platform; brandId: string; connectionId: string; access: readonly Access[] }) {
  const { set, pending, error } = useSwitchFeature(brandId, connectionId, 'app')
  const id = useId()
  return (
    <div className="space-y-2">
      <ul aria-label={`What ${siteConfig.name} may do`} className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 px-4">
        {access.map((a) => {
          const label = FEATURE_COPY[a.feature].label
          const hintId = `${id}-${a.feature}`
          const text = (
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-zinc-900">{label}</span>
              <span id={hintId} className={`block text-[13px] ${a.state === 'declined' ? 'text-amber-800' : 'text-zinc-600'}`}>
                {hint(platform, a)}
              </span>
            </span>
          )
          if (a.state === 'declined') {
            return (
              <li key={a.feature} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                {text}
                {a.allow && (
                  <button type="button" aria-label={`Allow ${label} again`} aria-describedby={hintId} disabled={pending !== null} onClick={() => set(a.feature, true)} className={buttonClass('secondary', 'sm')}>
                    Allow again
                  </button>
                )}
                {a.removable && (
                  <button type="button" aria-label={`Turn ${label} off`} disabled={pending !== null} onClick={() => set(a.feature, false)} className="cursor-pointer text-[13px] text-zinc-600 underline hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50">
                    Turn off
                  </button>
                )}
              </li>
            )
          }
          return (
            <li key={a.feature}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 py-3 text-sm has-disabled:cursor-default">
                {text}
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={label}
                  aria-describedby={hintId}
                  checked={a.state === 'on'}
                  disabled={pending !== null || (a.state === 'on' ? !a.removable : a.allow === null)}
                  onChange={(e) => set(a.feature, e.target.checked)}
                  className={SWITCH}
                />
              </label>
            </li>
          )
        })}
      </ul>
      {error && (
        <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {error}
        </p>
      )}
    </div>
  )
}

/** The one way out of a locked screen: turns `access.feature` on, here when the grant covers it, else at the platform.
 *  Nothing when glendy can't ask for it now; the caller's copy then points to the Accounts sheet. */
export function AllowButton({
  platform,
  brandId,
  connectionId,
  returnTo,
  access,
  label = `Allow ${FEATURE_COPY[access.feature].label}`,
}: {
  platform: Platform
  brandId: string
  connectionId: string
  returnTo: ReturnTo
  access: Access
  label?: string
}) {
  const { set, pending, error } = useSwitchFeature(brandId, connectionId, returnTo)
  if (!access.allow) return null
  return (
    <div className="flex flex-col items-center gap-2">
      <button type="button" disabled={pending !== null} onClick={() => set(access.feature, true)} className={buttonClass('primary')}>
        {access.allow === 'local' ? `Turn on ${FEATURE_COPY[access.feature].label}` : label}
      </button>
      {access.allow === 'platform' && <p className="text-xs text-zinc-500">Opens {LABEL[platform]}. Keep everything it lists switched on.</p>}
      {error && (
        <p role="alert" className="text-sm text-amber-800">
          {error}
        </p>
      )}
    </div>
  )
}
