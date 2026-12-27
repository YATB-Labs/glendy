import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AccountsSheet } from '#/components/accounts-sheet'
import { StartScratch, useRefreshWhile } from '#/components/carousel'
import { AccountChips, ListFilters } from '#/components/calendar/filters'
import { NewMenu } from '#/components/calendar/new-menu'
import { PostSheet } from '#/components/calendar/post-sheet'
import { ComposerDialog } from '#/components/composer/composer-dialog'
import { ListView, MonthGrid, PhoneWeek, WeekGrid } from '#/components/calendar/views'
import { GlendyMark } from '#/components/glendy-mark'
import { buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { byDay, byPlannedDay, calendarSearch, dateOf, dayOf, step, visibleDays, windowOf, type CalendarSearch, type Day, type Range } from '#/lib/calendar'
import type { PostDetail, PostView } from '#/server/publish/posts'
import { fetchCarousels } from '#/server/carousel/functions'
import { getPosts } from '#/server/publish/functions'
import { getAccounts } from '#/server/social/functions'

export const Route = createFileRoute('/_app/calendar')({
  validateSearch: calendarSearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const accounts = await getAccounts({ data: {} })
    // The server's today until the browser has its own (see useToday).
    const anchor = deps.date ?? dayOf(new Date())
    const filters = { brandId: accounts.brand.id, accounts: deps.accounts, statuses: deps.statuses, sources: deps.sources }
    // shortcut: a month shows its newest 200 posts; page through the range when a brand posts more than that.
    const range = deps.view === 'list' ? { limit: 50 } : { ...windowOf(visibleDays(deps.range ?? 'month', anchor)), limit: 200 }
    // The calendar only, and unfiltered: a planned carousel has no account, status or post yet.
    const plans = deps.view !== 'list' && !deps.accounts && !deps.statuses && !deps.sources
    const days = visibleDays(deps.range ?? 'month', anchor)
    // shortcut: shows 100 planned carousels a month; page through them when a brand plans more than that.
    const [posts, planned] = await Promise.all([
      getPosts({ data: { ...filters, ...range } }),
      plans ? fetchCarousels({ data: { brandId: accounts.brand.id, planned: { from: days[0], to: days[days.length - 1] }, limit: 100 } }) : null,
    ])
    if (!posts.ok) throw new Error('No brand')
    return { accounts, posts: posts.posts, planned: planned?.ok ? planned.carousels : [], nextCursor: posts.nextCursor, anchor, now: Date.now() }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navCalendar') }] }),
  component: CalendarPage,
})

const subscribe = () => () => {}
/** The browser's today, after hydration: the server renders in its own time zone, so it renders no day as today and
 *  puts no post on a day. */
function useToday() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false)
  return hydrated ? dayOf(new Date()) : null
}

