// The auto replies page's pieces (docs/design/auto-replies.md).
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { siteConfig } from '#/lib/site'
import type { RepliesOverview } from '#/server/replies/overview'
import { retrySubscription } from '#/server/replies/functions'
import { connectNotice, TONE, type ConnectReturn, type Notice } from './connect-card'
import { Button, buttonClass, CARD } from './ui'

type Account = RepliesOverview['accounts'][number]

const nameOf = (a: Account) => (a.handle ? `@${a.handle}` : 'this account')

const PILL: Record<Account['replies'], { label: string; className: string }> = {
  on: { label: 'Replies on', className: 'bg-emerald-50 text-emerald-800' },
  pending: { label: 'Not confirmed', className: 'bg-amber-50 text-amber-800' },
  off: { label: 'Replies off', className: 'bg-zinc-100 text-zinc-700' },
  reconnect: { label: 'Needs reconnect', className: 'bg-amber-50 text-amber-800' },
}

/** The connect start route for an Instagram connection, back to /replies. */
const startUrl = (brandId: string, a: Account, features?: readonly string[]) =>
  `/api/auth/instagram?${new URLSearchParams([
    ['brand', brandId],
    ['return', 'replies'],
    ['connection', a.connectionId],
    ...(features ?? []).map((f) => ['feature', f]),
  ])}`

/** What the OAuth callback reported on /replies: whether replies came on for the account. */
export function repliesNotice(result: ConnectReturn, accounts: Account[]): Notice | null {
  if (result.platform !== 'instagram') return null
  const handle = result.connected ?? (result.error === 'already_connected' ? result.handle : undefined)
  if (handle === undefined) return connectNotice('instagram', result)
  const account = accounts.find((a) => a.handle === handle.split(',')[0])
  if (!account) return connectNotice('instagram', result)
  const name = nameOf(account)
  switch (account.replies) {
    case 'on':
      return { tone: 'good', text: `Replies are on for ${name}. ${siteConfig.name} is ready when the comments roll in.` }
    case 'pending':
      return { tone: 'neutral', text: `${name} is connected, but Instagram hasn't confirmed comment notifications yet. Try again below.` }
    case 'off':
      return account.askedForReplies
        ? { tone: 'bad', text: `Instagram didn't allow both comments and messages for ${name}, so replies stay off. Allow replies again and leave both on.` }
        : connectNotice('instagram', result)
    case 'reconnect':
      return { tone: 'bad', text: `Instagram took ${name}'s access back. Reconnect it to turn replies on.` }
    default: {
      const unknown: never = account.replies
      return unknown
    }
  }
}

export function RepliesAccount({ account, brandId }: { account: Account; brandId: string }) {
  const router = useRouter()
  const retry = useServerFn(retrySubscription)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const name = nameOf(account)
  const pill = PILL[account.replies]

  async function tryAgain() {
    setPending(true)
    setFailed(false)
    try {
      const result = await retry({ data: { brandId, connectionId: account.connectionId } })
      if (!result.ok || !result.confirmed) setFailed(true)
      await router.invalidate()
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <li aria-label={name} className={`flex flex-wrap items-center gap-3 p-4 ${CARD}`}>
      {account.avatarUrl ? (
        <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-10 rounded-full bg-zinc-100" />
      ) : (
        <span className="size-10 shrink-0 rounded-full bg-brand-100" />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {name}
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.className}`}>{pill.label}</span>
        </p>
        <p className="mt-0.5 text-sm text-zinc-600">
          {account.replies === 'on' && `${siteConfig.name} can answer comments on ${name}.`}
          {account.replies === 'pending' &&
            (failed
              ? `Instagram still didn't confirm comment notifications for ${name}. Try again in a minute.`
              : `Instagram hasn't confirmed comment notifications for ${name} yet.`)}
          {account.replies === 'off' &&
            (account.allowFeatures
              ? `${siteConfig.name} needs permission to answer comments on ${name}.`
              : `Instagram can't give ${siteConfig.name} comment replies with ${name}'s current access yet. Pick another mix on Posts, under Accounts, Change access.`)}
          {account.replies === 'reconnect' && `Instagram access ended. Reconnect ${name} and its replies pick up where they left off.`}
        </p>
      </div>
      {account.replies === 'pending' && (
        <Button variant="secondary" size="sm" className="w-auto!" onClick={tryAgain} disabled={pending}>
          {pending ? 'Trying…' : 'Try again'}
        </Button>
      )}
      {account.replies === 'off' && account.allowFeatures && (
        <a href={startUrl(brandId, account, account.allowFeatures)} className={buttonClass('primary', 'sm')}>
          Allow replies
        </a>
      )}
      {account.replies === 'reconnect' &&
        (account.reconnectable ? (
          <a href={startUrl(brandId, account)} className={buttonClass('primary', 'sm')}>
            Reconnect
          </a>
        ) : (
          // Its own selection can't be asked for any more: the person picks again under Accounts on /posts.
          <Link to="/posts" className={buttonClass('primary', 'sm')}>
            Choose access
          </Link>
        ))}
    </li>
  )
}

/** Meta's two conditions, shown as notes rather than errors. */
export function RepliesNotes() {
  return (
    <ul className="mt-6 space-y-1 text-sm text-zinc-500">
      <li>Instagram sends comments only for public professional accounts.</li>
      <li>
        For private replies, turn on “Allow access to messages” in the Instagram app: Settings, then Messages and story
        replies, then Message controls.
      </li>
    </ul>
  )
}

export function NoticeLine({ notice }: { notice: Notice }) {
  return (
    <p role={notice.tone === 'bad' ? 'alert' : 'status'} className={`mt-6 rounded-2xl px-4 py-3 text-sm ${TONE[notice.tone]}`}>
      {notice.text}
    </p>
  )
}
