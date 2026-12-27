import { useState, type KeyboardEvent } from 'react'
import { useI18n } from '#/i18n/react'

/** One bar per UTC day, as a list a screen reader reads. The chart is one tab stop, and the arrow keys move along it. */
export function DayBars({ label, days, height = 'h-16' }: { label: string; days: { day: string; value: number }[]; height?: string }) {
  const { t, locale } = useI18n()
  const [active, setActive] = useState<number | null>(null)
  if (!days.length) return null

  const count = days.length
  const last = count - 1
  const values = days.map((d) => d.value)
  const max = Math.max(...values)
  const peak = max > 0 ? values.indexOf(max) : null
  const dateFormat = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const date = (day: string) => dateFormat.format(new Date(day))
  const number = new Intl.NumberFormat(locale)
  const words = ({ day, value }: (typeof days)[number]) => t('openMetrics.dayValue', { date: date(day), value: number.format(value) })
  // Over bar `i`, shifted back by the same share of its own width, so it never sticks out of the chart.
  const over = (i: number) => {
    const percent = ((i + 0.5) / count) * 100
    return { left: `${percent}%`, transform: `translateX(-${percent}%)` }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const from = active ?? last
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key]
    if (event.key === 'Escape') setActive(null)
    if (to === undefined) return
    event.preventDefault()
    setActive(Math.min(Math.max(to, 0), last))
  }

  return (
    <div dir="ltr" className="mt-4">
      <div
        role="group"
        aria-label={label}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={() => setActive((i) => i ?? last)}
        onBlur={() => setActive(null)}
        // A finger "leaves" as soon as it lifts, which would hide what it just tapped.
        onPointerLeave={(event) => event.pointerType === 'mouse' && setActive(null)}
        className="relative rounded-sm pt-5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500"
      >
        {peak !== null && (
          <span aria-hidden className="absolute top-0 text-xs font-medium whitespace-nowrap text-zinc-600" style={over(peak)}>
            {number.format(max)}
          </span>
        )}
        <ul className={`flex items-end gap-px border-b border-zinc-200 sm:gap-0.5 ${height}`}>
          {days.map((d, i) => (
            <li key={d.day} onPointerEnter={() => setActive(i)} onClick={() => setActive(i)} className="flex h-full min-w-0 flex-1 items-end justify-center">
              <span className="sr-only">{words(d)}</span>
              {d.value > 0 && <span aria-hidden className={`block min-h-1 w-full max-w-6 rounded-t-[4px] ${active === i ? 'bg-brand-600' : 'bg-brand-500'}`} style={{ height: `${(d.value / max) * 100}%` }} />}
            </li>
          ))}
        </ul>
        {active !== null && days[active] && (
          <span aria-hidden className="pointer-events-none absolute bottom-full z-10 rounded-xl bg-zinc-900 px-2.5 py-1 text-xs whitespace-nowrap text-white" style={over(active)}>
            {words(days[active])}
          </span>
        )}
      </div>
      <div aria-hidden className="mt-1.5 flex justify-between text-xs text-zinc-500">
        <span>{date(days[0]!.day)}</span>
        {count > 1 && <span>{date(days[last]!.day)}</span>}
      </div>
    </div>
  )
}
