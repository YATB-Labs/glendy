// The calendar's views of posts: a month grid, a week of stacks, a phone's week strip with the day's agenda, and a list.
// Each shows one item per post (not per account) and opens the post's sheet when picked.
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { addDays, dateOf, dayOf, postTime, shortDay, type Day } from '#/lib/calendar'
import type { PostStatus } from '#/lib/publish'
import type { CarouselListItem } from '#/server/carousel/carousels'
import type { PostView } from '#/server/publish/posts'
import type { Platform } from '#/server/social/types'
import { PlatformBadge } from '../platform-badge'
import { PLATFORM_LABEL } from '../publish'
import { CARD, buttonClass } from '../ui'

export type OpenPost = (post: PostView) => void
/** Carousels planned for a day and not posted or scheduled yet. */
export type Planned = Map<Day, CarouselListItem[]>
const NO_PLANS: Planned = new Map()

const timeFormat = (locale: string) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
const weekdayFormat = (locale: string) => new Intl.DateTimeFormat(locale, { weekday: 'short' })
const longDayFormat = (locale: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' })

export const POST_STATUS: Record<PostStatus, { label: PlainKey; dot: string; text: string }> = {
  scheduled: { label: 'publishing.viewsStatusScheduled', dot: 'border-2 border-brand-600 bg-white', text: 'text-brand-700' },
  posting: { label: 'publishing.viewsStatusPosting', dot: 'bg-brand-500', text: 'text-brand-700' },
  published: { label: 'publishing.viewsStatusPosted', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  partial: { label: 'publishing.viewsStatusPartial', dot: 'bg-red-600', text: 'text-red-700' },
  unconfirmed: { label: 'publishing.viewsStatusUnconfirmed', dot: 'bg-amber-500', text: 'text-amber-700' },
  failed: { label: 'publishing.viewsStatusFailed', dot: 'bg-red-600', text: 'text-red-700' },
}
const PLATFORM_DOT: Record<Platform, string> = { instagram: 'bg-pink-600', facebook: 'bg-brand-600', tiktok: 'bg-zinc-900', youtube: 'bg-red-600' }

/** "Posted", or "1 of 3 didn't post" when only some did. */
export function statusLabel(t: I18n['t'], post: PostView) {
  if (post.status !== 'partial') return t(POST_STATUS[post.status].label)
  return t('publishing.viewsStatusSomeFailed', { count: post.accounts.filter((a) => a.status !== 'published').length, total: post.accounts.length })
}

/** The caption's first line, or what the post is when it has none. */
export const titleOf = (t: I18n['t'], post: PostView) => post.caption.split('\n')[0].trim() || kindText(t, post)
export const kindText = (t: I18n['t'], post: PostView) =>
  post.mediaCount > 1 ? t('publishing.viewsCarouselSlides', { count: post.mediaCount }) : t(post.cover.kind === 'video' ? 'publishing.viewsVideo' : 'publishing.viewsPhoto')
export const accountName = (a: PostView['accounts'][number]) =>
  a.accountName ? (a.platform === 'facebook' ? a.accountName : `@${a.accountName}`) : PLATFORM_LABEL[a.platform]
export const SOURCE_LABEL = { carousel: 'publishing.viewsSourceCarousel', upload: 'publishing.viewsSourceUpload' } as const

/** A video's poster frame under a play mark; the play tile alone until it loads, or when the video has none. */
function VideoThumb({ mediaId, className }: { mediaId: string | null; className: string }) {
  const [shown, setShown] = useState(false)
  return (
    <span className={`relative flex flex-none items-center justify-center overflow-hidden bg-zinc-700 ${className}`}>
      {mediaId && (
        <img src={`/api/media/${mediaId}/poster`} alt="" loading="lazy" onLoad={() => setShown(true)} className={`absolute inset-0 size-full object-cover ${shown ? '' : 'invisible'}`} />
      )}
      <svg aria-hidden viewBox="0 0 16 16" className="relative size-1/3 max-h-4 max-w-4 fill-white drop-shadow">
        <path d="M5 3.5v9l7-4.5z" />
      </svg>
    </span>
  )
}

/** The post's first file: a video's poster, a soft pulse while a carousel's slides are drawn. */
export function Thumb({ post, className }: { post: PostView; className: string }) {
  if (post.cover.kind === 'video') return <VideoThumb mediaId={post.cover.mediaId} className={className} />
  const src = post.cover.mediaId ? `/api/media/${post.cover.mediaId}/file` : post.cover.exportId && `/api/exports/${post.cover.exportId}/images/0`
  if (!src || post.status === 'posting') return <span className={`flex-none bg-brand-100 motion-safe:animate-pulse ${className}`} />
  return <img src={src} alt="" loading="lazy" className={`flex-none bg-zinc-100 object-cover ${className}`} />
}

const defaultThumb: DrawThumb = (post, className) => <Thumb post={post} className={className} />

function PlatformDots({ post }: { post: PostView }) {
  const platforms = [...new Set(post.accounts.map((a) => a.platform))]
  return (
    <span role="img" className="flex gap-0.5" aria-label={platforms.map((p) => PLATFORM_LABEL[p]).join(', ')}>
      {platforms.map((p) => (
        <span key={p} className={`size-2 rounded-full ${PLATFORM_DOT[p]}`} />
      ))}
    </span>
  )
}

function StatusDot({ post }: { post: PostView }) {
  const { t } = useI18n()
  return <span role="img" aria-label={statusLabel(t, post)} className={`size-2 flex-none rounded-full ${POST_STATUS[post.status].dot} ${post.status === 'posting' ? 'motion-safe:animate-pulse' : ''}`} />
}

const trouble = (post: PostView) => post.status === 'failed' || post.status === 'partial'

/** A carousel planned for a day. Dashed, because it is not a scheduled post yet; it opens its board. */
function PlannedItem({ carousel: c }: { carousel: CarouselListItem }) {
  const { t } = useI18n()
  return (
    <Link
      to="/carousels/$conversionId/$carouselId"
      params={{ conversionId: c.conversionId, carouselId: c.id }}
      className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-dashed border-brand-500/60 bg-white p-1 text-start text-xs transition-colors hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500 max-md:min-h-11 max-md:p-2"
    >
      <span className="flex h-6.5 w-5.5 flex-none items-center justify-center overflow-hidden rounded-md bg-brand-50">
        {c.cover && <CarouselSlide slide={c.cover.slide} aspect={c.cover.aspect} width={22} photoSrc={(id) => photoUrl(c.conversionId, id)} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className="truncate font-medium text-zinc-900">{c.title || t('editor.untitled')}</span>
        <span className="truncate text-brand-700">{t('publishing.calendarPlanned')}</span>
      </span>
    </Link>
  )
}

/** One post in a month cell: cover, time and title, platforms, status. */
function MonthItem({ post, onOpen }: { post: PostView; onOpen: OpenPost }) {
  const { t, locale } = useI18n()
  return (
    <button
      type="button"
      onClick={() => onOpen(post)}
      className={`flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl p-1 text-start text-xs transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 ${trouble(post) ? 'bg-red-50' : ''}`}
    >
      <Thumb post={post} className="h-6.5 w-5.5 rounded-md" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className="truncate font-medium text-zinc-900">{titleOf(t, post)}</span>
        <span className="flex items-center gap-1.5 text-zinc-500">
          <PlatformDots post={post} />
          {timeFormat(locale).format(postTime(post))}
        </span>
      </span>
      <StatusDot post={post} />
    </button>
  )
}

/** Draws a post's cover in place of `Thumb`, for a post with no stored media, such as the welcome story's. */
export type DrawThumb = (post: PostView, className: string) => ReactNode

/** A row: the list's, the phone agenda's and the busy day's. */
export function PostRow({ post, onOpen, detail, thumb }: { post: PostView; onOpen: OpenPost; detail?: boolean; thumb?: DrawThumb }) {
  const { t, locale } = useI18n()
  const time = timeFormat(locale)
  const failed = post.accounts.filter((a) => a.status === 'failed')
  return (
    <button
      type="button"
      onClick={() => onOpen(post)}
      className={`flex w-full cursor-pointer items-center gap-3 p-3 text-start transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD}`}
    >
      {(thumb ?? defaultThumb)(post, detail ? 'h-15 w-12 rounded-xl' : 'h-12.5 w-10 rounded-xl')}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span dir="auto" className="truncate text-sm font-medium text-zinc-900">{titleOf(t, post)}</span>
          {detail && (
            <span className={`hidden flex-none rounded-full px-2 py-0.5 text-xs font-medium sm:inline ${post.source === 'carousel' ? 'bg-brand-50 text-brand-700' : 'bg-zinc-100 text-zinc-700'}`}>
              {t(SOURCE_LABEL[post.source])}
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-xs text-zinc-500">
          {detail ? kindText(t, post) : `${time.format(postTime(post))} · ${kindText(t, post)}`}
        </span>
        {detail && failed.length > 0 && <span className="mt-0.5 block truncate text-xs text-red-700">{t('publishing.viewsFailedOn', { names: failed.map(accountName).join(', ') })}</span>}
      </span>
      {detail && (
        <span className="hidden -space-x-1.5 sm:flex" aria-hidden>
          {post.accounts.map((a) => (
            <span key={a.accountId} className="relative inline-flex size-7 rounded-full ring-2 ring-white">
              {a.avatarUrl ? <img src={a.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-7 rounded-full bg-zinc-100 object-cover" /> : <span className="size-7 rounded-full bg-brand-100" />}
              <PlatformBadge platform={a.platform} />
            </span>
          ))}
        </span>
      )}
      <span className="flex w-28 flex-none flex-col items-end gap-0.5 text-xs">
        <span className={`inline-flex items-center gap-1.5 font-medium ${POST_STATUS[post.status].text}`}>
          <span className={`size-1.5 rounded-full bg-current ${post.status === 'posting' ? 'motion-safe:animate-pulse' : ''}`} />
          {statusLabel(t, post)}
        </span>
        {detail && <span className="text-zinc-500">{time.format(postTime(post))}</span>}
      </span>
    </button>
  )
}

/** The month grid. A day shows two posts and "+N more", which lists the rest; `empty` fills today's cell when there
 *  are no posts at all. */
/** Opens the menu of what to start on a day, at the button that was pressed. */
export type NewOnDay = (day: Day, at: DOMRect) => void

/** A day's +, on today or any future day. */
function AddButton({ day, onNew }: { day: Day; onNew: NewOnDay }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      aria-label={t('publishing.viewsAddOnDay')}
      onClick={(e) => onNew(day, e.currentTarget.getBoundingClientRect())}
      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-dashed border-zinc-400 bg-white text-sm text-zinc-600 hover:border-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-500"
    >
      +
    </button>
  )
}

export function MonthGrid({ days, month, posts, planned = NO_PLANS, today, empty, onOpen, onNew }: { days: Day[]; month: number; posts: Map<Day, PostView[]>; planned?: Planned; today: Day | null; empty: ReactNode | null; onOpen: OpenPost; onNew: NewOnDay | null }) {
  const { locale } = useI18n()
  const weekday = weekdayFormat(locale)
  const longDay = longDayFormat(locale)
  return (
    <div className="mt-3 flex flex-1 flex-col">
      <div className="grid grid-cols-7 text-xs font-medium text-zinc-500">
        {days.slice(0, 7).map((day) => (
          <div key={day} className="px-2 py-1.5">
            {weekday.format(dateOf(day))}
          </div>
        ))}
      </div>
      <div className="grid flex-1 auto-rows-[minmax(7.5rem,1fr)] grid-cols-7 overflow-hidden rounded-2xl border-t border-s border-zinc-100">
        {days.map((day) => {
          const items = posts.get(day) ?? []
        const plans = planned.get(day) ?? []
          const date = dateOf(day)
          const outside = date.getMonth() !== month
          const canAdd = today !== null && day >= today && !(day === today && empty) && onNew !== null
          return (
            <section key={day} aria-label={longDay.format(date)} className={`flex min-w-0 flex-col gap-0.5 border-e border-b border-zinc-100 p-1.5 ${outside ? 'bg-zinc-50' : ''}`}>
              <span className="flex items-center justify-between">
                <span
                  className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold ${day === today ? 'bg-brand-600 text-white' : outside ? 'text-zinc-400' : 'text-zinc-700'}`}
                >
                  {date.getDate()}
                </span>
                {canAdd && <AddButton day={day} onNew={onNew} />}
              </span>
              {day === today && empty}
              {items.slice(0, 2).map((post) => (
                <MonthItem key={post.id} post={post} onOpen={onOpen} />
              ))}
              {plans.slice(0, Math.max(0, 2 - items.length)).map((c) => (
                <PlannedItem key={c.id} carousel={c} />
              ))}
              {items.length + plans.length > 2 && <MoreOnDay day={day} posts={items} plans={plans} onOpen={onOpen} />}
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** "+N more" and the popover of the whole day. */
function MoreOnDay({ day, posts, plans, onOpen }: { day: Day; posts: PostView[]; plans: CarouselListItem[]; onOpen: OpenPost }) {
  const { t, locale } = useI18n()
  const longDay = longDayFormat(locale)
  const id = `day-${day}`
  return (
    <>
      <button type="button" popoverTarget={id} className="cursor-pointer self-start rounded-full px-1.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50">
        {t('publishing.viewsMore', { count: posts.length + plans.length - 2 })}
      </button>
      <div id={id} popover="auto" aria-label={longDay.format(dateOf(day))} className={`m-auto w-[min(22rem,calc(100vw-2rem))] p-4 backdrop:bg-zinc-900/10 ${CARD}`}>
        <p className="text-sm font-semibold">
          {longDay.format(dateOf(day))}
          {posts.length > 0 && <span className="font-normal text-zinc-500"> · {t('publishing.viewsPostCount', { count: posts.length })}</span>}
        </p>
        <ul className="mt-3 space-y-2">
          {posts.map((post) => (
            <li key={post.id}>
              <PostRow post={post} onOpen={onOpen} />
            </li>
          ))}
          {plans.map((c) => (
            <li key={c.id}>
              <PlannedItem carousel={c} />
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

/** A week: one column per day, every post stacked. */
export function WeekGrid({ days, posts, planned = NO_PLANS, today, empty, onOpen, onNew, thumb = defaultThumb }: { days: Day[]; posts: Map<Day, PostView[]>; planned?: Planned; today: Day | null; empty: ReactNode | null; onOpen: OpenPost; onNew: NewOnDay | null; thumb?: DrawThumb }) {
  const { t, locale } = useI18n()
  const time = timeFormat(locale)
  const weekday = weekdayFormat(locale)
  const longDay = longDayFormat(locale)
  return (
    <div className="mt-6 grid flex-1 grid-cols-7 gap-2">
      {days.map((day) => {
        const items = posts.get(day) ?? []
        const plans = planned.get(day) ?? []
        const date = dateOf(day)
        const canAdd = today !== null && day >= today && !(day === today && empty) && onNew !== null
        return (
          <section key={day} aria-label={longDay.format(date)} className={`flex min-w-0 flex-col gap-2 rounded-3xl p-2 ${day === today ? 'bg-brand-50' : 'bg-zinc-50'}`}>
            <header className="flex items-baseline gap-1.5 px-1 pt-1">
              <span className="text-xs font-medium text-zinc-500">{weekday.format(date)}</span>
              <span className={`text-xl font-semibold ${day === today ? 'text-brand-700' : ''}`}>{date.getDate()}</span>
              {items.length + plans.length > 0 && <span className="ms-auto text-xs text-zinc-500">{items.length + plans.length}</span>}
              {canAdd && <AddButton day={day} onNew={onNew} />}
            </header>
            {day === today && empty}
            {items.map((post) => (
              <button
                key={post.id}
                type="button"
                onClick={() => onOpen(post)}
                className={`flex cursor-pointer flex-col gap-2 rounded-2xl border border-zinc-100 p-1.5 text-start shadow-soft transition-colors hover:border-zinc-200 focus-visible:outline-2 focus-visible:outline-brand-500 ${trouble(post) ? 'bg-red-50' : 'bg-white'}`}
              >
                {thumb(post, 'h-16 w-full rounded-xl')}
                <span className="flex min-w-0 flex-col gap-0.5 px-1 pb-0.5 text-xs">
                  <span className="font-semibold">{time.format(postTime(post))}</span>
                  <span dir="auto" className="truncate text-zinc-600">{titleOf(t, post)}</span>
                  <span className="flex items-center gap-1">
                    <PlatformDots post={post} />
                    <span className={`ms-1 truncate font-medium ${POST_STATUS[post.status].text}`}>{statusLabel(t, post)}</span>
                  </span>
                </span>
              </button>
            ))}
            {plans.map((c) => (
              <PlannedItem key={c.id} carousel={c} />
            ))}
          </section>
        )
      })}
    </div>
  )
}

/** Phones: the week as a strip of days with a dot per post, and the picked day's posts below. */
export function PhoneWeek({ days, posts, planned = NO_PLANS, today, empty, onOpen, onNew = null, thumb }: { days: Day[]; posts: Map<Day, PostView[]>; planned?: Planned; today: Day | null; empty: ReactNode | null; onOpen: OpenPost; onNew?: NewOnDay | null; thumb?: DrawThumb }) {
  const { t, lang, locale } = useI18n()
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' })
  // Intl's one-letter Urdu weekdays are the English letters.
  const letter = (date: Date) => (lang === 'ur' ? weekdayFormat(locale).format(date).slice(0, 1) : weekday.format(date))
  const longDay = longDayFormat(locale)
  const [picked, setPicked] = useState<Day | null>(null)
  const day = picked && days.includes(picked) ? picked : today && days.includes(today) ? today : days[0]
  const items = posts.get(day) ?? []
  return (
    <div className="mt-3">
      <div role="tablist" aria-label={t('publishing.viewsDays')} className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const date = dateOf(d)
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={d === day}
              aria-label={longDay.format(date)}
              onClick={() => setPicked(d)}
              className={`flex h-17 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl ${d === day ? 'bg-zinc-900 text-white' : d === today ? 'bg-brand-50 text-brand-700' : ''}`}
            >
              <span className="text-[11px] font-medium opacity-75">{letter(date)}</span>
              <span className="text-base font-semibold">{date.getDate()}</span>
              <span className="flex h-1.5 gap-0.5">
                {(posts.get(d) ?? []).slice(0, 3).map((p) => (
                  <span key={p.id} className={`size-1.5 rounded-full ${POST_STATUS[p.status].dot}`} />
                ))}
                {!posts.get(d)?.length && planned.has(d) && <span className="size-1.5 rounded-full border border-dashed border-brand-500" />}
              </span>
            </button>
          )
        })}
      </div>
      <h2 className="mt-5 mb-2 ms-0.5 text-sm font-semibold text-zinc-500">
        {longDay.format(dateOf(day))}
        {items.length > 0 && ` · ${t('publishing.viewsPostCount', { count: items.length })}`}
      </h2>
      {day === today && items.length === 0 && empty}
      <ul className="space-y-2">
        {items.map((post) => (
          <li key={post.id}>
            <PostRow post={post} onOpen={onOpen} thumb={thumb} />
          </li>
        ))}
        {planned.get(day)?.map((c) => (
          <li key={c.id}>
            <PlannedItem carousel={c} />
          </li>
        ))}
      </ul>
      {onNew && today && day >= today && !(day === today && empty) && (
        <button type="button" onClick={(e) => onNew(day, e.currentTarget.getBoundingClientRect())} className={`mt-3 w-full ${buttonClass('secondary')}`}>
          {t('publishing.calendarNewOn', { date: shortDay(locale, day) })}
        </button>
      )}
    </div>
  )
}

/** Every post, newest first, under its day. */
export function ListView({ posts, today, onOpen, more }: { posts: PostView[]; today: Day | null; onOpen: OpenPost; more: (() => void) | null }) {
  const { t, locale } = useI18n()
  const shortDay = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' })
  const groups: [Day, PostView[]][] = []
  for (const post of posts) {
    const day = dayOf(postTime(post))
    if (groups.at(-1)?.[0] === day) groups.at(-1)![1].push(post)
    else groups.push([day, [post]])
  }
  const label = (day: Day) => {
    const date = shortDay.format(dateOf(day))
    if (day === today) return t('publishing.viewsToday', { date })
    if (today && day === addDays(today, 1)) return t('publishing.viewsTomorrow', { date })
    if (today && day === addDays(today, -1)) return t('publishing.viewsYesterday', { date })
    return date
  }
  return (
    <div className="mt-2">
      {groups.map(([day, items]) => (
        <section key={day} className="mt-6">
          <h2 className="mb-2.5 ms-1 text-sm font-semibold text-zinc-500">{label(day)}</h2>
          <ul className="space-y-2.5">
            {items.map((post) => (
              <li key={post.id}>
                <PostRow post={post} onOpen={onOpen} detail />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more && (
        <div className="mt-6 flex justify-center">
          <button type="button" onClick={more} className={buttonClass('secondary', 'sm')}>
            {t('publishing.viewsLoadMore')}
          </button>
        </div>
      )}
    </div>
  )
}
