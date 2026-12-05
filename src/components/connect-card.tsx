import { useState } from 'react'
import { CONNECT_ERRORS, CONNECT_FEATURES, type ConnectError, type ConnectFeature } from '#/lib/connect'
import type { ReturnTo, listLiveConnections } from '#/server/social/connections'
import type { Platform } from '#/server/social/types'
import { Button, buttonClass } from './ui'
import { siteConfig } from '#/lib/site'

export const LABEL: Record<Platform, string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }
export const ADD: Record<Platform, string> = {
  tiktok: '+ Add a TikTok account',
  instagram: '+ Add an Instagram account',
  facebook: '+ Add a Facebook Page',
}
const NO_ACCOUNTS: Record<Platform, string> = {
  tiktok: "TikTok didn't share an account. Try again.",
  instagram:
    "No Instagram account was shared. Connect again and pick your account. Only Creator or Business accounts show up; switch in Instagram under Settings → Account type and tools.",
  facebook: 'No Facebook Page was shared. Connect again and pick at least one Page.',
}
/** The connect was refused: the grant doesn't say which account it is. */
export const MISSING_SCOPE: Record<Platform, string> = {
  tiktok: `${siteConfig.name} needs your basic TikTok profile to know which account this is. Connect again and leave it on.`,
  instagram: `${siteConfig.name} needs your basic Instagram profile to know which account this is. Connect again and leave it on.`,
  facebook: `${siteConfig.name} needs to see which Pages you share. Connect again and leave that permission on.`,
}

/** Viewing was picked but not granted. */
export const MISSING_VIEW: Record<Platform, string> = {
  tiktok: `Viewing posts is off: TikTok didn't allow it. Reconnect and allow it to see your analytics.`,
  instagram: `Viewing posts is off: Instagram didn't allow it. Reconnect and allow it to see your analytics.`,
  facebook: `Viewing posts is off: Facebook didn't allow it. Reconnect and allow it to see your analytics.`,
}

