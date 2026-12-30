// What glendy may do with each account, one switch per feature, and the Allow buttons on locked screens
// (docs/design/connected-accounts.md, "Access"). Only while the picker is on (COMMENT_AUTO_REPLY_ENABLED).
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import type { AccessAllow, AccessState, ConnectFeature } from '#/lib/connect'
import type { ReturnTo } from '#/server/social/connections'
import { switchFeature } from '#/server/social/functions'
import type { Platform } from '#/server/social/types'
import { FEATURE_COPY, featureDetail, LABEL } from './connect-card'
import { SWITCH, buttonClass } from './ui'

export type Access = { feature: ConnectFeature; state: AccessState; allow: AccessAllow; required: boolean; removable: boolean }

const SWITCH_ERROR = {
  not_found: 'accounts.accessErrorNotFound',
  last_feature: 'accounts.accessErrorLastFeature',
  required: 'accounts.accessErrorRequired',
  unavailable: 'accounts.accessErrorUnavailable',
  rate_limited: 'accounts.accessErrorRateLimited',
} as const

/** Switches one feature on a connection: a change in glendy, or off to the platform's consent screen. */
export function useSwitchFeature(brandId: string, connectionId: string, returnTo: ReturnTo) {
  const { t } = useI18n()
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
      if (!result.ok) setError(t(SWITCH_ERROR[result.error]))
      else if (result.authorizeUrl) return window.location.assign(result.authorizeUrl)
      else await router.invalidate()
    } catch {
      setError(t('accounts.accessErrorUnknown'))
    }
    busy.current = false
    setPending(null)
  }
  return { set, pending, error }
}

function hint(t: I18n['t'], platform: Platform, a: Access) {
  const name = { platform: LABEL[platform] }
  if (a.state === 'declined') return t('accounts.accessDeclined', name)
  if (a.state === 'ask') return t(a.allow ? 'accounts.accessAsks' : 'accounts.accessNotYet', name)
  const detail = t(featureDetail(platform, a.feature))
  const extra: PlainKey | null = a.state !== 'on' ? null : a.required ? 'accounts.accessAlwaysOn' : a.removable ? null : 'accounts.accessKeepOne'
  return extra ? `${detail} ${t(extra)}` : detail
}

/** The Accounts sheet's switches for one connection. A declined feature has buttons instead: ask again, or stop asking. */
export function AccessList({ platform, brandId, connectionId, access }: { platform: Platform; brandId: string; connectionId: string; access: readonly Access[] }) {
  const { set, pending, error } = useSwitchFeature(brandId, connectionId, 'app')
  const id = useId()
  const { t } = useI18n()
  return (
    <div className="space-y-2">
      <ul aria-label={t('accounts.accessLabel')} className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 px-4">
        {access.map((a) => {
          const label = t(FEATURE_COPY[a.feature].label)
          const hintId = `${id}-${a.feature}`
          const text = (
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-zinc-900">{label}</span>
              <span id={hintId} className={`block text-[13px] ${a.state === 'declined' ? 'text-amber-800' : 'text-zinc-600'}`}>
                {hint(t, platform, a)}
              </span>
            </span>
          )
          if (a.state === 'declined') {
            return (
              <li key={a.feature} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                {text}
                {a.allow && (
                  <button type="button" aria-label={t('accounts.accessAllowAgainLabel', { feature: label })} aria-describedby={hintId} disabled={pending !== null} onClick={() => set(a.feature, true)} className={buttonClass('secondary', 'sm')}>
                    {t('accounts.accessAllowAgain')}
                  </button>
                )}
                {a.removable && (
                  <button type="button" aria-label={t('accounts.accessTurnOffLabel', { feature: label })} disabled={pending !== null} onClick={() => set(a.feature, false)} className="cursor-pointer text-[13px] text-zinc-600 underline hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50">
                    {t('accounts.accessTurnOff')}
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
  label,
}: {
  platform: Platform
  brandId: string
  connectionId: string
  returnTo: ReturnTo
  access: Access
  label?: string
}) {
  const { set, pending, error } = useSwitchFeature(brandId, connectionId, returnTo)
  const { t } = useI18n()
  if (!access.allow) return null
  const feature = t(FEATURE_COPY[access.feature].label)
  return (
    <div className="flex flex-col items-center gap-2">
      <button type="button" disabled={pending !== null} onClick={() => set(access.feature, true)} className={buttonClass('primary')}>
        {access.allow === 'local' ? t('accounts.accessTurnOn', { feature }) : (label ?? t('accounts.accessAllow', { feature }))}
      </button>
      {access.allow === 'platform' && <p className="text-xs text-zinc-500">{t('accounts.accessOpensPlatform', { platform: LABEL[platform] })}</p>}
      {error && (
        <p role="alert" className="text-sm text-amber-800">
          {error}
        </p>
      )}
    </div>
  )
}
