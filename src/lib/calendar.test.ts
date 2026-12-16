import { describe, expect, it } from 'vitest'
import { byDay, calendarSearch, step, visibleDays, windowOf } from './calendar'

describe('calendar days', () => {
  it('shows every week that touches the month, Sunday first', () => {
    const december = visibleDays('month', '2026-12-10')
    expect([december.length, december[0], december.at(-1)]).toEqual([35, '2026-11-29', '2027-01-02'])
    // August 2026 starts on a Saturday and needs six weeks.
    expect(visibleDays('month', '2026-08-20').length).toBe(42)
    expect(visibleDays('week', '2026-12-10')).toEqual(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'])
  })

  it('steps a month to its first day and a week by seven days, across years', () => {
    expect([step('month', '2026-12-31', 1), step('month', '2027-01-15', -1), step('week', '2026-12-29', 1)]).toEqual(['2027-01-01', '2026-12-01', '2027-01-05'])
  })

  it('fetches a day more on each side, and puts each post on its local day, oldest first', () => {
    const { from, to } = windowOf(['2026-12-06', '2026-12-12'])
    expect([from, to]).toEqual([new Date(2026, 11, 5), new Date(2026, 11, 14)])
    const late = { id: 'b', createdAt: new Date(2026, 11, 8, 23, 59) }
    const early = { id: 'a', createdAt: new Date(2026, 11, 8, 0, 1) }
    const planned = { id: 'd', createdAt: new Date(2026, 11, 8, 12, 0), scheduledAt: new Date(2026, 11, 10, 9, 0) }
    const days = byDay([late, early, planned, { id: 'c', createdAt: new Date(2026, 11, 9) }])
    expect([...days].map(([day, posts]) => [day, posts.map((p) => p.id)])).toEqual([
      ['2026-12-08', ['a', 'b']],
      ['2026-12-09', ['c']],
      ['2026-12-10', ['d']],
    ])
  })

  it('drops search values it does not know instead of failing the page', () => {
    expect(calendarSearch.parse({ view: 'grid', range: 'week', date: 'soon', statuses: ['failed'], sources: ['tiktok'] })).toEqual({
      view: undefined,
      range: 'week',
      date: undefined,
      accounts: undefined,
      statuses: ['failed'],
      sources: undefined,
    })
  })
})
