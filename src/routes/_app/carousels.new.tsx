import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState, type ReactNode } from 'react'
import { BLOCK_COPY, Cover, ago, day, duration, kindLabel, accountLabel, sourceLabel } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { PLATFORM_LABEL } from '#/components/publish'
import { ConvertWithStyle } from '#/components/style-picker'
import { Button, buttonClass } from '#/components/ui'
import type { CarouselListItem } from '#/server/carousel/carousels'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import { fetchCarousels, fetchConvertiblePosts } from '#/server/carousel/functions'
import type { AccountList } from '#/server/social/accounts'
import { getAccounts } from '#/server/social/functions'
import { siteConfig } from '#/lib/site'

type Search = { post?: string; account?: string }

export const Route = createFileRoute('/_app/carousels/new')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    post: typeof search.post === 'string' ? search.post : undefined,
    account: typeof search.account === 'string' ? search.account : undefined,
  }),
  loaderDeps: ({ search }) => ({ account: search.account }),
  loader: async ({ deps }) => {
    const [page, accounts] = await Promise.all([fetchConvertiblePosts({ data: { accountId: deps.account } }), getAccounts({ data: {} })])
    if (!page.ok) throw new Error('No brand')
    return { ...page, accounts: accounts.accounts }
  },
  // Picking a post only changes ?post=, so keep the loaded pages instead of fetching them again.
  shouldReload: false,
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Pick a video' }] }),
  component: PickerPage,
})

function PickerPage() {
  const data = Route.useLoaderData()
  const { account } = Route.useSearch()
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-56 lg:pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        ← Video to carousel
      </Link>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">Pick a video</h1>
      <p className="mt-1 text-sm text-zinc-600">Videos from your connected accounts. Carousels and photos are already slides.</p>
      {data.accounts.length === 0 ? (
        <Empty>
          No connected accounts yet. Connect one, and its videos show up here.{' '}
          <Link to="/analytics" className="font-medium text-brand-700 hover:underline">
            Manage accounts
          </Link>
        </Empty>
      ) : (
        <Picker key={account ?? 'all'} {...data} account={account} />
      )}
    </main>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 p-8 text-center text-sm text-zinc-600">{children}</p>
}

type Account = AccountList['accounts'][number]
const chipName = (a: Account) => `${a.handle ? `@${a.handle}` : (a.displayName ?? PLATFORM_LABEL[a.platform])} · ${PLATFORM_LABEL[a.platform]}`

