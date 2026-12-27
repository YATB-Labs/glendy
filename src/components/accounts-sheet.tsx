// The connected-accounts header button and management sheet (on /posts and /calendar): every connected account with its state,
// and connect, reconnect and disconnect (docs/design/connected-accounts.md).
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { AccountList } from '#/server/social/accounts'
import { disconnect } from '#/server/social/functions'
import type { Platform } from '#/server/social/types'
import { ConnectPicker, connectNotice, LABEL, MISSING_FEATURE, MISSING_VIEW, TONE, type ConnectReturn, type Notice } from './connect-card'
import { AccessList } from './access'
import { useBackdropClose } from './sheet'
import { Button, buttonClass } from './ui'

type Account = AccountList['accounts'][number]

const PLATFORMS: Platform[] = ['tiktok', 'instagram', 'facebook']

const nameOf = (a: Account) => (a.handle ? `@${a.handle}` : (a.displayName ?? LABEL[a.platform]))
const startUrl = (platform: Platform, brandId: string, connectionId?: string) =>
  `/api/auth/${platform}?${new URLSearchParams({ brand: brandId, return: 'app', ...(connectionId ? { connection: connectionId } : {}) })}`

/** `now` is the loader's instant, so the server HTML and the hydrating client format the same relative time. */
export function ago(date: Date, locale: string, now: number) {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const minutes = Math.round((date.getTime() - now) / 60_000)
  if (minutes > -60) return relative.format(Math.min(minutes, 0), 'minute')
  if (minutes > -24 * 60) return relative.format(Math.round(minutes / 60), 'hour')
  return relative.format(Math.round(minutes / (24 * 60)), 'day')
}

export function AccountsHeaderButton({ list, onClick }: { list: AccountList; onClick: () => void }) {
  const attention = list.accounts.filter((a) => a.health !== 'ok').length
  const hasAccounts = list.accounts.length > 0
  const { t } = useI18n()
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-zinc-200 bg-white text-sm font-medium text-zinc-900 shadow-soft transition-colors hover:border-zinc-300 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${
        hasAccounts ? 'px-3 py-1.5' : 'px-4'
      }`}
    >
      {hasAccounts && (
        <span className="flex -space-x-1.5" aria-hidden="true">
          {list.accounts.slice(0, 4).map((a) =>
            a.avatarUrl ? (
              <img
                key={a.connectionId}
                src={a.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="size-6 rounded-full bg-zinc-100 object-cover ring-2 ring-white"
              />
            ) : (
              <span key={a.connectionId} className="size-6 rounded-full bg-brand-100 ring-2 ring-white" />
            ),
          )}
        </span>
      )}
      <span>{t('accounts.sheetButton')}</span>
      {attention > 0 ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
          <span className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
          {attention}
        </span>
      ) : (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-3.5 text-zinc-400" aria-hidden="true">
          <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  )
}

export function AccountsSheet({
  open,
  onOpenChange,
  list,
  result,
  now,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  list: AccountList
  result: ConnectReturn
  now: number
}) {
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropClose = useBackdropClose()

  useEffect(() => {
    const d = dialog.current
    if (open && !d?.open) d?.showModal()
    if (!open && d?.open) d.close()
  }, [open])

  function closed() {
    onOpenChange(false)
    // Drops the connect result from the URL, on whichever page the sheet is.
    if (result.platform) void navigate({ to: '.', search: {}, replace: true })
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="accounts-title"
      onClose={closed}
      {...backdropClose}
      className="fixed inset-y-0 end-0 start-auto m-0 h-dvh max-h-none w-full max-w-md overflow-hidden bg-white p-0 shadow-xl backdrop:bg-zinc-900/35 sm:inset-y-2 sm:end-2 sm:h-[calc(100dvh-1rem)] sm:rounded-3xl"
    >
      {open && <Sheet list={list} result={result} now={now} onClose={() => dialog.current?.close()} />}
    </dialog>
  )
}

function Sheet({ list, result, now, onClose }: { list: AccountList; result: ConnectReturn; now: number; onClose: () => void }) {
  const i18n = useI18n()
  const { t } = i18n
  const [notice, setNotice] = useState<Notice | null>(result.platform ? connectNotice(i18n, result.platform, result) : null)
  const shown = PLATFORMS.filter((p) => list.platforms.includes(p) || list.accounts.some((a) => a.platform === p))

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-6">
      <div className="flex items-center justify-between">
        <h2 id="accounts-title" className="text-lg font-semibold">
          {t('accounts.sheetTitle')}
        </h2>
        <button type="button" aria-label={t('common.close')} onClick={onClose} className="size-11 rounded-full text-xl text-zinc-500 transition-colors hover:bg-zinc-100 sm:size-9">
          ×
        </button>
      </div>
      {notice && (
        <p role={notice.tone === 'bad' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${TONE[notice.tone]}`}>
          {notice.text}
        </p>
      )}
      {shown.map((platform) => (
        <section key={platform} aria-label={t('accounts.sheetPlatformLabel', { platform: LABEL[platform] })} className="space-y-3">
          <h3 className="text-sm font-semibold text-zinc-600">{LABEL[platform]}</h3>
          <ul className="space-y-3">
            {list.accounts
              .filter((a) => a.platform === platform)
              .map((a) => (
                <AccountRow
                  key={a.connectionId}
                  account={a}
                  brandId={list.brand.id}
                  combos={list.options.find((o) => o.platform === platform)?.combos ?? []}
                  now={now}
                  onNotice={setNotice}
                />
              ))}
          </ul>
          {list.options
            .filter((o) => o.platform === platform)
            .map((o) => (
              <ConnectPicker key={platform} platform={platform} brandId={list.brand.id} returnTo="app" combos={o.combos} initial={o.initial} />
            ))}
        </section>
      ))}
    </div>
  )
}

