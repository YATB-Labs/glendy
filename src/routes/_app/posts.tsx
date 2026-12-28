import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useId, useRef, useState, type ReactNode } from 'react'
import { AllowButton } from '#/components/access'
import { HandoffSheet, useGlendyAgentEnabled } from '#/components/agent-handoff'
import { AccountsHeaderButton, AccountsSheet } from '#/components/accounts-sheet'
import { BLOCK_SHORT_KEY, Cover, SlidesMark } from '#/components/carousel'
import { parseConnectReturn } from '#/components/connect-card'
import { FromThisVideo, useFromThisVideo } from '#/components/from-this-video'
import { GlendyMark } from '#/components/glendy-mark'
import { PlatformBadge } from '#/components/platform-badge'
import { Dialog } from '#/components/sheet'
import { CARD, Button, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { ago } from '#/lib/format'
import { getBrandOverview } from '#/server/analytics/functions'
import type { BrandOverview } from '#/server/analytics/overview'
import type { AccountList } from '#/server/social/accounts'
import { getAccounts } from '#/server/social/functions'
import { pollPostSyncs, refreshPosts } from '#/server/sync/functions'

export const Route = createFileRoute('/_app/posts')({
  validateSearch: parseConnectReturn,
  loader: async () => {
    const [overview, accounts] = await Promise.all([getBrandOverview(), getAccounts({ data: {} })])
    // One instant for every relative time on this document, so hydration matches the server HTML.
    return { ...overview, accountList: accounts, renderedAt: Date.now() }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navPosts') }] }),
  component: AppHome,
})

type Account = BrandOverview['accounts'][number]
type Post = Account['posts'][number]

const PLATFORM: Record<Account['platform'], string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' }
const compactFormat = (locale: string) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })

type Refresh = { kind: 'idle' } | { kind: 'syncing' } | { kind: 'slow' } | { kind: 'failed' }
const REFRESH_MESSAGE = {
  slow: 'publishing.postsStillSyncing',
  failed: 'publishing.postsRefreshFailed',
} as const
const POLL_MS = 2_000
const POLL_MAX_MS = 90_000
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Starts a sync for the filtered account, or every syncable one, and reloads the posts once each has finished. */
function RefreshPosts({ brandId, accounts, accountId, now }: { brandId: string; accounts: Account[]; accountId: string | null; now: number }) {
  const { t, locale } = useI18n()
  const router = useRouter()
  const [state, setState] = useState<Refresh>({ kind: 'idle' })
  const syncable = accounts.filter((a) => a.views && a.status === 'active' && (!accountId || a.id === accountId))
  if (syncable.length === 0) return null
  // The oldest, so one stale account isn't hidden behind a fresh one.
  const syncedAt = Math.min(Infinity, ...syncable.flatMap((a) => (a.lastSyncedAt ? [a.lastSyncedAt.getTime()] : [])))
  const syncing = state.kind === 'syncing'

  async function refresh() {
    setState({ kind: 'syncing' })
    try {
      const { accounts: requested } = await refreshPosts({ data: { brandId, accountId: accountId ?? undefined } })
      let failed = requested.some((a) => a.outcome === 'failed')
      let running = requested.flatMap((a) => (a.outcome === 'started' && a.syncId ? [a.syncId] : []))
      for (const deadline = Date.now() + POLL_MAX_MS; running.length > 0 && Date.now() < deadline; ) {
        await wait(POLL_MS)
        const { syncs } = await pollPostSyncs({ data: { syncIds: running } })
        failed ||= syncs.some((s) => s.status === 'failed')
        running = syncs.filter((s) => s.status === 'running').map((s) => s.syncId)
      }
      await router.invalidate()
      setState(failed ? { kind: 'failed' } : running.length > 0 ? { kind: 'slow' } : { kind: 'idle' })
    } catch {
      setState({ kind: 'failed' })
    }
  }

  return (
    <>
      <span role="status" className="text-sm text-zinc-500">
        {state.kind === 'slow' || state.kind === 'failed' ? t(REFRESH_MESSAGE[state.kind]) : Number.isFinite(syncedAt) ? t('publishing.postsUpdated', { when: ago(new Date(syncedAt), locale, now) }) : ''}
      </span>
      <Button variant="secondary" size="sm" className="w-auto!" disabled={syncing} aria-busy={syncing} onClick={() => void refresh()}>
        {syncing ? (
          <>
            <GlendyMark size={18} mood="thinking" />
            {t('publishing.postsSyncing')}
          </>
        ) : (
          t('publishing.postsRefresh')
        )}
      </Button>
    </>
  )
}