export const FEATURE_COPY: Record<ConnectFeature, { label: string; detail: string }> = {
  view: { label: 'View posts', detail: 'Your profile, posts and analytics.' },
  publish: { label: 'Publish posts', detail: 'Post the videos and photos you upload here.' },
  replies: { label: 'Manage comments', detail: 'Auto-reply to comments with a reply and a private message.' },
}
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
  summary = ADD[platform],
}: {
  platform: Platform
  brandId: string
  returnTo: ReturnTo
  combos: readonly (readonly ConnectFeature[])[]
  initial: readonly ConnectFeature[] | null
  connectionId?: string
  summary?: string
}) {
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
        {summary}
      </a>
    )
  }
  const key = (features: readonly ConnectFeature[]) => ORDER.filter((f) => features.includes(f)).join()
  const possible = combos.some((c) => key(c) === key(picked))
  const toggle = (feature: ConnectFeature, on: boolean) =>
    setPicked((now) => (on ? ORDER.filter((f) => f === feature || now.includes(f)) : now.filter((f) => f !== feature)))

  return (
    <details className="mt-3">
      <summary className={`w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden ${buttonClass('secondary')}`}>{summary}</summary>
      <form action={`/api/auth/${platform}`} method="get" className="mt-3 space-y-4 rounded-3xl bg-zinc-50 p-4">
        {hidden.map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        {/* Says the features came from this picker, so none ticked (before hydration) is refused, not the default. */}
        <input type="hidden" name="picked" value="1" />
        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium text-zinc-900">What can {siteConfig.name} do?</legend>
          {offered.map((feature) => (
            <label key={feature} className="flex items-start gap-3 text-sm">
              {required.includes(feature) ? (
                <>
                  {/* A disabled checkbox isn't submitted, so the feature goes in a hidden field. */}
                  <input type="hidden" name="feature" value={feature} />
                  <input type="checkbox" checked disabled className="mt-0.5 size-4 shrink-0 accent-brand-600" />
                </>
              ) : (
                <input
                  type="checkbox"
                  name="feature"
                  value={feature}
                  checked={picked.includes(feature)}
                  onChange={(e) => toggle(feature, e.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-brand-600"
                />
              )}
              <span>
                <span className="font-medium text-zinc-900">{FEATURE_COPY[feature].label}</span>
                {required.includes(feature) && <span className="text-zinc-500"> · Always on</span>}
                <span className="block text-zinc-600">{FEATURE_COPY[feature].detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {!possible && (
          <p role="status" className="text-sm text-amber-800">
            {picked.length === 0
              ? 'Pick at least one.'
              : `${LABEL[platform]} can't give ${siteConfig.name} that mix yet. Add or drop one.`}
          </p>
        )}
        <Button type="submit" disabled={!possible}>
          Continue to {LABEL[platform]}
        </Button>
      </form>
    </details>
  )
}

/** A picked feature other than viewing that the platform didn't grant. */
export const MISSING_FEATURE: Record<Platform, string> = {
  tiktok: `Posting is off: TikTok didn't allow it. Reconnect and leave posting on to publish from ${siteConfig.name}.`,
  instagram: `Posting is off: Instagram didn't allow it. Reconnect and allow publishing to post from ${siteConfig.name}.`,
  facebook: `Posting is off: Facebook didn't allow it. Reconnect and allow publishing to post from ${siteConfig.name}.`,
}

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
export function missingSentence(platform: Platform, missing: string | undefined, except: readonly ConnectFeature[] = []) {
  const features = featureLabels(missing, except)
  if (!features.length) return null
  return `${LABEL[platform]} didn't give ${siteConfig.name} ${listed(features)}, so ${features.length > 1 ? "they're" : "it's"} off.`
}

const featureLabels = (list: string | undefined, except: readonly ConnectFeature[] = []) =>
  (list?.split(',') ?? [])
    .filter((f): f is ConnectFeature => (CONNECT_FEATURES as readonly string[]).includes(f) && !except.includes(f as ConnectFeature))
    .map((f) => FEATURE_COPY[f].label)
const listed = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0])

/** The notice for what the OAuth callback reported, or null. */
export function connectNotice(platform: Platform, result: ConnectReturn): Notice | null {
  const label = LABEL[platform]
  const name = (list: string) => {
    const names = list.split(',').map((n) => (platform === 'facebook' ? n : `@${n}`))
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  }
  const plural = (list: string) => (list.includes(',') ? 'are' : 'is')
  // The platform left out something the person picked (the picker on): say so with the result.
  const left = missingSentence(platform, result.missing)
  if (left && result.connected !== undefined) return { tone: 'warn', text: `${name(result.connected)} ${plural(result.connected)} connected. ${left}` }
  // A reconnect of an account the brand has: say what it turned on rather than "already connected".
  const on = featureLabels(result.on)
  if (on.length && result.error === 'already_connected') {
    const who = result.handle ? ` for ${name(result.handle)}` : ''
    return { tone: left ? 'warn' : 'good', text: `${listed(on)} ${on.length > 1 ? 'are' : 'is'} on${who}.${left ? ` ${left}` : ''}` }
  }
  if (left && result.error === 'already_connected') return { tone: 'warn', text: `${left} Try again and keep everything it lists switched on.` }
  if (result.connected !== undefined) {
    return { tone: 'good', text: `${name(result.connected)} ${plural(result.connected)} connected.` }
  }
  switch (result.error) {
    case undefined:
      return null
    case 'denied':
      return { tone: 'neutral', text: `No problem. You can connect ${label} anytime.` }
    case 'already_connected':
      return result.handle
        ? { tone: 'neutral', text: `${name(result.handle)} ${plural(result.handle)} already connected to this brand.` }
        : { tone: 'neutral', text: 'That account is already connected to this brand.' }
    case 'missing_scope':
      return { tone: 'bad', text: MISSING_SCOPE[platform] }
    case 'no_accounts':
      return { tone: 'bad', text: NO_ACCOUNTS[platform] }
    case 'expired':
      return { tone: 'bad', text: 'That connection attempt expired. Try again.' }
    case 'platform_unavailable':
      return { tone: 'bad', text: `${label} isn't responding right now. Try again in a minute.` }
    case 'rate_limited':
      return { tone: 'bad', text: 'Too many attempts. Wait a minute and try again.' }
    case 'unknown':
      return { tone: 'bad', text: `${label} didn't finish connecting. Try again, or contact us if it keeps happening.` }
  }
}

export type Notice = { tone: keyof typeof TONE; text: string }

export const TONE = {
  good: 'bg-emerald-50 text-emerald-800',
  neutral: 'bg-zinc-100 text-zinc-700',
  warn: 'bg-amber-50 text-amber-800',
  bad: 'bg-red-50 text-red-700',
}

const followers = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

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
  const label = LABEL[platform]
  const notice = result.platform === platform ? connectNotice(platform, result) : null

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
                <span className="font-medium">{c.handle ? `@${c.handle}` : c.displayName}</span>
                {c.followerCount !== null && (
                  <span className="text-zinc-500"> · {followers.format(c.followerCount)} followers</span>
                )}
              </span>
              <span className={c.status === 'active' ? 'text-emerald-700' : 'text-amber-700'}>
                {c.status === 'active' ? '✓ Connected' : 'Needs reconnect'}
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
