// The accounts strip on /analytics and the sheet it opens: every connected account with its state, and
// connect, reconnect and disconnect (docs/design/connected-accounts.md).
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import type { AccountList } from '#/server/social/accounts'
import { disconnect } from '#/server/social/functions'
import type { Platform } from '#/server/social/types'
import { ADD, connectNotice, LABEL, MISSING_SCOPE, TONE, type ConnectReturn, type Notice } from './connect-card'
import { useBackdropClose } from './sheet'
import { Button, buttonClass } from './ui'
import { siteConfig } from '#/lib/site'

type Account = AccountList['accounts'][number]

const PLATFORMS: Platform[] = ['tiktok', 'instagram', 'facebook']
const LAST_TIKTOK =
  `TikTok is ${siteConfig.name}'s home base, so a brand keeps at least one TikTok account. Add another TikTok account first, then disconnect this one.`
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

const nameOf = (a: Account) => (a.handle ? `@${a.handle}` : (a.displayName ?? LABEL[a.platform]))
const startUrl = (platform: Platform, brandId: string, connectionId?: string) =>
  `/api/auth/${platform}?${new URLSearchParams({ brand: brandId, return: 'app', ...(connectionId ? { connection: connectionId } : {}) })}`

function ago(date: Date) {
  const minutes = Math.round((date.getTime() - Date.now()) / 60_000)
  if (minutes > -60) return relative.format(Math.min(minutes, 0), 'minute')
  if (minutes > -24 * 60) return relative.format(Math.round(minutes / 60), 'hour')
  return relative.format(Math.round(minutes / (24 * 60)), 'day')
}