function Status({ account, now }: { account: Account; now: number }) {
  const { t, locale } = useI18n()
  switch (account.health) {
    case 'needs_reconnect':
      return <span className="text-amber-800">{t('accounts.sheetLostAccess')}</span>
    case 'missing_scopes':
      return (
        <span className="text-amber-800">
          {t(account.missingFeatures.includes('view') ? MISSING_VIEW[account.platform] : MISSING_FEATURE[account.platform])}
        </span>
      )
    case 'ok':
      return account.lastSyncedAt ? (
        <span className="text-emerald-700">{t('accounts.sheetSynced', { time: ago(account.lastSyncedAt, locale, now) })}</span>
      ) : (
        <span className="text-zinc-600">{t('accounts.sheetImporting')}</span>
      )
    default: {
      const _exhaustive: never = account.health
      return _exhaustive
    }
  }
}

function AccountRow({
  account,
  brandId,
  combos,
  now,
  onNotice,
}: {
  account: Account
  brandId: string
  combos: AccountList['options'][number]['combos']
  now: number
  onNotice: (n: Notice) => void
}) {
  const router = useRouter()
  const run = useServerFn(disconnect)
  const [step, setStep] = useState<'idle' | 'confirm'>('idle')
  const [pending, setPending] = useState(false)
  const name = nameOf(account)
  const { t, locale } = useI18n()
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })

  async function confirm() {
    setPending(true)
    try {
      await run({ data: { brandId, connectionId: account.connectionId } })
      onNotice({ tone: 'neutral', text: t('accounts.sheetDisconnected', { account: name }) })
      await router.invalidate()
    } catch {
      onNotice({ tone: 'bad', text: t('accounts.sheetDisconnectFailed', { account: name }) })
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
            <bdi>{name}</bdi>
            {account.followerCount !== null && <span className="font-normal text-zinc-500"> · {t('accounts.followers', { count: account.followerCount, followers: compact.format(account.followerCount) })}</span>}
          </p>
          <p className="text-[13px]">
            <Status account={account} now={now} />
          </p>
        </div>
        {account.health !== 'ok' && account.reconnectable && (
          <a
            href={startUrl(account.platform, brandId, account.connectionId)}
            className={buttonClass('primary', 'sm')}
          >
            {t('accounts.reconnect')}
          </a>
        )}
        {step === 'idle' && (
          <button
            type="button"
            onClick={() => setStep('confirm')}
            className="text-[13px] text-zinc-600 underline hover:text-zinc-900"
          >
            {t('accounts.disconnect')}
          </button>
        )}
      </div>
      {account.access?.length ? (
        <AccessList platform={account.platform} brandId={brandId} connectionId={account.connectionId} access={account.access} />
      ) : null}
      {((!account.access?.length && combos.length > 1) || !account.reconnectable) && (
        // Changing what glendy may do reconnects asking for exactly the new selection, which then decides what is on.
        <ConnectPicker
          platform={account.platform}
          brandId={brandId}
          returnTo="app"
          combos={combos}
          initial={account.features}
          connectionId={account.connectionId}
          summary={t(account.reconnectable ? 'accounts.sheetChangeAccess' : 'accounts.sheetChooseAccess')}
        />
      )}
      {step === 'confirm' && (
        <div className="space-y-3 rounded-xl border border-zinc-200 p-3">
          <p className="text-sm text-zinc-700">
            {t('accounts.sheetConfirm', { account: name })}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" className="w-auto!" onClick={() => setStep('idle')} disabled={pending}>
              {t('accounts.sheetKeep')}
            </Button>
            <Button type="button" variant="danger" size="sm" className="w-auto!" onClick={confirm} disabled={pending}>
              {t(pending ? 'accounts.disconnecting' : 'accounts.disconnect')}
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}
