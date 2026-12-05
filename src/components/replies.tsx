// The auto replies page's pieces (docs/design/auto-replies.md).
import { useSwitchFeature } from './access'
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import type { ReplyFailure, ReplySendState } from '#/lib/replies'
import { siteConfig } from '#/lib/site'
import type { ReplyActivity } from '#/server/replies/activity'
import type { RepliesOverview } from '#/server/replies/overview'
import { retrySubscription } from '#/server/replies/functions'
import { connectNotice, missingSentence, TONE, type ConnectReturn, type Notice } from './connect-card'
import { Button, buttonClass } from './ui'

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
  // Something else the person picked that Instagram left out this time (replies have their own sentence).
  const left = missingSentence('instagram', result.missing, ['replies'])
  const also = left ? ` ${left}` : ''
  switch (account.replies) {
    case 'on':
      return { tone: left ? 'warn' : 'good', text: `Replies are on for ${name}. ${siteConfig.name} is ready when the comments roll in.${also}` }
    case 'pending':
      return { tone: left ? 'warn' : 'neutral', text: `${name} is connected, but Instagram hasn't confirmed comment notifications yet. Try again below.${also}` }
    case 'off':
      return account.askedForReplies
        ? { tone: 'bad', text: `Instagram didn't allow both comments and messages for ${name}, so replies stay off. Allow replies again and leave both on.${also}` }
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
    <div className="flex flex-wrap items-center gap-3">
      {account.avatarUrl ? (
        <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-10 rounded-full bg-zinc-100" />
      ) : (
        <span className="size-10 shrink-0 rounded-full bg-brand-100" />
      )}
      <div className="min-w-0 flex-1">
        <h2 className="flex flex-wrap items-center gap-2 font-medium">
          {name}
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.className}`}>{pill.label}</span>
        </h2>
        <p className="mt-0.5 text-sm text-zinc-600">
          {account.replies === 'on' && `${siteConfig.name} can answer comments on ${name}.`}
          {account.replies === 'pending' &&
            (failed
              ? `Instagram still didn't confirm comment notifications for ${name}. Try again in a minute.`
              : `Instagram hasn't confirmed comment notifications for ${name} yet.`)}
          {account.replies === 'off' &&
            (account.access?.allow === 'local'
              ? `Replies are switched off for ${name}.`
              : account.allowFeatures
              ? `${siteConfig.name} needs permission to answer comments on ${name}.`
              : `Instagram can't give ${siteConfig.name} comment replies with ${name}'s current access yet. Change its switches on Posts, under Accounts.`)}
          {account.replies === 'reconnect' && `Instagram access ended. Reconnect ${name} and its replies pick up where they left off.`}
          {(account.replies === 'off' || account.replies === 'reconnect') &&
            account.rules.length > 0 &&
            ` Its ${account.rules.length === 1 ? 'rule waits' : `${account.rules.length} rules wait`} until replies are on.`}
        </p>
      </div>
      {account.replies === 'pending' && (
        <Button variant="secondary" size="sm" className="w-auto!" onClick={tryAgain} disabled={pending}>
          {pending ? 'Trying…' : 'Try again'}
        </Button>
      )}
      {account.replies === 'off' && account.access?.allow === 'local' ? (
        <TurnOnReplies account={account} brandId={brandId} />
      ) : (
        account.replies === 'off' &&
        account.allowFeatures && (
          <a href={startUrl(brandId, account, account.allowFeatures)} className={buttonClass('primary', 'sm')}>
            Allow replies
          </a>
        )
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
    </div>
  )
}