function CalendarPage() {
  const { t, locale } = useI18n()
  const monthTitle = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' })
  const span = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' })
  const weekTitle = (days: Day[]) => span.formatRange(dateOf(days[0]), dateOf(days[6]))
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const fetchPosts = useServerFn(getPosts)
  const today = useToday()
  const [open, setOpen] = useState<PostView | null>(null)
  const [accountsOpen, setAccountsOpen] = useState(false)
  // The composer while open: empty (optionally pre-filled for a future day), or a Post again's post.
  const [composer, setComposer] = useState<{ prefill: PostDetail | null; initialDay?: Day } | null>(null)
  // What to start, and on which day: the menu, then Create from scratch's dialog.
  const [menu, setMenu] = useState<{ day?: Day; at: DOMRect } | null>(null)
  const [scratch, setScratch] = useState<{ day?: Day } | null>(null)
  // Pages after the first in the list, for the loader data they follow: a reload or a filter change drops them.
  const [more, setMore] = useState<{ after: typeof data; posts: PostView[]; cursor: string | null } | null>(null)
  const loading = useRef(false)

  const view = search.view ?? 'calendar'
  const range: Range = search.range ?? 'month'
  const anchor = search.date ?? data.anchor
  const days = visibleDays(range, anchor)
  const week = visibleDays('week', anchor)
  const extra = view === 'list' && more?.after === data ? more : null
  const posts = today ? [...data.posts, ...(extra?.posts ?? [])] : []
  const cursor = extra ? extra.cursor : data.nextCursor
  const perDay = byDay(posts)
  const planned = byPlannedDay(today ? data.planned : [])
  const hasAccounts = data.accounts.accounts.length > 0
  const dueSoon = data.posts.some((p) => p.status === 'scheduled' && p.scheduledAt && p.scheduledAt.getTime() <= data.now)
  useRefreshWhile(data.posts.some((p) => p.status === 'posting') || dueSoon, 3000)

  // The creator's agent makes and plans carousels in another window: coming back shows them.
  const router = useRouter()
  const composing = composer !== null
  useEffect(() => {
    // Not under an open composer: a reload that fails would take the post being written with it.
    if (view === 'list' || composing) return
    const refresh = () => navigator.onLine && void router.invalidate()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [view, composing, router])

  const set = (patch: Partial<CalendarSearch>) => void navigate({ search: (s) => ({ ...s, ...patch }) })
  async function loadMore() {
    if (!cursor || loading.current) return
    loading.current = true
    try {
      const page = await fetchPosts({ data: { brandId: data.accounts.brand.id, accounts: search.accounts, statuses: search.statuses, sources: search.sources, cursor, limit: 50 } })
      if (page.ok) setMore({ after: data, posts: [...(extra?.posts ?? []), ...page.posts], cursor: page.nextCursor })
    } finally {
      loading.current = false
    }
  }

  // The loader's anchor is the server's day; open on the browser's own month or week when they differ.
  const wrongPeriod = view === 'calendar' && !search.date && today !== null && visibleDays(range, today)[0] !== days[0]
  useEffect(() => {
    if (wrongPeriod && today) void navigate({ search: (s) => ({ ...s, date: today }), replace: true })
  }, [wrongPeriod, today, navigate])
  function reconnect() {
    setOpen(null)
    setAccountsOpen(true)
  }
  function postAgain(post: PostDetail) {
    setOpen(null)
    setComposer({ prefill: post })
  }
  function newPost(day?: Day) {
    if (!hasAccounts) return setAccountsOpen(true)
    setComposer({ prefill: null, initialDay: today && day && day > today ? day : undefined })
  }
  const onNew = hasAccounts ? (day: Day, at: DOMRect) => setMenu({ day, at }) : null

  const empty =
    data.posts.length === 0 && data.planned.length === 0 ? (
      <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-brand-500/60 bg-brand-50/60 p-2 text-center">
        <GlendyMark size={32} />
        {hasAccounts ? (
          <button type="button" onClick={(e) => setMenu({ day: today ?? undefined, at: e.currentTarget.getBoundingClientRect() })} className="cursor-pointer text-xs font-medium text-brand-700 hover:underline">
            {t('publishing.calendarNew')}
          </button>
        ) : (
          <button type="button" onClick={() => setAccountsOpen(true)} className="cursor-pointer text-xs font-medium text-brand-700 hover:underline">
            {t('publishing.calendarConnect')}
          </button>
        )}
      </div>
    ) : null

  return (
    <main className="flex min-h-dvh flex-col px-4 py-6 md:px-10 md:py-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="me-2 text-2xl font-semibold tracking-tight">{t('common.navCalendar')}</h1>
        <Segments label={t('publishing.calendarView')} items={[['calendar', 'publishing.calendarViewCalendar', { view: undefined, statuses: undefined, sources: undefined }], ['list', 'publishing.calendarViewList', { view: 'list' }]]} value={view} />
        <div className="flex-1" />
        {view === 'calendar' && (
          <>
            <Segments label={t('publishing.calendarRange')} className="hidden md:flex" items={[['month', 'publishing.calendarMonth', { range: undefined }], ['week', 'publishing.calendarWeek', { range: 'week' }]]} value={range} />
            <Stepper className="hidden md:flex" unit={range} title={range === 'month' ? monthTitle.format(dateOf(anchor)) : weekTitle(days)} to={(by) => ({ date: step(range, anchor, by) })} />
            <Link from={Route.fullPath} search={(s) => ({ ...s, date: today ?? undefined })} className={`${buttonClass('secondary', 'sm')} max-md:hidden`}>
              {t('publishing.calendarToday')}
            </Link>
          </>
        )}
        <button type="button" onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect() })} className={buttonClass('primary', 'sm')}>
          {t('publishing.calendarNew')}
        </button>
      </div>

      {view === 'list' ? (
        <>
          {hasAccounts && <ListFilters accounts={data.accounts.accounts} filters={search} onChange={set} />}
          {posts.length > 0 ? (
            <ListView posts={posts} today={today} onOpen={setOpen} more={cursor ? () => void loadMore() : null} />
          ) : (
            today && (
              <div className="mt-16 flex flex-col items-center gap-3 text-center text-sm text-zinc-600">
                <GlendyMark size={48} />
                {t(search.accounts || search.statuses || search.sources ? 'publishing.calendarNoMatches' : 'publishing.calendarNoPosts')}
              </div>
            )
          )}
        </>
      ) : (
        <>
          <AccountChips accounts={data.accounts.accounts} picked={search.accounts} onChange={set} onConnect={() => setAccountsOpen(true)} />
          <div className="hidden flex-1 flex-col md:flex">
            {range === 'month' ? (
              <MonthGrid days={days} month={dateOf(anchor).getMonth()} posts={perDay} planned={planned} today={today} empty={empty} onOpen={setOpen} onNew={onNew} />
            ) : (
              <WeekGrid days={days} posts={perDay} planned={planned} today={today} empty={empty} onOpen={setOpen} onNew={onNew} />
            )}
          </div>
          <div className="md:hidden">
            <Stepper className="mt-4 flex justify-between" unit="week" title={weekTitle(week)} to={(by) => ({ range: 'week', date: step('week', anchor, by) })} />
            <PhoneWeek days={week} posts={perDay} planned={planned} today={today} empty={empty} onOpen={setOpen} onNew={onNew} />
          </div>
        </>
      )}

      <PostSheet post={open} onClose={() => setOpen(null)} onReconnect={reconnect} onPostAgain={postAgain} />
      {menu && (
        <NewMenu
          key={menu.day}
          day={menu.day}
          at={menu.at}
          // A press on another day's + opens the next menu before this one reports that it closed.
          onClose={() => setMenu((now) => (now === menu ? null : now))}
          onPost={() => newPost(menu.day)}
          onScratch={() => setScratch({ day: menu.day })}
        />
      )}
      {scratch && <StartScratch brandId={data.accounts.brand.id} day={scratch.day} onClose={() => setScratch(null)} />}
      {composer && <ComposerDialog brandId={data.accounts.brand.id} prefill={composer.prefill} initialDay={composer.initialDay} onClose={() => setComposer(null)} />}
      <AccountsSheet open={accountsOpen} onOpenChange={setAccountsOpen} list={data.accounts} result={{}} now={data.now} />
    </main>
  )
}

