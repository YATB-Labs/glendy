// The auto replies page's pieces (docs/design/auto-replies.md).
import { useSwitchFeature } from './access'
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { MAX_PUBLIC_REPLY_LENGTH, type ReplyFailure, type ReplySendState } from '#/lib/replies'
import type { ReplyActivity } from '#/server/replies/activity'
import type { RepliesOverview } from '#/server/replies/overview'
import { deleteReply, readReply, retrySubscription, writeReply } from '#/server/replies/functions'
import type { PublicReplyError } from '#/server/replies/public-reply'
import { connectNotice, missingSentence, TONE, type ConnectReturn, type Notice } from './connect-card'
import { Button, buttonClass, FormError, TEXTAREA } from './ui'

type Account = RepliesOverview['accounts'][number]

const nameOf = (t: I18n['t'], a: Account) => (a.handle ? `@${a.handle}` : t('replies.thisAccount'))

const PILL = {
  on: { label: 'replies.pillOn', className: 'bg-emerald-50 text-emerald-800' },
  pending: { label: 'replies.pillPending', className: 'bg-amber-50 text-amber-800' },
  off: { label: 'replies.pillOff', className: 'bg-zinc-100 text-zinc-700' },
  reconnect: { label: 'accounts.needsReconnect', className: 'bg-amber-50 text-amber-800' },
} as const satisfies Record<Account['replies'], { label: PlainKey; className: string }>

/** The connect start route for an Instagram connection, back to /replies. */
const startUrl = (brandId: string, a: Account, features?: readonly string[]) =>
  `/api/auth/instagram?${new URLSearchParams([
    ['brand', brandId],
    ['return', 'replies'],
    ['connection', a.connectionId],
    ...(features ?? []).map((f) => ['feature', f]),
  ])}`