function AppHome() {
  const { t } = useI18n()
  const { brand, accounts, accountList, renderedAt } = Route.useLoaderData()
  const result = Route.useSearch()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null)
  const activeFilter = accounts.some((a) => a.id === selectedAccountId) ? selectedAccountId : null
  const visibleAccounts = activeFilter ? accounts.filter((a) => a.id === activeFilter) : accounts
  const open = sheetOpen || result.platform !== undefined

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('common.navPosts')}</h1>
          <p className="mt-0.5 text-sm text-zinc-500">{brand.name}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RefreshPosts brandId={accountList.brand.id} accounts={accounts} accountId={activeFilter} now={renderedAt} />
          <AccountsHeaderButton list={accountList} onClick={() => setSheetOpen(true)} />
        </div>
      </div>

      {accounts.length > 0 && (
        <div
          role="group"
          aria-label={t('publishing.filterByAccount')}
          className="mt-5 flex flex-wrap items-center gap-2 border-b border-zinc-100 pb-4"
        >
          <button
            type="button"
            aria-pressed={activeFilter === null}
            onClick={() => setSelectedAccountId(null)}
            className={`inline-flex h-9 cursor-pointer items-center rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 ${
              activeFilter === null
                ? 'border-transparent bg-brand-50 text-brand-700'
                : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900'
            }`}
          >
            {t('publishing.filterAllCount', { count: accounts.length })}
          </button>
          {accounts.map((account) => {
            const label = account.handle ? `@${account.handle}` : (account.displayName ?? PLATFORM[account.platform])
            const active = activeFilter === account.id
            return (
              <button
                key={account.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedAccountId(active ? null : account.id)}
                className={`inline-flex h-9 cursor-pointer items-center gap-2.5 rounded-full border px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 ${
                  active
                    ? 'border-transparent bg-brand-50 text-brand-700'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900'
                }`}
              >
                <span className="relative inline-flex size-6 shrink-0" aria-hidden="true">
                  {account.avatarUrl ? (
                    <img
                      src={account.avatarUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="size-6 rounded-full bg-zinc-100 object-cover"
                    />
                  ) : (
                    <span className="size-6 rounded-full bg-brand-100" />
                  )}
                  <PlatformBadge platform={account.platform} />
                </span>
                <span className="max-w-48 truncate"><bdi>{label}</bdi></span>
                {account.status !== 'active' && (
                  <span className="size-2 rounded-full bg-amber-500" title={t('publishing.postsNeedsReconnect')} />
                )}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border border-dashed border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-600 transition-colors hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            {t('publishing.connectMore')}
          </button>
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-10 text-center text-sm text-zinc-500">
          <GlendyMark size={56} className="mx-auto mb-4" />
          <p>{t('publishing.postsNoAccounts')}</p>
          <div className="mt-4">
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => setSheetOpen(true)}>
              {t('publishing.postsConnect')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-6 space-y-12">
          {visibleAccounts.map((account) => (
            <AccountSection key={account.id} account={account} brandId={accountList.brand.id} connection={accountList.accounts.find((a) => a.accountId === account.id)} />
          ))}
        </div>
      )}

      <AccountsSheet open={open} onOpenChange={setSheetOpen} list={accountList} result={result} now={renderedAt} />
    </main>
  )
}

/** `connection`: the brand's connection to the account, whose access switches (the picker on) unlock its posts. */
function AccountSection({ account, brandId, connection }: { account: Account; brandId: string; connection?: AccountList['accounts'][number] }) {
  const { t, locale } = useI18n()
  const compact = compactFormat(locale)
  const viewAccess = connection?.status === 'active' ? connection.access?.find((a) => a.feature === 'view') : undefined
  const name = account.handle ? `@${account.handle}` : (account.displayName ?? PLATFORM[account.platform])
  const stats = [
    account.followerCount !== null && t('publishing.postsFollowers', { count: account.followerCount, number: compact.format(account.followerCount) }),
    account.postCount !== null && t('publishing.postsPostCount', { count: account.postCount, number: compact.format(account.postCount) }),
  ].filter(Boolean)
  return (
    <section aria-label={`${PLATFORM[account.platform]} ${name}`}>
      <div className="flex items-center gap-3">
        {account.avatarUrl ? (
          <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-10 rounded-full bg-zinc-100" />
        ) : (
          <span className="size-10 rounded-full bg-zinc-100" />
        )}
        <div className="min-w-0">
          <h2 className="truncate font-semibold">
            {account.profileUrl ? (
              <a href={account.profileUrl} target="_blank" rel="noreferrer" className="hover:underline">
                <bdi>{name}</bdi>
              </a>
            ) : (
              <bdi>{name}</bdi>
            )}
          </h2>
          <p className="text-sm text-zinc-500">{[PLATFORM[account.platform], ...stats].join(' · ')}</p>
        </div>
        {account.status !== 'active' && (
          <span className="ms-auto rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">{t('publishing.postsNeedsReconnect')}</span>
        )}
      </div>
      {!account.views && connection && viewAccess ? (
        <div className="mt-4 flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-brand-50 text-brand-600" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="size-6">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </span>
          <h3 className="font-semibold">{t('publishing.postsCantSee')}</h3>
          <p className="max-w-md text-sm text-zinc-600">
            {viewAccess.state === 'declined' ? `${t('publishing.postsViewDeclined', { platform: PLATFORM[account.platform] })} ` : ''}
            {t(viewAccess.allow === 'local' ? 'publishing.postsTurnOnView' : 'publishing.postsAllowView', { name })}
            {!viewAccess.allow && ` ${t('publishing.postsCantAllow', { platform: PLATFORM[account.platform] })}`}
          </p>
          <AllowButton platform={account.platform} brandId={brandId} connectionId={connection.connectionId} returnTo="app" access={viewAccess} />
        </div>
      ) : account.posts.length === 0 ? (
        <p className="mt-4 rounded-3xl border-2 border-dashed border-zinc-200 p-6 text-sm text-zinc-500">
          {t(!account.views ? 'publishing.postsViewOff' : account.lastSyncedAt ? 'publishing.postsNoPublic' : 'publishing.postsImporting')}
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {account.posts.map((p) => (
            <PostCard key={p.id} post={p} account={account} brandId={brandId} />
          ))}
        </ul>
      )}
    </section>
  )
}

function PostCard({ post, account, brandId }: { post: Post; account: Account; brandId: string }) {
  const { t, locale } = useI18n()
  const compact = compactFormat(locale)
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const { platform } = account
  const blocked = post.conversionId ? null : post.blocked
  const isSlides = blocked === 'already_carousel' || blocked === 'photo'
  const metrics = [
    ['publishing.postsViews', post.views],
    ['publishing.postsLikes', post.likes],
    ['publishing.postsComments', post.comments],
    ['publishing.postsShares', post.shares],
  ] as const
  return (
    <li className={`overflow-hidden ${CARD}`}>
      <a href={post.permalink} target="_blank" rel="noreferrer" className="@container relative block">
        {post.hasCover ? (
          <img src={`/api/posts/${post.id}/cover`} alt="" loading="lazy" className="aspect-[4/5] w-full bg-zinc-100 object-cover" />
        ) : (
          <div className="flex aspect-[4/5] items-center justify-center bg-zinc-100 text-sm text-zinc-400">
            {PLATFORM[platform]}
          </div>
        )}
        {isSlides && <SlidesMark reason={blocked} />}
      </a>
      <div className="space-y-2 p-3">
        <p className={`${isSlides ? 'line-clamp-4' : 'line-clamp-2'} min-h-10 text-sm text-zinc-700`}>{(platform === 'youtube' ? post.title : post.caption) ?? t('publishing.noCaption')}</p>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          {metrics.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="text-zinc-500">{t(label)}</dt>
              <dd className="font-medium text-zinc-900">{value === null ? '—' : compact.format(value)}</dd>
            </div>
          ))}
        </dl>
        {post.postedAt && <p className="text-xs text-zinc-400">{day.format(post.postedAt)}</p>}
        {!isSlides && blocked !== 'youtube' && <ConvertAction accountId={account.id} post={post} brandId={brandId} blocked={blocked} />}
      </div>
    </li>
  )
}

/**
 * Converting happens on the /carousels/new picker, where the creator also picks a style; this opens it on the post.
 * While Glendy's own agent is off, it opens the hand-off sheet right here instead. A video converted before first
 * shows the carousels made from it.
 */
function ConvertAction({ accountId, post, brandId, blocked }: { accountId: string; post: Post; brandId: string; blocked: keyof typeof BLOCK_SHORT_KEY | null }) {
  const glendyAgent = useGlendyAgentEnabled()
  const router = useRouter()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<'made' | 'handoff' | null>(null)
  const { t } = useI18n()

  if (blocked) {
    const reason = `convert-reason-${post.id}`
    return (
      <div className="space-y-1">
        <Button type="button" variant="secondary" size="sm" disabled aria-describedby={reason}>
          {t('publishing.postsConvert')}
        </Button>
        <p id={reason} className="text-center text-xs text-zinc-500">
          {t(BLOCK_SHORT_KEY[blocked])}
        </p>
      </div>
    )
  }

  const picker = { to: '/carousels/new', search: { account: accountId, post: post.id } } as const
  if (glendyAgent && !post.conversionId) {
    return (
      <Link {...picker} className={`w-full ${buttonClass('secondary', 'sm')}`}>
        {t('publishing.postsConvert')}
      </Link>
    )
  }

  function close() {
    // The creator's agent may have converted the video meanwhile: reload the posts, so the next click lists its carousel.
    if (open === 'handoff') void router.invalidate()
    setOpen(null)
    // The hand-off sheet can open from the first dialog, whose button is gone by now.
    button.current?.focus()
  }

  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen(post.conversionId ? 'made' : 'handoff')} className={`w-full ${buttonClass('secondary', 'sm')}`}>
        {t('publishing.postsConvert')}
      </button>
      {open === 'made' && post.conversionId && (
        <MadeDialog post={post} conversionId={post.conversionId} onClose={close}>
          {post.blocked ? null : glendyAgent ? (
            <Link {...picker} className={`w-full ${buttonClass()}`}>
              {t('publishing.postsNewCarousel')}
            </Link>
          ) : (
            <Button type="button" onClick={() => setOpen('handoff')}>
              {t('publishing.postsNewCarousel')}
            </Button>
          )}
        </MadeDialog>
      )}
      {open === 'handoff' && <HandoffSheet brandId={brandId} post={post} onClose={close} />}
    </>
  )
}

/** The carousels already made from a video, with the way to a new one as `children`. */
function MadeDialog({ post, conversionId, onClose, children }: { post: Post; conversionId: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n()
  const titleId = useId()
  const made = useFromThisVideo(conversionId)
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <div className="flex items-center gap-3 pe-10">
        <Cover post={post} className="w-9 rounded-lg" />
        <h2 id={titleId} className="font-semibold">
          {t('publishing.postsConvert')}
        </h2>
      </div>
      <div className="mt-5 space-y-4">
        <FromThisVideo conversionId={conversionId} {...made} />
        {children}
      </div>
    </Dialog>
  )
}