export function AccountsStrip({ list, result }: { list: AccountList; result: ConnectReturn }) {
  const navigate = useNavigate()
  // The OAuth callback lands here with ?platform=…; show its result where the user started.
  const [open, setOpen] = useState(result.platform !== undefined)
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropClose = useBackdropClose()
  const attention = list.accounts.filter((a) => a.health !== 'ok').length

  useEffect(() => {
    const d = dialog.current
    if (open && !d?.open) d?.showModal()
  }, [open])

  function closed() {
    setOpen(false)
    if (result.platform) void navigate({ to: '/analytics', search: {}, replace: true })
  }

  return (
    <>
      <div className="mt-5 flex max-w-xl items-center gap-3 rounded-full border border-zinc-100 bg-white py-1.5 pr-1.5 pl-3 shadow-soft">
        <div className="flex -space-x-2" aria-hidden="true">
          {list.accounts.slice(0, 5).map((a) =>
            a.avatarUrl ? (
              <img key={a.connectionId} src={a.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-7 rounded-full border-2 border-white bg-zinc-100" />
            ) : (
              <span key={a.connectionId} className="size-7 rounded-full border-2 border-white bg-brand-100" />
            ),
          )}
        </div>
        <p className="min-w-0 flex-1 text-sm">
          {list.accounts.length === 1 ? '1 account' : `${list.accounts.length} accounts`}
          {attention > 0 && <span className="font-medium text-amber-800"> · {attention} need{attention === 1 ? 's' : ''} you</span>}
        </p>
        <Button variant="secondary" size="sm" className="w-auto!" onClick={() => setOpen(true)}>
          Manage accounts
        </Button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="accounts-title"
        onClose={closed}
        {...backdropClose}
        className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-md overflow-hidden bg-white p-0 shadow-xl backdrop:bg-zinc-900/35 sm:inset-y-2 sm:right-2 sm:h-[calc(100dvh-1rem)] sm:rounded-3xl"
      >
        {open && <Sheet list={list} result={result} onClose={() => dialog.current?.close()} />}
      </dialog>
    </>
  )
}

function Sheet({ list, result, onClose }: { list: AccountList; result: ConnectReturn; onClose: () => void }) {
  const [notice, setNotice] = useState<Notice | null>(result.platform ? connectNotice(result.platform, result) : null)
  const shown = PLATFORMS.filter((p) => list.platforms.includes(p) || list.accounts.some((a) => a.platform === p))

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-6">
      <div className="flex items-center justify-between">
        <h2 id="accounts-title" className="text-lg font-semibold">
          Connected accounts
        </h2>
        <button type="button" aria-label="Close" onClick={onClose} className="size-11 rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:size-9">
          ×
        </button>
      </div>
      {notice && (
        <p role={notice.tone === 'bad' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${TONE[notice.tone]}`}>
          {notice.text}
        </p>
      )}
      {shown.map((platform) => (
        <section key={platform} aria-label={`${LABEL[platform]} accounts`} className="space-y-3">
          <h3 className="text-sm font-semibold text-zinc-600">{LABEL[platform]}</h3>
          {platform === 'tiktok' && !list.accounts.some((a) => a.platform === 'tiktok') && (
            <p className="text-sm text-amber-800">{siteConfig.name} works best with TikTok. Connect one to get going.</p>
          )}
          <ul className="space-y-3">
            {list.accounts
              .filter((a) => a.platform === platform)
              .map((a) => (
                <AccountRow key={a.connectionId} account={a} brandId={list.brand.id} onNotice={setNotice} />
              ))}
          </ul>
          {list.platforms.includes(platform) && (
            <a
              href={startUrl(platform, list.brand.id)}
              className={`w-full ${buttonClass('secondary')}`}
            >
              {ADD[platform]}
            </a>
          )}
        </section>
      ))}
    </div>
  )
}

function Status({ account }: { account: Account }) {
  switch (account.health) {
    case 'needs_reconnect':
      return <span className="text-amber-800">{siteConfig.name} lost access. Reconnect to keep syncing.</span>
    case 'missing_scopes':
      return <span className="text-amber-800">{MISSING_SCOPE[account.platform]}</span>
    case 'ok':
      return account.lastSyncedAt ? (
        <span className="text-emerald-700" suppressHydrationWarning>
          ✓ Connected · Synced {ago(account.lastSyncedAt)}
        </span>
      ) : (
        <span className="text-zinc-600">Importing posts…</span>
      )
  }
}

function AccountRow({ account, brandId, onNotice }: { account: Account; brandId: string; onNotice: (n: Notice) => void }) {
  const router = useRouter()
  const run = useServerFn(disconnect)
  const [step, setStep] = useState<'idle' | 'confirm' | 'last_tiktok'>('idle')
  const [pending, setPending] = useState(false)
  const name = nameOf(account)

  async function confirm() {
    setPending(true)
    try {
      const result = await run({ data: { brandId, connectionId: account.connectionId } })
      if (!result.ok && result.error === 'last_tiktok') {
        setStep('last_tiktok')
        return
      }
      onNotice({ tone: 'neutral', text: `Disconnected ${name}.` })
      await router.invalidate()
    } catch {
      onNotice({ tone: 'bad', text: `Couldn't disconnect ${name}. Try again.` })
    } finally {
      setPending(false)
    }
  }

  return (
    <li aria-label={name} className="space-y-3">
      <div className="flex items-center gap-3 text-sm">
        {account.avatarUrl ? (
          <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-8 rounded-full bg-zinc-100" />
        ) : (
          <span className="size-8 shrink-0 rounded-full bg-brand-100" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {name}
            {account.followerCount !== null && <span className="font-normal text-zinc-500"> · {compact.format(account.followerCount)} followers</span>}
          </p>
          <p className="text-[13px]">
            <Status account={account} />
          </p>
        </div>
        {account.health !== 'ok' && (
          <a
            href={startUrl(account.platform, brandId, account.connectionId)}
            className={buttonClass('primary', 'sm')}
          >
            Reconnect
          </a>
        )}
        {step === 'idle' && (
          <button
            type="button"
            onClick={() => setStep(account.disconnect === 'last_tiktok' ? 'last_tiktok' : 'confirm')}
            className="text-[13px] text-zinc-600 underline hover:text-zinc-900"
          >
            Disconnect
          </button>
        )}
      </div>
      {step === 'confirm' && (
        <div className="space-y-3 rounded-xl border border-zinc-200 p-3">
          <p className="text-sm text-zinc-700">
            Disconnect {name}? {siteConfig.name} stops syncing it and its posts leave your analytics. They're tucked away if you ever reconnect.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" className="w-auto!" onClick={() => setStep('idle')} disabled={pending}>
              Keep it
            </Button>
            <Button type="button" variant="danger" size="sm" className="w-auto!" onClick={confirm} disabled={pending}>
              {pending ? 'Disconnecting…' : 'Disconnect'}
            </Button>
          </div>
        </div>
      )}
      {step === 'last_tiktok' && (
        <div className="space-y-3 rounded-xl border border-zinc-200 p-3">
          <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {LAST_TIKTOK}
          </p>
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" className="w-auto!" onClick={() => setStep('idle')}>
              Got it
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}
