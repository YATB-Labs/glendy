// The video picker's grid, on /carousels/new and in a board's Add videos sheet: the brand's posts newest first, an
// account filter, and older pages on demand. The caller owns the picks; a click on a card asks it to toggle one.
import { Link } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState, type ReactNode } from 'react'
import { PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { buttonClass } from '#/components/ui'
import { MAX_BOARD_SOURCES } from '#/lib/carousel'
import type { ConvertiblePost } from '#/server/carousel/boards'
import { fetchConvertiblePosts } from '#/server/carousel/functions'
import type { AccountList } from '#/server/social/accounts'

type Account = AccountList['accounts'][number]
type Page = { posts: ConvertiblePost[]; next: string | null }

const chipName = (a: Account) => `${a.handle ? `@${a.handle}` : (a.displayName ?? PLATFORM_LABEL[a.platform])} · ${PLATFORM_LABEL[a.platform]}`

function EmptyPosts({ children }: { children: ReactNode }) {
  return <p className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-600">{children}</p>
}

/**
 * The grid for one account filter: key it by `account`, so a new filter starts from its first page. `first` is that
 * page when the caller loaded it; the grid fetches it otherwise. A post in `fixed` is on the board already: it shows
 * picked and can't be clicked. `full` says the picks reached MAX_BOARD_SOURCES. `multi` adds the Select multiple toggle
 * at the end of the account chips: while it is on, each pick shows its number, and while it is off, `extend` is the
 * shortcut on a card (⌘-click, long press) that turns it on with that card added.
 */
export function PostGrid({
  brandId,
  accounts,
  account,
  onAccount,
  first,
  picked,
  fixed,
  full,
  onToggle,
  multi,
  columns = 'xl:grid-cols-4',
}: {
  brandId: string
  accounts: Account[]
  account: string | undefined
  onAccount: (accountId: string | undefined) => void
  first?: Page
  picked: readonly string[]
  fixed?: ReadonlySet<string>
  full: boolean
  onToggle: (post: ConvertiblePost) => void
  multi?: { on: boolean; onChange: (on: boolean) => void; extend: (post: ConvertiblePost) => void }
  columns?: string
}) {
  const readPosts = useServerFn(fetchConvertiblePosts)
  const [pages, setPages] = useState<Page | null>(first ?? null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (first || accounts.length === 0) return
    let live = true
    readPosts({ data: { brandId, accountId: account } })
      .then((r) => live && (r.ok ? setPages({ posts: r.posts, next: r.next }) : setFailed(true)))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [first, accounts.length, brandId, account, readPosts])

  async function showOlder() {
    if (!pages?.next) return
    setLoadingMore(true)
    const result = await readPosts({
      data: { brandId, accountId: account, before: pages.next },
    }).catch(() => null)
    setLoadingMore(false)
    if (result?.ok) setPages((p) => p && { posts: [...p.posts, ...result.posts], next: result.next })
  }

  if (accounts.length === 0) {
    return (
      <EmptyPosts>
        No connected accounts yet. Connect one, and its videos show up here.{' '}
        <Link to="/posts" className="font-medium text-brand-700 hover:underline">
          Manage accounts
        </Link>
      </EmptyPosts>
    )
  }

  const chips: Array<[string | undefined, string]> = [[undefined, 'All accounts'], ...accounts.map((a): [string, string] => [a.accountId, chipName(a)])]

  return (
    <section aria-label="Your posts">
      <div className="flex items-center gap-2">
        <div role="group" aria-label="Account" className={`-ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 pl-4 ${multi ? '' : '-mr-4 pr-4'}`}>
          {chips.map(([id, label]) => (
            <button
              key={id ?? 'all'}
              type="button"
              aria-pressed={account === id}
              onClick={() => onAccount(id)}
              className="h-9 shrink-0 rounded-full border border-zinc-200 px-4 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-100 aria-pressed:bg-brand-50 aria-pressed:font-medium aria-pressed:text-brand-700"
            >
              {label}
            </button>
          ))}
        </div>
        {multi && (
          <button
            type="button"
            aria-pressed={multi.on}
            onClick={() => multi.onChange(!multi.on)}
            className={`${buttonClass('secondary', 'sm')} mb-1 shrink-0 aria-pressed:bg-brand-50 aria-pressed:text-brand-700`}
          >
            <svg aria-hidden viewBox="0 0 18 18" className="size-[18px] fill-none stroke-current stroke-[1.6] [stroke-linejoin:round]">
              <rect x="5.5" y="2.5" width="10" height="10" rx="2.5" />
              <path d="M12.5 15.5h-7a3 3 0 0 1-3-3v-7" />
            </svg>
            Select multiple
          </button>
        )}
      </div>
      {!pages ? (
        <p role="status" className="mt-8 text-center text-sm text-zinc-500">
          {failed ? "Couldn't load your videos. Close this and try again." : 'Loading your videos…'}
        </p>
      ) : pages.posts.length === 0 ? (
        <EmptyPosts>
          {account ? 'No posts from this account yet.' : 'No posts yet. Once you post a video, it shows up here.'}{' '}
          <Link to="/publish" className="font-medium text-brand-700 hover:underline">
            Publish one
          </Link>
        </EmptyPosts>
      ) : (
        <>
          {full && (
            <p role="status" className="mt-4 text-sm text-zinc-600">
              That's {MAX_BOARD_SOURCES} videos, the most a board takes. Remove one to pick another.
            </p>
          )}
          <ul className={`mt-5 grid grid-cols-3 gap-x-2 gap-y-4 sm:gap-x-4 ${columns}`}>
            {pages.posts.map((p) => (
              <li key={p.id}>
                <PostCard
                  post={p}
                  selected={picked.includes(p.id) || Boolean(fixed?.has(p.id))}
                  disabled={fixed?.has(p.id)}
                  order={multi?.on ? picked.indexOf(p.id) + 1 || null : undefined}
                  onSelect={() => onToggle(p)}
                  onExtend={multi && !multi.on ? () => multi.extend(p) : undefined}
                />
              </li>
            ))}
          </ul>
          {pages.next && (
            <div className="mt-6 text-center">
              <button type="button" onClick={showOlder} disabled={loadingMore} className={buttonClass('secondary', 'sm')}>
                {loadingMore ? 'Loading…' : 'Show older videos'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
