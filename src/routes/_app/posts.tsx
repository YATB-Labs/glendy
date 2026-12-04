import { Link, createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { AllowButton } from '#/components/access'
import { AccountsHeaderButton, AccountsSheet } from '#/components/accounts-sheet'
import { BLOCK_SHORT } from '#/components/carousel'
import { parseConnectReturn } from '#/components/connect-card'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, Button, buttonClass } from '#/components/ui'
import { getBrandOverview } from '#/server/analytics/functions'
import type { BrandOverview } from '#/server/analytics/overview'
import { siteConfig } from '#/lib/site'
import type { AccountList } from '#/server/social/accounts'
import { getAccounts } from '#/server/social/functions'

export const Route = createFileRoute('/_app/posts')({
  validateSearch: parseConnectReturn,
  loader: async () => {
    const [overview, accounts] = await Promise.all([getBrandOverview(), getAccounts({ data: {} })])
    return { ...overview, accountList: accounts }
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Posts' }] }),
  component: AppHome,
})

type Account = BrandOverview['accounts'][number]
type Post = Account['posts'][number]

const PLATFORM: Record<Account['platform'], string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const day = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' })

function PlatformBadge({ platform }: { platform: Account['platform'] }) {
  if (platform === 'tiktok') {
    return (
      <span className="absolute right-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 items-center justify-center rounded-full bg-zinc-900 text-white ring-2 ring-white">
        <svg viewBox="0 0 16 16" fill="currentColor" className="size-2">
          <path d="M11.4 3.2A3 3 0 0 1 10.6 1H8.4v9.2a1.7 1.7 0 1 1-1.2-1.6V6.3a4 4 0 1 0 3.4 3.9V5.6a5.1 5.1 0 0 0 3 1V4.4a3 3 0 0 1-2.2-1.2Z" />
        </svg>
      </span>
    )
  }
  if (platform === 'instagram') {
    return (
      <span className="absolute right-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 items-center justify-center rounded-full bg-pink-600 text-white ring-2 ring-white">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-2">
          <rect x="2.5" y="2.5" width="11" height="11" rx="3" />
          <circle cx="8" cy="8" r="2.3" />
        </svg>
      </span>
    )
  }
  return (
    <span className="absolute right-0 bottom-0 flex size-3.5 translate-x-0.5 translate-y-0.5 items-center justify-center rounded-full bg-brand-600 text-white ring-2 ring-white">
      <svg viewBox="0 0 16 16" fill="currentColor" className="size-2">
        <path d="M9.6 14V8.6h1.8l.3-2.1H9.6V5.1c0-.6.2-1 1-1h1.1V2.2c-.2 0-.9-.1-1.7-.1-1.7 0-2.8 1-2.8 2.9v1.5H5.4v2.1h1.8V14h2.4Z" />
      </svg>
    </span>
  )
}

function AppHome() {
  const { brand, accounts, accountList } = Route.useLoaderData()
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
          <h1 className="text-2xl font-semibold tracking-tight">Posts</h1>
          <p className="mt-0.5 text-sm text-zinc-500">{brand.name}</p>
        </div>
        <AccountsHeaderButton list={accountList} onClick={() => setSheetOpen(true)} />
      </div>

      {accounts.length > 0 && (
        <div
          role="group"
          aria-label="Filter by account"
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
            All ({accounts.length})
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
                <span className="max-w-48 truncate">{label}</span>
                {account.status !== 'active' && (
                  <span className="size-2 rounded-full bg-amber-500" title="Needs reconnect" />
                )}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border border-dashed border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-600 transition-colors hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500"
          >
            + Connect
          </button>
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-10 text-center text-sm text-zinc-500">
          <GlendyMark size={56} className="mx-auto mb-4" />
          <p>No accounts connected yet.</p>
          <div className="mt-4">
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => setSheetOpen(true)}>
              Connect an account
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

      <AccountsSheet open={open} onOpenChange={setSheetOpen} list={accountList} result={result} />
    </main>
  )
}

/** `connection`: the brand's connection to the account, whose access switches (the picker on) unlock its posts. */
function AccountSection({ account, brandId, connection }: { account: Account; brandId: string; connection?: AccountList['accounts'][number] }) {
  const viewAccess = connection?.status === 'active' ? connection.access?.find((a) => a.feature === 'view') : undefined
  const name = account.handle ? `@${account.handle}` : (account.displayName ?? PLATFORM[account.platform])
  const stats = [
    account.followerCount !== null && `${compact.format(account.followerCount)} followers`,
    account.postCount !== null && `${compact.format(account.postCount)} posts`,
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
                {name}
              </a>
            ) : (
              name
            )}
          </h2>
          <p className="text-sm text-zinc-500">{[PLATFORM[account.platform], ...stats].join(' · ')}</p>
        </div>
        {account.status !== 'active' && (
          <span className="ml-auto rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">Needs reconnect</span>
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
          <h3 className="font-semibold">{siteConfig.name} can't see these posts yet</h3>
          <p className="max-w-md text-sm text-zinc-600">
            {viewAccess.state === 'declined' ? `${PLATFORM[account.platform]} didn't allow View posts last time. ` : ''}
            {viewAccess.allow === 'local' ? 'Turn on' : 'Allow'} View posts for {name} and {siteConfig.name} brings in the profile, posts and analytics. It never posts anything.
            {!viewAccess.allow && ` ${PLATFORM[account.platform]} can't give ${siteConfig.name} that with this account's other picks yet; change them under Accounts.`}
          </p>
          <AllowButton platform={account.platform} brandId={brandId} connectionId={connection.connectionId} returnTo="app" access={viewAccess} />
        </div>
      ) : account.posts.length === 0 ? (
        <p className="mt-4 rounded-3xl border-2 border-dashed border-zinc-200 p-6 text-sm text-zinc-500">
          {!account.views
            ? 'Viewing posts is off for this account. Reconnect it under Accounts and allow it, to see its posts here.'
            : account.lastSyncedAt
              ? 'No public posts yet.'
              : 'Importing your posts… check back in a minute.'}
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {account.posts.map((p) => (
            <PostCard key={p.id} post={p} account={account} />
          ))}
        </ul>
      )}
    </section>
  )
}