function Picker({
  brandId,
  posts: firstPage,
  next: firstNext,
  accounts,
  account,
}: {
  brandId: string
  posts: ConvertiblePost[]
  next: string | null
  accounts: Account[]
  account: string | undefined
}) {
  const navigate = useNavigate({ from: Route.fullPath })
  const { post: postId } = Route.useSearch()
  const readPosts = useServerFn(fetchConvertiblePosts)
  const [pages, setPages] = useState({ posts: firstPage, next: firstNext })
  const [loadingMore, setLoadingMore] = useState(false)
  // shortcut: a ?post= older than the loaded pages shows no preview; fetch it by id if shared links need it.
  const selected = pages.posts.find((p) => p.id === postId) ?? null

  async function showOlder() {
    if (!pages.next) return
    setLoadingMore(true)
    const result = await readPosts({ data: { brandId, accountId: account, before: pages.next } }).catch(() => null)
    setLoadingMore(false)
    if (result?.ok) setPages((p) => ({ posts: [...p.posts, ...result.posts], next: result.next }))
  }

  const chips: Array<[string | undefined, string]> = [[undefined, 'All accounts'], ...accounts.map((a): [string, string] => [a.accountId, chipName(a)])]

  return (
    <div className="mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
      <section aria-label="Your posts">
        <div role="group" aria-label="Account" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {chips.map(([id, label]) => (
            <button
              key={id ?? 'all'}
              type="button"
              aria-pressed={account === id}
              onClick={() => void navigate({ search: { account: id } })}
              className="h-9 shrink-0 rounded-full border border-zinc-200 px-4 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-100 aria-pressed:bg-brand-50 aria-pressed:font-medium aria-pressed:text-brand-700"
            >
              {label}
            </button>
          ))}
        </div>
        {pages.posts.length === 0 ? (
          <Empty>
            {account ? 'No posts from this account yet.' : 'No posts yet. Once you post a video, it shows up here.'}{' '}
            <Link to="/publish" className="font-medium text-brand-700 hover:underline">
              Publish one
            </Link>
          </Empty>
        ) : (
          <>
            <ul className="mt-5 grid grid-cols-3 gap-x-2 gap-y-4 sm:gap-x-4 xl:grid-cols-4">
              {pages.posts.map((p) => (
                <li key={p.id}>
                  <PostCard post={p} selected={p.id === postId} onSelect={() => void navigate({ search: (s) => ({ ...s, post: p.id }), replace: true, resetScroll: false })} />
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
      <Selection key={selected?.id} brandId={brandId} post={selected} />
    </div>
  )
}

function PostCard({ post, selected, onSelect }: { post: ConvertiblePost; selected: boolean; onSelect: () => void }) {
  const length = post.mediaType === 'video' ? duration(post.durationMs) : null
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="block w-full rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500"
    >
      <div
        className={`relative overflow-hidden rounded-2xl transition-shadow ${selected ? 'ring-3 ring-brand-500 ring-offset-2' : 'hover:ring-2 hover:ring-zinc-200'}`}
      >
        <Cover post={post} className={`w-full ${post.blocked ? 'opacity-50' : ''}`} />
        <span className="absolute top-1.5 left-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-800">
          {kindLabel(post)}
        </span>
        {post.conversionId && (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-medium text-white">Converted</span>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-xs text-zinc-800 sm:text-sm">{post.caption || 'No caption'}</p>
      <p className="mt-0.5 hidden text-xs text-zinc-500 sm:block">{[post.postedAt && day.format(new Date(post.postedAt)), length].filter(Boolean).join(' · ')}</p>
    </button>
  )
}

/** The selected post with its Convert button: a phone preview beside the grid, a bottom sheet on phones. */
function Selection({ brandId, post }: { brandId: string; post: ConvertiblePost | null }) {
  const carousels = useCarousels(post?.conversionId ?? null)
  const meta = post && [kindLabel(post), post.postedAt && day.format(new Date(post.postedAt)), post.mediaType === 'video' ? duration(post.durationMs) : null].filter(Boolean).join(' · ')
  return (
    <aside
      aria-label="Selected video"
      className={`fixed inset-x-0 bottom-0 z-20 space-y-3 border-t border-zinc-200 bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft lg:sticky lg:top-8 lg:z-auto lg:self-start lg:border-0 lg:p-0 lg:shadow-none ${post ? '' : 'max-lg:hidden'}`}
    >
      <div className={`mx-auto hidden aspect-[9/18] w-full overflow-hidden rounded-[2.5rem] border-[6px] border-zinc-900 bg-zinc-900 lg:block ${carousels.length ? 'max-w-[11rem]' : 'max-w-[16rem]'}`}>
        {post ? (
          <div className="relative size-full">
            <Cover post={post} className="size-full" />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-zinc-950/85 to-transparent px-4 pt-16 pb-5 text-sm text-white">
              <p className="font-semibold">{accountLabel(post)}</p>
              <p className="mt-1 line-clamp-3">{post.caption || 'No caption'}</p>
              <p className="mt-1.5 text-xs text-white/75">{meta}</p>
            </div>
          </div>
        ) : (
          <p className="flex size-full items-center justify-center bg-zinc-50 p-6 text-center text-sm text-zinc-500">
            Pick a video to preview it here.
          </p>
        )}
      </div>
      {post && (
        <div className="flex items-center gap-3 lg:hidden">
          <Cover post={post} className="w-10 rounded-lg" />
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium text-zinc-900">{post.caption || 'No caption'}</p>
            <p className="truncate text-xs text-zinc-500">
              {sourceLabel(post)} · {meta}
            </p>
          </div>
        </div>
      )}
      {post?.blocked && (
        <p id="convert-reason" className="text-sm text-zinc-600">
          {BLOCK_COPY[post.blocked]}
        </p>
      )}
      {post?.conversionId && carousels.length > 0 && <FromThisVideo conversionId={post.conversionId} carousels={carousels} />}
      {post && !post.blocked ? (
        <ConvertWithStyle brandId={brandId} postId={post.id} conversionId={post.conversionId} />
      ) : (
        <Button type="button" disabled aria-describedby={post?.blocked ? 'convert-reason' : undefined}>
          Convert to carousel
        </Button>
      )}
      {post && !post.blocked && !post.conversionId && (
        <p className="hidden text-center text-xs text-zinc-500 lg:block">{siteConfig.name} downloads the video and gets it ready for slides. About a minute.</p>
      )}
    </aside>
  )
}

/** The carousels already made from a converted post, newest first; none for a post never converted. */
function useCarousels(conversionId: string | null) {
  const read = useServerFn(fetchCarousels)
  const [carousels, setCarousels] = useState<CarouselListItem[]>([])
  useEffect(() => {
    if (!conversionId) return
    let live = true
    void read({ data: { conversionId, limit: 20 } })
      .then((r) => live && r.ok && setCarousels(r.carousels))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [conversionId, read])
  return carousels
}

const STATE: Record<CarouselListItem['status'], string> = { draft: 'Draft', generating: 'Writing…', failed: 'Failed' }
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A converted post's carousels, each opening in the editor. New ones come from Convert below. */
function FromThisVideo({ conversionId, carousels }: { conversionId: string; carousels: CarouselListItem[] }) {
  return (
    <section aria-labelledby="from-this-video" className="space-y-1">
      <div className="flex items-baseline justify-between px-1 pb-1">
        <h2 id="from-this-video" className="text-sm font-semibold text-zinc-700">
          From this video
        </h2>
        <span className="text-xs text-zinc-500">{plural(carousels.length, 'carousel')}</span>
      </div>
      <ul className="max-h-56 space-y-1 overflow-y-auto">
        {carousels.map((c) => (
          <li key={c.id}>
            <Link
              to="/carousels/$conversionId/$carouselId"
              params={{ conversionId, carouselId: c.id }}
              className="flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <div className="w-10 shrink-0 overflow-hidden rounded-md bg-zinc-100" aria-hidden>
                {c.cover ? (
                  <CarouselSlide slide={c.cover.slide} aspect={c.cover.aspect} width={40} photoSrc={(id) => photoUrl(conversionId, id)} />
                ) : (
                  <div className={`aspect-[4/5] ${c.status === 'generating' ? 'motion-safe:animate-pulse' : ''}`} />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-900">{c.title || 'Untitled carousel'}</p>
                <p suppressHydrationWarning className="truncate text-xs text-zinc-500">
                  {[c.slideCount !== null && plural(c.slideCount, 'slide'), `Edited ${ago(new Date(c.updatedAt))}`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${c.status === 'failed' ? 'bg-red-50 text-red-800' : 'bg-zinc-100 text-zinc-600'}`}>
                {STATE[c.status]}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
