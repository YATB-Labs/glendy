import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState, type ReactNode } from 'react'
import { BLOCK_COPY, Cover, ago, day, duration, kindLabel, sourceLabel } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { PhonePreview, PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { ConvertWithStyle } from '#/components/style-picker'
import { Button, CARD, TEXTAREA, buttonClass } from '#/components/ui'
import type { CarouselListItem } from '#/server/carousel/carousels'
import type { ConvertiblePost } from '#/server/carousel/boards'
import { fetchCarousels, fetchConvertiblePosts } from '#/server/carousel/functions'
import type { AccountList } from '#/server/social/accounts'
import { getAccounts } from '#/server/social/functions'
import { MAX_BOARD_SOURCES, MAX_REQUEST_CHARS } from '#/lib/carousel'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'

/** `post` is the picked posts' ids in pick order, comma-separated; one id is a link from a post card. */
type Search = { post?: string; account?: string }

/** The picked post ids from ?post=, in order, each once. */
const pickedIds = (post: string | undefined) => [...new Set((post ?? '').split(',').filter(Boolean))]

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
  // Picking posts only changes ?post=, so keep the loaded pages instead of fetching them again.
  shouldReload: false,
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Pick videos' }] }),
  component: PickerPage,
})

function PickerPage() {
  const data = Route.useLoaderData()
  const { account } = Route.useSearch()
  // Every post the creator picked, by id, so a pick stays listed after the account filter shows other posts.
  const [seen, setSeen] = useState<ReadonlyMap<string, ConvertiblePost>>(new Map())
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-56 lg:pb-20">
      <Link to="/carousels" className="text-sm font-medium text-brand-700 hover:underline">
        ← Video to carousel
      </Link>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">Pick videos</h1>
      <p className="mt-1 text-sm text-zinc-600">Videos from your connected accounts: pick one or several. Carousels and photos are already slides.</p>
      <FromScratch brandId={data.brandId} />
      {data.accounts.length === 0 ? (
        <Empty>
          No connected accounts yet. Connect one, and its videos show up here.{' '}
          <Link to="/posts" className="font-medium text-brand-700 hover:underline">
            Manage accounts
          </Link>
        </Empty>
      ) : (
        <Picker key={account ?? 'all'} {...data} account={account} seen={seen} remember={(p) => setSeen((m) => new Map(m).set(p.id, p))} />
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
  seen,
  remember,
}: {
  brandId: string
  posts: ConvertiblePost[]
  next: string | null
  accounts: Account[]
  account: string | undefined
  seen: ReadonlyMap<string, ConvertiblePost>
  remember: (post: ConvertiblePost) => void
}) {
  const navigate = useNavigate({ from: Route.fullPath })
  const { post } = Route.useSearch()
  const readPosts = useServerFn(fetchConvertiblePosts)
  const [pages, setPages] = useState({ posts: firstPage, next: firstNext })
  const [loadingMore, setLoadingMore] = useState(false)
  const ids = pickedIds(post)
  // shortcut: a pick older than the loaded pages, from a link or a reload, shows no preview; fetch it by id if shared links need it.
  const picked = ids.flatMap((id) => pages.posts.find((p) => p.id === id) ?? seen.get(id) ?? [])

  /**
   * A click on a card adds its post to the picks, or takes it out. A post that can't be converted is shown alone with
   * why, as before: it never joins other picks, and a pick that can be converted replaces it.
   */
  function toggle(p: ConvertiblePost) {
    remember(p)
    const usable = ids.filter((id) => !(pages.posts.find((q) => q.id === id) ?? seen.get(id))?.blocked)
    // A board takes up to MAX_BOARD_SOURCES videos; past that a click adds nothing, and the grid says why.
    if (!p.blocked && !usable.includes(p.id) && usable.length >= MAX_BOARD_SOURCES) return
    const next = p.blocked ? (ids.includes(p.id) ? [] : [p.id]) : usable.includes(p.id) ? usable.filter((id) => id !== p.id) : [...usable, p.id]
    void navigate({ search: (s) => ({ ...s, post: next.join(',') || undefined }), replace: true, resetScroll: false })
  }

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
              onClick={() => {
                // Picks from this filter's posts stay listed after the next one shows others.
                picked.forEach(remember)
                void navigate({ search: (s) => ({ ...s, account: id }) })
              }}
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
            {ids.length >= MAX_BOARD_SOURCES && (
              <p role="status" className="mt-4 text-sm text-zinc-600">
                That's {MAX_BOARD_SOURCES} videos, the most a board takes. Remove one to pick another.
              </p>
            )}
            <ul className="mt-5 grid grid-cols-3 gap-x-2 gap-y-4 sm:gap-x-4 xl:grid-cols-4">
              {pages.posts.map((p) => (
                <li key={p.id}>
                  <PostCard post={p} selected={ids.includes(p.id)} onSelect={() => toggle(p)} />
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
      {picked.length > 1 ? (
        <Picks brandId={brandId} posts={picked} onRemove={toggle} />
      ) : (
        <Selection key={picked[0]?.id} brandId={brandId} post={picked[0] ?? null} />
      )}
    </div>
  )
}

/** The aside beside the grid, a bottom sheet on phones. */
const ASIDE =
  'fixed inset-x-0 bottom-0 z-20 space-y-3 border-t border-zinc-200 bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft lg:sticky lg:top-8 lg:z-auto lg:self-start lg:border-0 lg:p-0 lg:shadow-none'

/** Several picked videos, in pick order, each with a remove button, and Convert for all of them on one board. */
function Picks({ brandId, posts, onRemove }: { brandId: string; posts: ConvertiblePost[]; onRemove: (post: ConvertiblePost) => void }) {
  return (
    <aside aria-label="Selected video" className={ASIDE}>
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-sm font-semibold text-zinc-700">{plural(posts.length, 'video')} picked</h2>
        <span className="text-xs text-zinc-500">{siteConfig.name} reads them all</span>
      </div>
      <ol aria-label="Picked videos" className="max-h-40 space-y-1 overflow-y-auto lg:max-h-72">
        {posts.map((p, i) => (
          <li key={p.id} className="flex items-center gap-3 rounded-2xl p-1.5 hover:bg-zinc-50">
            <span aria-hidden className="w-4 shrink-0 text-center text-xs font-medium text-zinc-400">
              {i + 1}
            </span>
            <Cover post={p} className="w-8 rounded-md" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="truncate font-medium text-zinc-900">{p.caption || 'No caption'}</p>
              <p className="truncate text-xs text-zinc-500">
                {sourceLabel(p)}
                {p.mediaType === 'video' && p.durationMs !== null && ` · ${duration(p.durationMs)}`}
              </p>
            </div>
            <button
              type="button"
              aria-label={`Remove ${p.caption || 'this video'}`}
              onClick={() => onRemove(p)}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current stroke-2 [stroke-linecap:round]">
                <path d="m4.5 4.5 7 7m0-7-7 7" />
              </svg>
            </button>
          </li>
        ))}
      </ol>
      <ConvertWithStyle brandId={brandId} postIds={posts.map((p) => p.id)} />
    </aside>
  )
}

/** The selected post with its Convert button: a phone preview beside the grid, a bottom sheet on phones. */
function Selection({ brandId, post }: { brandId: string; post: ConvertiblePost | null }) {
  const carousels = useCarousels(post?.boardId ?? null)
  const meta = post && [kindLabel(post), post.postedAt && day.format(new Date(post.postedAt)), post.mediaType === 'video' ? duration(post.durationMs) : null].filter(Boolean).join(' · ')
  return (
    <aside aria-label="Selected video" className={`${ASIDE} ${post ? '' : 'max-lg:hidden'}`}>
      <PhonePreview post={post} meta={meta} className={`hidden lg:block ${carousels.length ? 'max-w-[11rem]' : 'max-w-[16rem]'}`} />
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
      {post?.boardId && carousels.length > 0 && <FromThisVideo boardId={post.boardId} carousels={carousels} />}
      {post && !post.blocked ? (
        <ConvertWithStyle brandId={brandId} postIds={[post.id]} />
      ) : (
        <Button type="button" disabled aria-describedby={post?.blocked ? 'convert-reason' : undefined}>
          Convert to carousel
        </Button>
      )}
      {post && !post.blocked && !post.boardId && (
        <p className="hidden text-center text-xs text-zinc-500 lg:block">{siteConfig.name} downloads the video and gets it ready for slides. About a minute.</p>
      )}
    </aside>
  )
}

/** The carousels on the newest board made from a post, newest first; none for a post never converted. */
function useCarousels(boardId: string | null) {
  const read = useServerFn(fetchCarousels)
  const [carousels, setCarousels] = useState<CarouselListItem[]>([])
  useEffect(() => {
    if (!boardId) return
    let live = true
    void read({ data: { boardId, limit: 20 } })
      .then((r) => live && r.ok && setCarousels(r.carousels))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [boardId, read])
  return carousels
}

const STATE: Record<CarouselListItem['status'], string> = { draft: 'Draft', generating: 'Writing…', failed: 'Failed' }

/** A converted post's carousels, each opening in the editor. New ones come from Convert below. */
function FromThisVideo({ boardId, carousels }: { boardId: string; carousels: CarouselListItem[] }) {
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
              to="/carousels/$boardId/$carouselId"
              params={{ boardId, carouselId: c.id }}
              className="flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <div className="w-10 shrink-0 overflow-hidden rounded-md bg-zinc-100" aria-hidden>
                {c.cover ? (
                  <CarouselSlide slide={c.cover.slide} aspect={c.cover.aspect} width={40} photoSrc={(id) => photoUrl(boardId, id)} />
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

/**
 * Start from scratch: a board with no videos, where Glendy works from the creator's words alone, in the styles they
 * pick. It needs words: with no video, they are all Glendy has.
 */
function FromScratch({ brandId }: { brandId: string }) {
  const [open, setOpen] = useState(false)
  const [words, setWords] = useState('')
  return (
    <section aria-label="Start from scratch" className={`mt-5 p-4 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-3">
        <GlendyMark size={36} mood={words.trim() ? 'happy' : 'idle'} />
        <p className="min-w-0 flex-1 text-sm text-zinc-700">No video for this one? Tell {siteConfig.name} what to say and start from a blank board.</p>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={buttonClass('secondary', 'sm')}>
          {open ? 'Not now' : 'Start from scratch'}
        </button>
      </div>
      {open && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium text-zinc-700">What should the carousel say?</span>
            <textarea
              rows={5}
              value={words}
              // Room for the styles line the request adds.
              maxLength={MAX_REQUEST_CHARS - 200}
              onChange={(e) => setWords(e.target.value)}
              placeholder="5 mistakes new sourdough bakers make, and the fix for each…"
              className={`${TEXTAREA} resize-y`}
            />
          </label>
          <ConvertWithStyle brandId={brandId} postIds={[]} words={words} />
        </div>
      )}
    </section>
  )
}