/** A pill of links, one per choice, that set the URL. */
function Segments<T extends string>({ label, items, value, className = 'flex' }: { label: string; items: [T, PlainKey, Partial<CalendarSearch>][]; value: T; className?: string }) {
  const { t } = useI18n()
  return (
    <nav aria-label={label} className={`${className} gap-1 rounded-full bg-zinc-100 p-1`}>
      {items.map(([key, name, patch]) => (
        <Link
          key={key}
          from={Route.fullPath}
          search={(s) => ({ ...s, ...patch })}
          aria-current={key === value ? 'true' : undefined}
          className="inline-flex h-9 items-center rounded-full px-3.5 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-[current]:bg-white aria-[current]:text-zinc-900 aria-[current]:shadow-sm sm:h-8"
        >
          {t(name)}
        </Link>
      ))}
    </nav>
  )
}

/** ‹ title ›: the month or week before and after. */
function Stepper({ unit, title, to, className }: { unit: Range; title: ReactNode; to: (by: 1 | -1) => Partial<CalendarSearch>; className: string }) {
  const { t } = useI18n()
  const labels = {
    month: { [-1]: 'publishing.calendarPreviousMonth', [1]: 'publishing.calendarNextMonth' },
    week: { [-1]: 'publishing.calendarPreviousWeek', [1]: 'publishing.calendarNextWeek' },
  } as const
  const arrow = (by: 1 | -1) => (
    <Link
      from={Route.fullPath}
      search={(s) => ({ ...s, ...to(by) })}
      aria-label={t(labels[unit][by])}
      className="inline-flex size-11 items-center justify-center rounded-full text-lg text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
    >
      {by < 0 ? '‹' : '›'}
    </Link>
  )
  return (
    <div className={`${className} items-center gap-1`}>
      {arrow(-1)}
      <span className="min-w-32 text-center text-[15px] font-semibold">{title}</span>
      {arrow(1)}
    </div>
  )
}
