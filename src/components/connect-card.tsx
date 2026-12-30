import { useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { CONNECT_ERRORS, CONNECT_FEATURES, type ConnectError, type ConnectFeature } from '#/lib/connect'
import type { ReturnTo, listLiveConnections } from '#/server/social/connections'
import type { Platform } from '#/server/social/types'
import { Button, buttonClass, CHECKBOX } from './ui'

export const LABEL: Record<Platform, string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' }
export const ADD = { tiktok: 'accounts.addTiktok', instagram: 'accounts.addInstagram', facebook: 'accounts.addFacebook', youtube: 'accounts.addYoutube' } as const satisfies Record<Platform, PlainKey>
const NO_ACCOUNTS = {
  tiktok: 'accounts.noAccountsTiktok',
  instagram: 'accounts.noAccountsInstagram',
  facebook: 'accounts.noAccountsFacebook',
  youtube: 'accounts.noAccountsYoutube',
} as const satisfies Record<Platform, PlainKey>
/** The connect was refused: the grant doesn't say which account it is. */
export const MISSING_SCOPE = {
  tiktok: 'accounts.scopeTiktok',
  instagram: 'accounts.scopeInstagram',
  facebook: 'accounts.scopeFacebook',
  youtube: 'accounts.scopeYoutube',
} as const satisfies Record<Platform, PlainKey>

/** Viewing was picked but not granted. */
export const MISSING_VIEW = {
  tiktok: 'accounts.viewOffTiktok',
  instagram: 'accounts.viewOffInstagram',
  facebook: 'accounts.viewOffFacebook',
  youtube: 'accounts.viewOffYoutube',
} as const satisfies Record<Platform, PlainKey>

export const FEATURE_COPY = {
  view: { label: 'accounts.featureView', detail: 'accounts.featureViewDetail' },
  publish: { label: 'accounts.featurePublish', detail: 'accounts.featurePublishDetail' },
  replies: { label: 'accounts.featureReplies', detail: 'accounts.featureRepliesDetail' },
} as const satisfies Record<ConnectFeature, { label: PlainKey; detail: PlainKey }>
export const featureDetail = (platform: Platform, feature: ConnectFeature): PlainKey =>
  platform === 'youtube' && feature === 'publish' ? 'accounts.featurePublishShortsDetail' : FEATURE_COPY[feature].detail
const ORDER = ['view', 'publish', 'replies'] as const

const startHref = (platform: Platform, params: [string, string][]) => `/api/auth/${platform}?${new URLSearchParams(params)}`

/**
 * `summary`, then the choice of what glendy may do before the platform's consent screen: any selection in `combos`,
 * the ones glendy can ask for exactly. Another one turns Continue off rather than asking for more. A GET form to the
 * connect start route; with `connectionId` it changes that connection's access. Adding an account on a platform with
 * one selection (Pages) gets a plain link.
 */
export function ConnectPicker({
  platform,
  brandId,
  returnTo,
  combos,
  initial,
  connectionId,
  summary,
}: {
  platform: Platform
  brandId: string
  returnTo: ReturnTo
  combos: readonly (readonly ConnectFeature[])[]
  initial: readonly ConnectFeature[] | null
  connectionId?: string
  summary?: string
}) {
  const { t } = useI18n()
  const title = summary ?? t(ADD[platform])
  const hidden: [string, string][] = [['brand', brandId], ['return', returnTo], ...(connectionId ? [['connection', connectionId] as [string, string]] : [])]
  const offered = ORDER.filter((f) => combos.some((c) => c.includes(f)))
  // A feature in every selection (Instagram's viewing) is always on: shown ticked, never a choice.
  const required = combos.length > 1 ? offered.filter((f) => combos.every((c) => c.includes(f))) : []
  // A feature no longer offered (a flag turned off) has no checkbox, so it can't stay picked.
  // A one-choice picker starts on that choice, never on a selection it can't ask for.
  const [picked, setPicked] = useState<readonly ConnectFeature[]>(() =>
    combos.length === 1 ? combos[0] : ORDER.filter((f) => required.includes(f) || (initial ?? combos[0] ?? []).includes(f)).filter((f) => offered.includes(f)),
  )
  if (combos.length === 0) return null
  // Changing one connection's access always shows what will be asked for, even with one choice.
  if (combos.length === 1 && !connectionId) {
    return (
      <a href={startHref(platform, [...hidden, ...combos[0].map((f): [string, string] => ['feature', f])])} className={`mt-3 w-full ${buttonClass('secondary')}`}>
        {title}
      </a>
    )
  }
  const key = (features: readonly ConnectFeature[]) => ORDER.filter((f) => features.includes(f)).join()
  const possible = combos.some((c) => key(c) === key(picked))
  const toggle = (feature: ConnectFeature, on: boolean) =>
    setPicked((now) => (on ? ORDER.filter((f) => f === feature || now.includes(f)) : now.filter((f) => f !== feature)))

  return (
    <details className="mt-3">
      <summary className={`w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden ${buttonClass('secondary')}`}>{title}</summary>
      <form action={`/api/auth/${platform}`} method="get" className="mt-3 space-y-4 rounded-3xl bg-zinc-50 p-4">
        {hidden.map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {/* Says the features came from this picker, so none ticked (before hydration) is refused, not the default. */}
        <input type="hidden" name="picked" value="1" />
        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium text-zinc-900">{t('accounts.pickerTitle')}</legend>
          {offered.map((feature) => (
            <label key={feature} className="flex items-start gap-3 text-sm">
              {required.includes(feature) ? (
                <>
                  {/* A disabled checkbox isn't submitted, so the feature goes in a hidden field. */}
                  <input type="hidden" name="feature" value={feature} />
                  <input type="checkbox" checked disabled className={CHECKBOX} />
                </>
              ) : (
                <input
                  type="checkbox"
                  name="feature"
                  value={feature}
                  checked={picked.includes(feature)}
                  onChange={(e) => toggle(feature, e.target.checked)}
                  className={CHECKBOX}
                />
              )}
              <span>
                <span className="font-medium text-zinc-900">{t(FEATURE_COPY[feature].label)}</span>
                {required.includes(feature) && <span className="text-zinc-500"> · {t('accounts.pickerAlwaysOn')}</span>}
                <span className="block text-zinc-600">{t(featureDetail(platform, feature))}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {!possible && (
          <p role="status" className="text-sm text-amber-800">
            {picked.length === 0 ? t('accounts.pickerNone') : t('accounts.pickerNotPossible', { platform: LABEL[platform] })}
          </p>
        )}
        <Button type="submit" disabled={!possible}>
          {t('accounts.pickerContinue', { platform: LABEL[platform] })}
        </Button>
      </form>
    </details>
  )
}

/** A picked feature other than viewing that the platform didn't grant. */
export const MISSING_FEATURE = {
  tiktok: 'accounts.postingOffTiktok',
  instagram: 'accounts.postingOffInstagram',
  facebook: 'accounts.postingOffFacebook',
  youtube: 'accounts.postingOffYoutube',
} as const satisfies Record<Platform, PlainKey>

export type ConnectionRow = Awaited<ReturnType<typeof listLiveConnections>>[number]

/** What the OAuth callback put in the URL when it sent the user back. */
/** `missing` and `on`: the picked features the platform left out, and those a reconnect turned on, comma-separated,
 *  kept as the strings they came as so the router keeps them in the URL. */
export type ConnectReturn = { platform?: Platform; connected?: string; error?: ConnectError; handle?: string; missing?: string; on?: string }

export function parseConnectReturn(search: Record<string, unknown>): ConnectReturn {
  const text = (key: string) => {
    const value = search[key]
    return typeof value === 'string' ? value : undefined
  }
  const platform = text('platform')
  const error = text('error')
  return {
    platform: platform && Object.hasOwn(LABEL, platform) ? (platform as Platform) : undefined,
    connected: text('connected'),
    error: CONNECT_ERRORS.find((e) => e === error),
    handle: text('handle'),
    missing: text('missing'),
    on: text('on'),
  }
}

/** "<Platform> didn't give glendy …, so it's off." for the picked features in `missing` (ConnectReturn), minus `except`;
 *  null when there are none. */
export function missingSentence(i18n: I18n, platform: Platform, missing: string | undefined, except: readonly ConnectFeature[] = []) {
  const features = featureLabels(i18n, missing, except)
  if (!features.length) return null
  return i18n.t('accounts.noticeMissing', { count: features.length, platform: LABEL[platform], features: listed(i18n, features) })
}

const featureLabels = (i18n: I18n, list: string | undefined, except: readonly ConnectFeature[] = []) =>
  (list?.split(',') ?? [])
    .filter((f): f is ConnectFeature => (CONNECT_FEATURES as readonly string[]).includes(f) && !except.includes(f as ConnectFeature))
    .map((f) => i18n.t(FEATURE_COPY[f].label))
const listed = (i18n: I18n, items: readonly string[]) =>
  items.length > 1 ? i18n.t('accounts.listEnd', { items: items.slice(0, -1).join(', '), last: items.at(-1)! }) : items[0]

/** The notice for what the OAuth callback reported, or null. */
export function connectNotice(i18n: I18n, platform: Platform, result: ConnectReturn): Notice | null {
  const { t } = i18n
  const label = LABEL[platform]
  const accounts = (list: string) => {
    const names = list.split(',').map((n) => (platform === 'facebook' ? n : `@${n}`))
    return { count: names.length, accounts: listed(i18n, names) }
  }
  // The platform left out something the person picked (the picker on): say so with the result.
  const left = missingSentence(i18n, platform, result.missing)
  if (left && result.connected !== undefined) return { tone: 'warn', text: `${t('accounts.noticeConnected', accounts(result.connected))} ${left}` }
  // A reconnect of an account the brand has: say what it turned on rather than "already connected".
  const on = featureLabels(i18n, result.on)
  if (on.length && result.error === 'already_connected') {
    const values = { count: on.length, features: listed(i18n, on) }
    const said = result.handle ? t('accounts.noticeOnFor', { ...values, account: accounts(result.handle).accounts }) : t('accounts.noticeOn', values)
    return { tone: left ? 'warn' : 'good', text: left ? `${said} ${left}` : said }
  }
  if (left && result.error === 'already_connected') return { tone: 'warn', text: `${left} ${t('accounts.noticeTryAgainAll')}` }
  if (result.connected !== undefined) {
    return { tone: 'good', text: t('accounts.noticeConnected', accounts(result.connected)) }
  }
  switch (result.error) {
    case undefined:
      return null
    case 'denied':
      return { tone: 'neutral', text: t('accounts.noticeDenied', { platform: label }) }
    case 'already_connected':
      return result.handle
        ? { tone: 'neutral', text: t('accounts.noticeAlready', accounts(result.handle)) }
        : { tone: 'neutral', text: t('accounts.noticeAlreadyThat') }
    case 'missing_scope':
      return { tone: 'bad', text: t(MISSING_SCOPE[platform]) }
    case 'no_accounts':
      return { tone: 'bad', text: t(NO_ACCOUNTS[platform]) }
    case 'expired':
      return { tone: 'bad', text: t('accounts.noticeExpired') }
    case 'platform_unavailable':
      return { tone: 'bad', text: t('accounts.noticeUnavailable', { platform: label }) }
    case 'rate_limited':
      return { tone: 'bad', text: t('accounts.noticeRateLimited') }
    case 'unknown':
      return { tone: 'bad', text: t('accounts.noticeUnknown', { platform: label }) }
  }
}

export type Notice = { tone: keyof typeof TONE; text: string }

export const TONE = {
  good: 'bg-emerald-50 text-emerald-800',
  neutral: 'bg-zinc-100 text-zinc-700',
  warn: 'bg-amber-50 text-amber-800',
  bad: 'bg-red-50 text-red-700',
}

export function ConnectCard({
  platform,
  brandId,
  returnTo,
  connections,
  result,
  combos,
  initial,
}: {
  platform: Platform
  brandId: string
  returnTo: ReturnTo
  connections: ConnectionRow[]
  result: ConnectReturn
  combos: readonly (readonly ConnectFeature[])[]
  initial: readonly ConnectFeature[] | null
}) {
  const i18n = useI18n()
  const { t, locale } = i18n
  const followers = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  const label = LABEL[platform]
  const notice = result.platform === platform ? connectNotice(i18n, platform, result) : null

  return (
    <section aria-label={label} className="rounded-2xl border border-zinc-200 p-4">
      <h2 className="text-sm font-semibold">{label}</h2>
      {connections.length > 0 && (
        <ul className="mt-3 space-y-2">
          {connections.map((c) => (
            <li key={c.id} className="flex items-center gap-3 text-sm">
              {c.avatarUrl ? (
                <img src={c.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-8 rounded-full bg-zinc-100" />
              ) : (
                <span className="size-8 rounded-full bg-zinc-100" />
              )}
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium"><bdi>{c.handle ? `@${c.handle}` : c.displayName}</bdi></span>
                {c.followerCount !== null && (
                  <span className="text-zinc-500"> · {t('accounts.followers', { count: c.followerCount, followers: followers.format(c.followerCount) })}</span>
                )}
              </span>
              <span className={c.status === 'active' ? 'text-emerald-700' : 'text-amber-700'}>
                {c.status === 'active' ? t('accounts.connected') : t('accounts.needsReconnect')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {notice && (
        <p role={notice.tone === 'bad' ? 'alert' : 'status'} className={`mt-3 rounded-lg px-3 py-2 text-sm ${TONE[notice.tone]}`}>
          {notice.text}
        </p>
      )}
      <ConnectPicker platform={platform} brandId={brandId} returnTo={returnTo} combos={combos} initial={initial} />
    </section>
  )
}
