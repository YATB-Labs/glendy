import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { AccountsStrip } from '#/components/accounts-sheet'
import { BLOCK_SHORT, ERROR_COPY, START_ERROR_COPY } from '#/components/carousel'
import { parseConnectReturn } from '#/components/connect-card'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, Button, FormError, buttonClass } from '#/components/ui'
import { getBrandOverview } from '#/server/analytics/functions'
import { startConversion } from '#/server/carousel/functions'
import type { BrandOverview } from '#/server/analytics/overview'
import { getAccounts } from '#/server/social/functions'

export const Route = createFileRoute('/_app/analytics')({
  validateSearch: parseConnectReturn,
  loader: async () => {
    const [overview, accounts] = await Promise.all([getBrandOverview(), getAccounts({ data: {} })])
    return { ...overview, accountList: accounts }
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Analytics' }] }),
  component: AppHome,
})

type Account = BrandOverview['accounts'][number]
type Post = Account['posts'][number]

const PLATFORM: Record<Account['platform'], string> = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' }
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const day = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' })

function AppHome() {
  const { brand, accounts, accountList } = Route.useLoaderData()
  const result = Route.useSearch()
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Analytics</h1>
      <p className="mt-1 text-zinc-600">{brand.name}</p>
      <AccountsStrip list={accountList} result={result} />
      {accounts.length === 0 ? (
        <div className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-10 text-center text-sm text-zinc-500">
          <GlendyMark size={56} className="mx-auto mb-4" />
          No accounts connected yet.
        </div>
      ) : (
        <div className="mt-8 space-y-12">
          {accounts.map((account) => (
            <AccountSection key={account.id} brandId={brand.id} account={account} />
          ))}
        </div>
      )}
    </main>
  )
}

function AccountSection({ brandId, account }: { brandId: string; account: Account }) {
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
      {account.posts.length === 0 ? (
        <p className="mt-4 rounded-3xl border-2 border-dashed border-zinc-200 p-6 text-sm text-zinc-500">
          {account.lastSyncedAt ? 'No public posts yet.' : 'Importing your posts… check back in a minute.'}
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {account.posts.map((p) => (
            <PostCard key={p.id} brandId={brandId} post={p} platform={account.platform} />
          ))}
        </ul>
      )}
    </section>
  )
}

function PostCard({ brandId, post, platform }: { brandId: string; post: Post; platform: Account['platform'] }) {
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
        <ConvertAction brandId={brandId} post={post} />
      </div>
    </li>
  )
}

/** Starts the video to carousel conversion for one post, through the same operation as the /carousels/new picker. */
function ConvertAction({ brandId, post }: { brandId: string; post: Post }) {
  const navigate = useNavigate()
  const start = useServerFn(startConversion)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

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

  async function convert() {
    setPending(true)
    setError(null)
    const result = await start({ data: { brandId, postId: post.id } }).catch(() => null)
    if (!result?.ok) {
      setPending(false)
      return setError(result ? START_ERROR_COPY[result.error] : ERROR_COPY.unknown)
    }
    await navigate({ to: '/carousels/$conversionId', params: { conversionId: result.conversion.id } })
  }

  return (
    <div className="space-y-1">
      <Button type="button" variant="secondary" size="sm" onClick={convert} disabled={pending}>
        {pending ? 'Starting…' : 'Convert to carousel'}
      </Button>
      <FormError message={error} />
    </div>
  )
}
