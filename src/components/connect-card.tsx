import { CONNECT_ERRORS, type ConnectError, type ConnectFeature } from '#/lib/connect'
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
export const MISSING_SCOPE: Record<Platform, string> = {
  tiktok: `${siteConfig.name} needs to see your public videos. Connect again and leave 'Access your public videos' on.`,
  instagram: `${siteConfig.name} needs your profile and insights. Connect again and allow every permission Instagram asks for.`,
  facebook: `${siteConfig.name} needs your Page and its engagement. Connect again and allow every permission Facebook asks for.`,
}

const FEATURE_COPY: Record<ConnectFeature, { label: string; detail: string }> = {
  view: { label: 'View posts', detail: `Your profile, posts and analytics. Always on: it's how ${siteConfig.name} learns what works.` },
  publish: { label: 'Publish posts', detail: 'Post the videos and photos you upload here.' },
  replies: { label: 'Manage comments', detail: 'Auto-reply to comments with a reply and a private message.' },
}

/**
 * "+ Add an account", then the choice of what glendy may do before the platform's consent screen. A plain GET form to
 * the connect start route, so it works before hydration. View is always sent; posting starts on, replies off.
 */
export function ConnectPicker({
  platform,
  brandId,
  returnTo,
  features,
}: {
  platform: Platform
  brandId: string
  returnTo: ReturnTo
  features: readonly ConnectFeature[]
}) {
  return (
    <details className="mt-3">
      <summary className={`w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden ${buttonClass('secondary')}`}>
        {ADD[platform]}
      </summary>
      <form action={`/api/auth/${platform}`} method="get" className="mt-3 space-y-4 rounded-3xl bg-zinc-50 p-4">
        <input type="hidden" name="brand" value={brandId} />
        <input type="hidden" name="return" value={returnTo} />
        <input type="hidden" name="feature" value="view" />
        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium text-zinc-900">What can {siteConfig.name} do?</legend>
          {features.map((feature) => (
            <label key={feature} className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                name="feature"
                value={feature}
                defaultChecked={feature !== 'replies'}
                disabled={feature === 'view'}
                className="mt-0.5 size-4 shrink-0 accent-brand-600"
              />
              <span>
                <span className="font-medium text-zinc-900">{FEATURE_COPY[feature].label}</span>
                <span className="block text-zinc-600">{FEATURE_COPY[feature].detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Button type="submit">Continue to {LABEL[platform]}</Button>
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
export type ConnectReturn = { platform?: Platform; connected?: string; error?: ConnectError; handle?: string }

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
  }
}

/** The notice for what the OAuth callback reported, or null. */
export function connectNotice(platform: Platform, result: ConnectReturn): Notice | null {
  const label = LABEL[platform]
  const name = (list: string) => {
    const names = list.split(',').map((n) => (platform === 'facebook' ? n : `@${n}`))
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  }
  const plural = (list: string) => (list.includes(',') ? 'are' : 'is')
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
  bad: 'bg-red-50 text-red-700',
}

const followers = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

export function ConnectCard({
  platform,
  brandId,
  returnTo,
  connections,
  result,
  features,
}: {
  platform: Platform
  brandId: string
  returnTo: ReturnTo
  connections: ConnectionRow[]
  result: ConnectReturn
  features: readonly ConnectFeature[]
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
      <ConnectPicker platform={platform} brandId={brandId} returnTo={returnTo} features={features} />
    </section>
  )
}