/** Replies Instagram still allows, switched off in glendy: on again without asking Meta. */
function TurnOnReplies({ account, brandId }: { account: Account; brandId: string }) {
  const { set, pending, error } = useSwitchFeature(brandId, account.connectionId, 'replies')
  return (
    <span className="flex flex-col items-end gap-1">
      <Button size="sm" className="w-auto!" onClick={() => set('replies', true)} disabled={pending !== null}>
        Turn on replies
      </Button>
      {error && (
        <span role="alert" className="text-xs text-amber-800">
          {error}
        </span>
      )}
    </span>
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

/** Rules and Activity, as two pages. */
export function RepliesTabs({ current }: { current: 'rules' | 'activity' }) {
  const tab = (active: boolean) =>
    `rounded-full px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 ${active ? 'bg-brand-50 text-brand-700' : 'text-zinc-600 hover:bg-zinc-50'}`
  return (
    <nav aria-label="Auto replies" className="mt-6 flex gap-1">
      <Link to="/replies" className={tab(current === 'rules')} aria-current={current === 'rules' ? 'page' : undefined}>
        Rules
      </Link>
      <Link to="/replies/activity" className={tab(current === 'activity')} aria-current={current === 'activity' ? 'page' : undefined}>
        Activity
      </Link>
    </nav>
  )
}

type ActivityEvent = ReplyActivity['events'][number]

type Outcome = { label: string; tone: 'good' | 'neutral' | 'bad'; detail?: string }

const FAILURE_COPY: Record<ReplyFailure, string> = {
  reconnect: 'Instagram access ended. Reconnect the account.',
  rate_limited: 'Instagram said too many for now.',
  access_ended: 'The rule or the account stopped before it went out.',
  failed: 'Instagram refused it.',
  uncertain: "We couldn't confirm it. Check on Instagram.",
  window_closed: 'Instagram allows a private reply only within 7 days of the comment.',
  already_replied: 'Another app already answered this comment in private.',
  messages_closed: 'The account doesn’t allow access to messages. Turn it on in the Instagram app.',
  waiting_limit: `${siteConfig.name}'s hourly cap for this account is full.`,
  waiting_provider_limit: 'Instagram said too many for now.',
  recovery_exhausted: `${siteConfig.name} couldn't get to it in time.`,
  sent_as_text: 'Instagram didn’t allow the button, so the link went out as text in the first message.',
}
const at = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' })

/** What one send came to, said plainly. Null when there was nothing to send. */
function sendOutcome(
  kind: 'reply' | 'message' | 'link',
  state: ReplySendState | null,
  failure: ReplyFailure | null,
  waitUntil: Date | null = null,
): Outcome | null {
  const noun = kind === 'reply' ? 'Reply' : kind === 'message' ? 'Message' : 'Link'
  switch (state) {
    case null:
      return null
    case 'skipped':
      return failure === 'sent_as_text' ? { label: 'Link sent as text', tone: 'good', detail: FAILURE_COPY.sent_as_text } : null
    case 'sent':
      return { label: kind === 'reply' ? 'Replied' : `${noun} sent`, tone: 'good' }
    case 'none':
      if ((failure === 'waiting_limit' || failure === 'waiting_provider_limit') && waitUntil) {
        return { label: `${noun} waiting`, tone: 'neutral', detail: `${FAILURE_COPY[failure]} Sends at ${at.format(waitUntil)}.` }
      }
      return { label: `${noun} sending…`, tone: 'neutral' }
    case 'calling':
      return { label: `${noun} sending…`, tone: 'neutral' }
    case 'uncertain':
      return { label: `${noun} not confirmed`, tone: 'neutral', detail: FAILURE_COPY.uncertain }
    case 'failed':
      return {
        label: `${noun} not sent`,
        tone: 'bad',
        detail: kind === 'link' && failure === 'window_closed' ? 'Instagram allows the link only within 24 hours of the tap.' : FAILURE_COPY[failure ?? 'failed'],
      }
    default: {
      const unknown: never = state
      return unknown
    }
  }
}

const when = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function ActivityList({ events, filtered = false }: { events: ActivityEvent[]; filtered?: boolean }) {
  if (events.length === 0) {
    return (
      <p className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-600">
        {filtered ? 'Nothing matches these filters.' : 'Nothing yet. Comments that match a rule show up here.'}
      </p>
    )
  }
  return (
    <ul aria-label="Activity" className="mt-6 divide-y divide-zinc-100">
      {events.map((e) => {
        const outcomes = [
          sendOutcome('reply', e.replyState, e.failureCode, e.waitUntil),
          sendOutcome('message', e.dmState, e.dmFailureCode, e.waitUntil),
          // Ask first: the link waits for the person to tap the button first.
          e.linkState === 'none' && !e.tappedAt
            ? ({ label: 'Waiting for a tap', tone: 'neutral', detail: 'The link goes out when they tap the button.' } satisfies Outcome)
            : sendOutcome('link', e.linkState, e.linkFailureCode, e.waitUntil),
        ].filter((o) => o !== null)
        return (
          <li key={e.id} aria-label={`Comment by ${e.commenterUsername ?? 'someone'}`} className="space-y-1 py-3 text-sm">
            <p className="flex flex-wrap items-center gap-x-2 text-zinc-500">
              <span suppressHydrationWarning>{when.format(e.receivedAt)}</span>
              <span>
                · {e.handle ? `@${e.handle}` : 'Instagram account'} · {e.target === 'all_posts' ? 'All posts' : 'One post'}
              </span>
            </p>
            <p>
              <span className="font-medium">{e.commenterUsername ?? 'Someone'}</span> <span className="text-zinc-700">“{e.commentText}”</span>
            </p>
            {outcomes.map((o) => (
              <p key={o.label} className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[o.tone]}`}>{o.label}</span>
                {o.detail && (
                  <span suppressHydrationWarning className="text-zinc-600">
                    {o.detail}
                  </span>
                )}
              </p>
            ))}
          </li>
        )
      })}
    </ul>
  )
}
