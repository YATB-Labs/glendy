import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type ReactNode } from 'react'
import { HandoffSheet, useGlendyAgentEnabled } from '#/components/agent-handoff'
import { BLOCK_KEY, Cover, StartScratchButton, dayFormat, duration, kindKey, sourceLabel } from '#/components/carousel'
import { FromThisVideo, useFromThisVideo } from '#/components/from-this-video'
import { PhonePreview, PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { ConvertWithStyle } from '#/components/style-picker'
import { Button, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { daySearch, shortDay, type Day } from '#/lib/calendar'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import { fetchConvertiblePosts } from '#/server/carousel/functions'
import type { AccountList } from '#/server/social/accounts'
import { getAccounts } from '#/server/social/functions'

/** `day` is the calendar day the carousel is planned for. */
type Search = { post?: string; account?: string; day?: Day }

export const Route = createFileRoute('/_app/carousels/new')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    post: typeof search.post === 'string' ? search.post : undefined,
    account: typeof search.account === 'string' ? search.account : undefined,
    day: daySearch.parse(search.day),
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
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('carousels.pickTitle') }] }),
  component: PickerPage,
})

function PickerPage() {
  const { t, locale } = useI18n()
  const data = Route.useLoaderData()
  const { account, day } = Route.useSearch()
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-56 lg:pb-20">
      <Link {...(day ? { to: '/calendar', search: { date: day } } : { to: '/carousels' })} className="text-sm font-medium text-brand-700 hover:underline">
        <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t(day ? 'common.navCalendar' : 'carousels.videoToCarousel')}
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{t('carousels.pickTitle')}</h1>
            {day && <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">{t('publishing.calendarPlannedFor', { date: shortDay(locale, day) })}</span>}
          </div>
          <p className="mt-1 text-sm text-zinc-600">{t('carousels.pickSubtitle')}</p>
        </div>
        <StartScratchButton brandId={data.brandId} variant="secondary" day={day} />
      </div>
      {data.accounts.length === 0 ? (
        <Empty>
          {t('carousels.pickNoAccounts')}{' '}
          <Link to="/posts" className="font-medium text-brand-700 hover:underline">
            {t('carousels.pickManageAccounts')}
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
  const { t } = useI18n()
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

  const chips: Array<[string | undefined, string]> = [[undefined, t('carousels.pickAllAccounts')], ...accounts.map((a): [string, string] => [a.accountId, chipName(a)])]

  return (
    <div className="mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
      <section aria-label={t('carousels.pickYourPosts')}>
        <div role="group" aria-label={t('carousels.pickAccount')} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {chips.map(([id, label]) => (
            <button
              key={id ?? 'all'}
              type="button"
              aria-pressed={account === id}
              onClick={() => void navigate({ search: (s) => ({ account: id, day: s.day }) })}
              className="h-9 shrink-0 rounded-full border border-zinc-200 px-4 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:border-brand-100 aria-pressed:bg-brand-50 aria-pressed:font-medium aria-pressed:text-brand-700"
            >
              <bdi>{label}</bdi>
            </button>
          ))}
        </div>
        {pages.posts.length === 0 ? (
          <Empty>
            {t(account ? 'carousels.pickNoPostsAccount' : 'carousels.pickNoPosts')}{' '}
            <Link to="/publish" className="font-medium text-brand-700 hover:underline">
              {t('carousels.pickPublishOne')}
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
                  {loadingMore ? t('common.loading') : t('carousels.pickShowOlder')}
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

/** The selected post with its Convert button: a phone preview beside the grid, a bottom sheet on phones. */
function Selection({ brandId, post }: { brandId: string; post: ConvertiblePost | null }) {
  const { t, locale } = useI18n()
  const made = useFromThisVideo(post?.conversionId ?? null)
  const glendyAgent = useGlendyAgentEnabled()
  const { day } = Route.useSearch()
  const [handoff, setHandoff] = useState(false)
  const meta = post && [t(kindKey(post)), post.postedAt && dayFormat(locale).format(new Date(post.postedAt)), post.mediaType === 'video' ? duration(post.durationMs) : null].filter(Boolean).join(' · ')
  return (
    <aside
      aria-label={t('carousels.pickSelected')}
      className={`fixed inset-x-0 bottom-0 z-20 space-y-3 border-t border-zinc-200 bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-soft lg:sticky lg:top-8 lg:z-auto lg:self-start lg:border-0 lg:p-0 lg:shadow-none ${post ? '' : 'max-lg:hidden'}`}
    >
      <PhonePreview post={post} meta={meta} className={`hidden lg:block ${made.list.at === 'ready' && made.list.carousels.length ? 'max-w-[11rem]' : 'max-w-[16rem]'}`} />
      {post && (
        <div className="flex items-center gap-3 lg:hidden">
          <Cover post={post} className="w-10 rounded-lg" />
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium text-zinc-900">{post.caption || t('carousels.pickNoCaption')}</p>
            <p className="truncate text-xs text-zinc-500">
              {sourceLabel(t, post)} · {meta}
            </p>
          </div>
        </div>
      )}
      {post?.blocked && (
        <p id="convert-reason" className="text-sm text-zinc-600">
          {t(BLOCK_KEY[post.blocked])}
        </p>
      )}
      {post?.conversionId && <FromThisVideo conversionId={post.conversionId} {...made} />}
      {post && !post.blocked && glendyAgent ? (
        <ConvertWithStyle brandId={brandId} postId={post.id} conversionId={post.conversionId} day={day} />
      ) : post && !post.blocked ? (
        <>
          <Button type="button" onClick={() => setHandoff(true)}>
            {t('carousels.pickConvert')}
          </Button>
          {handoff && <HandoffSheet brandId={brandId} post={post} day={day} onClose={() => setHandoff(false)} />}
        </>
      ) : (
        <Button type="button" disabled aria-describedby={post?.blocked ? 'convert-reason' : undefined}>
          {t('carousels.pickConvert')}
        </Button>
      )}
      {post && !post.blocked && !post.conversionId && glendyAgent && (
        <p className="hidden text-center text-xs text-zinc-500 lg:block">{t('carousels.pickDownloadNote')}</p>
      )}
    </aside>
  )
}
