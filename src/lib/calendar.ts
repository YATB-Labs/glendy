// The content calendar's view model: what the URL holds, and the days a month or a week shows. Days are the browser's
// local days ("YYYY-MM-DD"); the server fetches a padded window and the browser puts each post on its own day.
import { z } from 'zod'
import { POST_SOURCES, POST_STATUSES } from './publish'

/** A local calendar day, "2026-12-10". */
export type Day = string
export const Day = z.iso.date()
export const daySearch = Day.optional().catch(undefined)

/** /calendar's search: everything on screen lives in the URL. Nothing set is month, calendar, today, every post. */
export const calendarSearch = z.object({
  view: z.enum(['calendar', 'list']).optional().catch(undefined),
  range: z.enum(['month', 'week']).optional().catch(undefined),
  /** The day the month or week shows; today when unset. */
  date: daySearch,
  accounts: z.array(z.string().min(1)).max(50).optional().catch(undefined),
  statuses: z.array(z.enum(POST_STATUSES)).optional().catch(undefined),
  sources: z.array(z.enum(POST_SOURCES)).optional().catch(undefined),
})
export type CalendarSearch = z.infer<typeof calendarSearch>
export type Range = NonNullable<CalendarSearch['range']>

const pad = (n: number) => String(n).padStart(2, '0')
export const dayOf = (date: Date): Day => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
/** The day's local midnight. */
export const dateOf = (day: Day) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const addDays = (day: Day, n: number) => {
  const date = dateOf(day)
  date.setDate(date.getDate() + n)
  return dayOf(date)
}

/** The days on screen, Sunday first: the week of `anchor`, or every week that touches its month. */
export function visibleDays(range: Range, anchor: Day): Day[] {
  const date = dateOf(anchor)
  const first = range === 'week' ? date : new Date(date.getFullYear(), date.getMonth(), 1)
  const last = range === 'week' ? date : new Date(date.getFullYear(), date.getMonth() + 1, 0)
  const start = addDays(dayOf(first), -first.getDay())
  const count = Math.round((dateOf(addDays(dayOf(last), 6 - last.getDay())).getTime() - dateOf(start).getTime()) / 86_400_000) + 1
  return Array.from({ length: count }, (_, i) => addDays(start, i))
}

/** The times to fetch for these days, a day wider each side: the server's midnight isn't the browser's. */
export const windowOf = (days: Day[]) => ({ from: dateOf(addDays(days[0], -1)), to: dateOf(addDays(days[days.length - 1], 2)) })

/** The month or week before (-1) or after (1) the one `anchor` is in. */
export function step(range: Range, anchor: Day, by: 1 | -1): Day {
  if (range === 'week') return addDays(anchor, 7 * by)
  const date = dateOf(anchor)
  return dayOf(new Date(date.getFullYear(), date.getMonth() + by, 1))
}

/** "Tue, Jan 19". */
export const shortDay = (locale: string, day: Day) => new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(dateOf(day))

/** The time a post sits on the calendar: its scheduled time when planned, else when it was created. */
export const postTime = (post: { scheduledAt?: Date | null; createdAt: Date }) => post.scheduledAt ?? post.createdAt

/** Format a Date for `<input type="datetime-local">` in the browser's local timezone ("YYYY-MM-DDTHH:MM"). */
export const toLocalDateTimeInput = (date: Date) =>
  `${dayOf(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`

/** Default local schedule input: 9:00 AM on a picked future day, or the next 15-minute mark at least 15 minutes ahead. */
export function defaultScheduleAt(day?: Day, now = new Date()): string {
  if (day && day > dayOf(now)) return `${day}T09:00`
  const next = new Date(now.getTime() + 15 * 60_000)
  next.setSeconds(0, 0)
  const rem = next.getMinutes() % 15
  if (rem !== 0) next.setMinutes(next.getMinutes() + (15 - rem))
  return toLocalDateTimeInput(next)
}

/** Short label for the browser's local timezone, e.g. "EST" or "PDT". */
export function localTimeZoneShort(date: Date, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, { timeZoneName: 'short' }).formatToParts(date)
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
}

/** Planned carousels by the day they are planned for. */
export function byPlannedDay<T extends { plannedDay: Day | null }>(carousels: T[]) {
  const days = new Map<Day, T[]>()
  for (const c of carousels) if (c.plannedDay) days.set(c.plannedDay, [...(days.get(c.plannedDay) ?? []), c])
  return days
}

/** Posts by the local day they belong to, oldest first within a day. */
export function byDay<T extends { createdAt: Date; scheduledAt?: Date | null }>(posts: T[]) {
  const days = new Map<Day, T[]>()
  for (const post of [...posts].sort((a, b) => postTime(a).getTime() - postTime(b).getTime())) {
    const day = dayOf(postTime(post))
    days.set(day, [...(days.get(day) ?? []), post])
  }
  return days
}