function PostCard({ post, account }: { post: Post; account: Account }) {
  const { platform } = account
  const metrics = [
    ['views', post.views],
    ['likes', post.likes],
    ['comments', post.comments],
    ['shares', post.shares],
  ] as const
  return (
    <li className={`overflow-hidden ${CARD}`}>
      <a href={post.permalink} target="_blank" rel="noreferrer" className="block">
        {post.hasCover ? (
          <img src={`/api/posts/${post.id}/cover`} alt="" loading="lazy" className="aspect-[4/5] w-full bg-zinc-100 object-cover" />
        ) : (
          <div className="flex aspect-[4/5] items-center justify-center bg-zinc-100 text-sm text-zinc-400">
            {PLATFORM[platform]}
          </div>
        )}
      </a>
      <div className="space-y-2 p-3">
        <p className="line-clamp-2 min-h-10 text-sm text-zinc-700">{post.caption ?? 'No caption'}</p>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          {metrics.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="text-zinc-500">{label}</dt>
              <dd className="font-medium text-zinc-900">{value === null ? '—' : compact.format(value)}</dd>
            </div>
          ))}
        </dl>
        {post.postedAt && <p className="text-xs text-zinc-400">{day.format(post.postedAt)}</p>}
        <ConvertAction accountId={account.id} post={post} />
      </div>
    </li>
  )
}

/** Converting happens on the /carousels/new picker, where the creator also picks a style; this opens it on the post. */
function ConvertAction({ accountId, post }: { accountId: string; post: Post }) {

  if (post.conversionId) {
    return (
      <Link
        to="/carousels/$conversionId"
        params={{ conversionId: post.conversionId }}
        className={`w-full ${buttonClass('secondary', 'sm')}`}
      >
        Open conversion
      </Link>
    )
  }

  if (post.blocked) {
    const reason = `convert-reason-${post.id}`
    return (
      <div className="space-y-1">
        <Button type="button" variant="secondary" size="sm" disabled aria-describedby={reason}>
          Convert to carousel
        </Button>
        <p id={reason} className="text-center text-xs text-zinc-500">
          {BLOCK_SHORT[post.blocked]}
        </p>
      </div>
    )
  }

  return (
    <Link to="/carousels/new" search={{ account: accountId, post: post.id }} className={`w-full ${buttonClass('secondary', 'sm')}`}>
      Convert to carousel
    </Link>
  )
}