/** What the OAuth callback reported on /replies: whether replies came on for the account. */
export function repliesNotice(i18n: I18n, result: ConnectReturn, accounts: Account[]): Notice | null {
  const { t } = i18n
  if (result.platform !== 'instagram') return null
  const handle = result.connected ?? (result.error === 'already_connected' ? result.handle : undefined)
  if (handle === undefined) return connectNotice(i18n, 'instagram', result)
  const account = accounts.find((a) => a.handle === handle.split(',')[0])
  if (!account) return connectNotice(i18n, 'instagram', result)
  const name = nameOf(t, account)
  // Something else the person picked that Instagram left out this time (replies have their own sentence).
  const left = missingSentence(i18n, 'instagram', result.missing, ['replies'])
  const also = left ? ` ${left}` : ''
  switch (account.replies) {
    case 'on':
      return { tone: left ? 'warn' : 'good', text: `${t('replies.noticeOn', { name })}${also}` }
    case 'pending':
      return { tone: left ? 'warn' : 'neutral', text: `${t('replies.noticePending', { name })}${also}` }
    case 'off':
      return account.askedForReplies
        ? { tone: 'bad', text: `${t('replies.noticeNotAllowed', { name })}${also}` }
        : connectNotice(i18n, 'instagram', result)
    case 'reconnect':
      return { tone: 'bad', text: t('replies.noticeRevoked', { name }) }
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
  const { t } = useI18n()
  const name = nameOf(t, account)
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
          <bdi>{name}</bdi>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${pill.className}`}>{t(pill.label)}</span>
        </h2>
        <p className="mt-0.5 text-sm text-zinc-600">
          {account.replies === 'on' && t('replies.accountOn', { name })}
          {account.replies === 'pending' &&
            t(failed ? 'replies.accountUnconfirmedRetry' : 'replies.accountUnconfirmed', { name })}
          {account.replies === 'off' &&
            t(account.access?.allow === 'local' ? 'replies.accountSwitchedOff' : account.allowFeatures ? 'replies.accountNeedsPermission' : 'replies.accountAccessUnavailable', { name })}
          {account.replies === 'reconnect' && t('replies.accountEnded', { name })}
          {(account.replies === 'off' || account.replies === 'reconnect') &&
            account.rules.length > 0 &&
            ` ${t('replies.accountRulesWait', { count: account.rules.length })}`}
        </p>
      </div>
      {account.replies === 'pending' && (
        <Button variant="secondary" size="sm" className="w-auto!" onClick={tryAgain} disabled={pending}>
          {t(pending ? 'replies.trying' : 'common.retry')}
        </Button>
      )}
      {account.replies === 'off' && account.access?.allow === 'local' ? (
        <TurnOnReplies account={account} brandId={brandId} />
      ) : (
        account.replies === 'off' &&
        account.allowFeatures && (
          <a href={startUrl(brandId, account, account.allowFeatures)} className={buttonClass('primary', 'sm')}>
            {t('replies.allowReplies')}
          </a>
        )
      )}
      {account.replies === 'reconnect' &&
        (account.reconnectable ? (
          <a href={startUrl(brandId, account)} className={buttonClass('primary', 'sm')}>
            {t('accounts.reconnect')}
          </a>
        ) : (
          // Its own selection can't be asked for any more: the person picks again under Accounts on /accounts.
          <Link to="/accounts" className={buttonClass('primary', 'sm')}>
            {t('replies.chooseAccess')}
          </Link>
        ))}
    </div>
  )
}

/** Replies Instagram still allows, switched off in glendy: on again without asking Meta. */
function TurnOnReplies({ account, brandId }: { account: Account; brandId: string }) {
  const { set, pending, error } = useSwitchFeature(brandId, account.connectionId, 'replies')
  const { t } = useI18n()
  return (
    <span className="flex flex-col items-end gap-1">
      <Button size="sm" className="w-auto!" onClick={() => set('replies', true)} disabled={pending !== null}>
        {t('replies.turnOnReplies')}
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
  const { t } = useI18n()
  return (
    <ul className="mt-6 space-y-1 text-sm text-zinc-500">
      <li>{t('replies.notePublic')}</li>
      <li>{t('replies.noteMessages')}</li>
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
  const { t } = useI18n()
  return (
    <nav aria-label={t('common.navReplies')} className="mt-6 flex gap-1">
      <Link to="/replies" className={tab(current === 'rules')} aria-current={current === 'rules' ? 'page' : undefined}>
        {t('replies.tabRules')}
      </Link>
      <Link to="/replies/activity" className={tab(current === 'activity')} aria-current={current === 'activity' ? 'page' : undefined}>
        {t('replies.tabActivity')}
      </Link>
    </nav>
  )
}

type ActivityEvent = ReplyActivity['events'][number]

type Outcome = { label: string; tone: 'good' | 'neutral' | 'bad'; detail?: string }

const FAILURE_COPY = {
  reconnect: 'replies.failureReconnect',
  rate_limited: 'replies.failureRateLimited',
  access_ended: 'replies.failureAccessEnded',
  failed: 'replies.failureFailed',
  uncertain: 'replies.failureUncertain',
  window_closed: 'replies.failureWindowClosed',
  already_replied: 'replies.failureAlreadyReplied',
  messages_closed: 'replies.failureMessagesClosed',
  waiting_limit: 'replies.failureWaitingLimit',
  waiting_provider_limit: 'replies.failureRateLimited',
  recovery_exhausted: 'replies.failureRecovery',
  sent_as_text: 'replies.failureSentAsText',
  deleted: 'replies.outcomeReplyDeleted',
} as const satisfies Record<ReplyFailure, PlainKey>

type SendKind = 'reply' | 'message' | 'link'
const SEND_COPY = {
  reply: {
    sent: 'replies.outcomeReplied',
    waiting: 'replies.outcomeReplyWaiting',
    sending: 'replies.outcomeReplySending',
    unconfirmed: 'replies.outcomeReplyUnconfirmed',
    notSent: 'replies.outcomeReplyNotSent',
  },
  message: {
    sent: 'replies.outcomeMessageSent',
    waiting: 'replies.outcomeMessageWaiting',
    sending: 'replies.outcomeMessageSending',
    unconfirmed: 'replies.outcomeMessageUnconfirmed',
    notSent: 'replies.outcomeMessageNotSent',
  },
  link: {
    sent: 'replies.outcomeLinkSent',
    waiting: 'replies.outcomeLinkWaiting',
    sending: 'replies.outcomeLinkSending',
    unconfirmed: 'replies.outcomeLinkUnconfirmed',
    notSent: 'replies.outcomeLinkNotSent',
  },
} as const satisfies Record<SendKind, Record<string, PlainKey>>

/** What one send came to, said plainly. Null when there was nothing to send. */
function sendOutcome(
  { t, locale }: I18n,
  kind: SendKind,
  state: ReplySendState | null,
  failure: ReplyFailure | null,
  waitUntil: Date | null = null,
): Outcome | null {
  const copy = SEND_COPY[kind]
  switch (state) {
    case null:
      return null
    case 'skipped':
      if (failure === 'deleted') return { label: t(FAILURE_COPY.deleted), tone: 'neutral' }
      return failure === 'sent_as_text' ? { label: t('replies.outcomeLinkAsText'), tone: 'good', detail: t(FAILURE_COPY.sent_as_text) } : null
    case 'sent':
      return { label: t(copy.sent), tone: 'good' }
    case 'none':
      if (failure === 'waiting_limit' || failure === 'waiting_provider_limit') {
        const time = waitUntil && new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(waitUntil)
        return { label: t(copy.waiting), tone: 'neutral', detail: `${t(FAILURE_COPY[failure])}${time ? ` ${t('replies.activitySendsAfter', { time })}` : ''}` }
      }
      return { label: t(copy.sending), tone: 'neutral' }
    case 'calling':
      return { label: t(copy.sending), tone: 'neutral' }
    case 'uncertain':
      return { label: t(copy.unconfirmed), tone: 'neutral', detail: t(FAILURE_COPY.uncertain) }
    case 'failed':
      return {
        label: t(copy.notSent),
        tone: 'bad',
        detail: t(kind === 'link' && failure === 'window_closed' ? 'replies.failureLinkWindowClosed' : FAILURE_COPY[failure ?? 'failed']),
      }
    default: {
      const unknown: never = state
      return unknown
    }
  }
}

const REPLY_ERROR = {
  ...FAILURE_COPY,
  not_found: 'replies.ruleActionFailed',
  replies_off: 'replies.errorRepliesOff',
  busy: 'replies.outcomeReplySending',
  no_reply: 'replies.outcomeReplyDeleted',
  old_reply_left: 'replies.replyOldLeft',
  unreadable: 'replies.ruleActionFailed',
} as const satisfies Record<PublicReplyError, PlainKey>

function ReplyActions({ eventId, hasReply, sending }: { eventId: string; hasReply: boolean; sending: boolean }) {
  const router = useRouter()
  const read = useServerFn(readReply)
  const write = useServerFn(writeReply)
  const remove = useServerFn(deleteReply)
  const [mode, setMode] = useState<'idle' | 'writing' | 'deleting'>('idle')
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { t } = useI18n()

  async function run<T extends { ok: true } | { ok: false; error: PublicReplyError }>(action: () => Promise<T>, done: (result: Extract<T, { ok: true }>) => unknown) {
    setPending(true)
    setError(null)
    try {
      const result = await action()
      if (result.ok) await done(result as Extract<T, { ok: true }>)
      else {
        setError(t(REPLY_ERROR[result.error]))
        if (result.error === 'old_reply_left' || result.error === 'uncertain') setMode('idle')
        await router.invalidate()
      }
    } catch {
      setError(t('replies.ruleActionFailed'))
    } finally {
      setPending(false)
    }
  }
  /** Deleted in the Instagram app: the form opens empty, and posting replaces nothing. */
  async function readText() {
    const reply = await read({ data: { eventId } })
    return !reply.ok && reply.error === 'no_reply' ? { ok: true as const, text: '' } : reply
  }
  const close = () => {
    setMode('idle')
    return router.invalidate()
  }

  // An open form stays while another change is running, so its text isn't lost.
  if (sending && mode === 'idle' && !error) return null
  return (
    <div className="space-y-2 pt-1">
      {mode === 'idle' && !sending && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="w-auto!"
            disabled={pending}
            onClick={() => {
              if (hasReply) return run(readText, (reply) => (setText(reply.text), setMode('writing')))
              setText('')
              setMode('writing')
            }}
          >
            {t(hasReply ? 'common.edit' : 'replies.replyWrite')}
          </Button>
          {hasReply && (
            <Button variant="secondary" size="sm" className="w-auto!" disabled={pending} onClick={() => setMode('deleting')}>
              {t('common.delete')}
            </Button>
          )}
        </div>
      )}
      {mode === 'writing' && (
        <form
          className="space-y-2 rounded-3xl border border-zinc-200 p-3"
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => write({ data: { eventId, text } }), close)
          }}
        >
          <textarea
            aria-label={t('replies.replyText')}
            dir="auto"
            autoFocus
            required
            rows={2}
            maxLength={MAX_PUBLIC_REPLY_LENGTH}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={TEXTAREA}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {hasReply && <span className="me-auto text-zinc-600">{t('replies.replyEditHint')}</span>}
            <Button type="button" variant="secondary" size="sm" className="w-auto!" disabled={pending} onClick={() => setMode('idle')}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" className="w-auto!" disabled={pending || !text.trim()}>
              {t('replies.replyWrite')}
            </Button>
          </div>
        </form>
      )}
      {mode === 'deleting' && (
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-3xl border border-zinc-200 p-3">
          <span className="me-auto text-zinc-700">{t('replies.replyConfirmDelete')}</span>
          <Button variant="secondary" size="sm" className="w-auto!" disabled={pending} onClick={() => setMode('idle')}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" size="sm" className="w-auto!" disabled={pending} onClick={() => run(() => remove({ data: { eventId } }), close)}>
            {t('common.delete')}
          </Button>
        </div>
      )}
      <FormError message={error} />
    </div>
  )
}

export function ActivityList({ events, filtered = false }: { events: ActivityEvent[]; filtered?: boolean }) {
  const i18n = useI18n()
  const { t, locale } = i18n
  const when = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  if (events.length === 0) {
    return (
      <p className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-600">
        {t(filtered ? 'replies.activityEmptyFiltered' : 'replies.activityEmpty')}
      </p>
    )
  }
  return (
    <ul aria-label={t('replies.activityLabel')} className="mt-6 divide-y divide-zinc-100">
      {events.map((e) => {
        const outcomes = [
          sendOutcome(i18n, 'reply', e.replyState, e.failureCode, e.replyWaitUntil),
          sendOutcome(i18n, 'message', e.dmState, e.dmFailureCode, e.dmWaitUntil),
          // Ask first: the link waits for the person to tap the button first.
          e.linkState === 'none' && !e.tappedAt
            ? ({ label: t('replies.activityWaitingTap'), tone: 'neutral', detail: t('replies.activityWaitingTapDetail') } satisfies Outcome)
            : sendOutcome(i18n, 'link', e.linkState, e.linkFailureCode, e.linkWaitUntil),
        ].filter((o) => o !== null)
        return (
          <li key={e.id} aria-label={e.commenterUsername != null ? t('replies.activityCommentBy', { name: e.commenterUsername }) : t('replies.activityCommentBySomeone')} className="space-y-1 py-3 text-sm">
            <p className="flex flex-wrap items-center gap-x-2 text-zinc-500">
              <span suppressHydrationWarning>{when.format(e.receivedAt)}</span>
              <span>
                · <bdi>{e.handle ? `@${e.handle}` : t('replies.instagramAccount')}</bdi> · {t(e.target === 'all_posts' ? 'replies.allPosts' : 'replies.onePost')}
              </span>
            </p>
            <p>
              <span className="font-medium">{e.commenterUsername ?? t('replies.activitySomeone')}</span> <span className="text-zinc-700">“{e.commentText}”</span>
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
            <ReplyActions eventId={e.id} hasReply={e.hasReply} sending={e.replyState === 'none' || e.replyState === 'calling'} />
          </li>
        )
      })}
    </ul>
  )
}
