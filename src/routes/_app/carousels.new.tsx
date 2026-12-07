import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { BLOCK_COPY, Cover, ago, day, duration, kindLabel, sourceLabel } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { PhonePreview } from '#/components/post-card'
import { PostGrid } from '#/components/post-grid'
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

/**
 * `post` is the picked posts' ids in pick order, comma-separated; one id is a link from a post card. `multi` is Select
 * multiple, where a click adds a video to the picks instead of showing it alone; several ids in `post` mean it too.
 */
type Search = { post?: string; account?: string; multi?: 1 }

/** The picked post ids from ?post=, in order, each once. */
const pickedIds = (post: string | undefined) => [...new Set((post ?? '').split(',').filter(Boolean))]

export const Route = createFileRoute('/_app/carousels/new')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    post: typeof search.post === 'string' ? search.post : undefined,
    account: typeof search.account === 'string' ? search.account : undefined,
    multi: search.multi === 1 || search.multi === '1' ? 1 : undefined,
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
      <FromScratch brandId={data.brandId} />
      <Picker {...data} account={account} seen={seen} remember={(p) => setSeen((m) => new Map(m).set(p.id, p))} />
    </main>
  )
}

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
  accounts: AccountList['accounts']
  account: string | undefined
  seen: ReadonlyMap<string, ConvertiblePost>
  remember: (post: ConvertiblePost) => void
}) {
  const navigate = useNavigate({ from: Route.fullPath })
  const search = Route.useSearch()
  const ids = pickedIds(search.post)
  const multi = search.multi === 1 || ids.length > 1
  const known = (id: string) => seen.get(id) ?? firstPage.find((p) => p.id === id)
  // shortcut: a pick older than the first page, from a link or a reload, shows no preview; fetch it by id if shared links need it.
  const picked = ids.flatMap((id) => known(id) ?? [])

  function show(next: string[], several: boolean) {
    void navigate({ search: (s) => ({ ...s, post: next.join(',') || undefined, multi: several ? 1 : undefined }), replace: true, resetScroll: false })
  }

  /**
   * While picking several, a click adds its post to the picks or takes it out. A post that can't be converted is shown
   * alone with why: it never joins other picks, and a pick that can be converted replaces it.
   */
  function toggle(p: ConvertiblePost) {
    remember(p)
    const usable = ids.filter((id) => !known(id)?.blocked)
    // A board takes up to MAX_BOARD_SOURCES videos; past that a click adds nothing, and the grid says why.
    if (!p.blocked && !usable.includes(p.id) && usable.length >= MAX_BOARD_SOURCES) return
    show(p.blocked ? (ids.includes(p.id) ? [] : [p.id]) : usable.includes(p.id) ? usable.filter((id) => id !== p.id) : [...usable, p.id], true)
  }

  /** Select multiple: turned on, the video shown alone is pick 1; turned off, the first pick stays shown. */
  function setMulti(on: boolean) {
    show(on ? ids : ids.slice(0, 1), on)
  }

  return (
    <div className="mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
      <PostGrid
        key={account ?? 'all'}
        brandId={brandId}
        accounts={accounts}
        account={account}
        onAccount={(id) => {
          // Picks from this filter's posts stay listed after the next one shows others.
          picked.forEach(remember)
          void navigate({ search: (s) => ({ ...s, account: id }) })
        }}
        first={{ posts: firstPage, next: firstNext }}
        picked={ids}
        full={ids.length >= MAX_BOARD_SOURCES}
        onToggle={(p) => {
          if (multi) return toggle(p)
          remember(p)
          show([p.id], false)
        }}
        multi={{
          on: multi,
          onChange: setMulti,
          // ⌘-click or a long press while one video is shown: pick several, starting with that one and then this.
          extend: (p) => (ids.includes(p.id) ? setMulti(true) : toggle(p)),
        }}
      />
      {accounts.length === 0 ? null : multi && !picked[0]?.blocked ? (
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
      <h2 className="px-1 text-sm font-semibold text-zinc-700">{plural(posts.length, 'video')} picked</h2>
      {posts.length === 0 && <div aria-hidden className="h-14 rounded-2xl border-2 border-dashed border-zinc-200 lg:h-28" />}
      <ol aria-label="Picked videos" className="max-h-40 space-y-1 overflow-y-auto lg:max-h-72">
        {posts.map((p, i) => (
          <li key={p.id} className="flex items-center gap-3 rounded-2xl p-1.5 hover:bg-zinc-50">
            <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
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
              className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-500 lg:size-8 hover:bg-zinc-100 hover:text-zinc-800 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current stroke-2 [stroke-linecap:round]">
                <path d="m4.5 4.5 7 7m0-7-7 7" />
              </svg>
            </button>
          </li>
        ))}
      </ol>
      {posts.length ? (
        <ConvertWithStyle brandId={brandId} postIds={posts.map((p) => p.id)} />
      ) : (
        <Button type="button" disabled>
          Convert to carousel
        </Button>
      )}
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
