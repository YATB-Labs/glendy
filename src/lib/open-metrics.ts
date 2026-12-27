/** The time ranges of the public metrics at /open, in the order the page shows them. */
export const RANGES = ['day', 'week', 'month', '30d', '90d', 'all'] as const
export type RangeId = (typeof RANGES)[number]

/** How far a number moved, such as "+25%". A rise from zero has no percentage, so it's the number itself. Null for no move. */
export function changeText(value: number, previous: number, locale: string, format?: Intl.NumberFormatOptions) {
  if (value === previous) return null
  if (previous === 0) return new Intl.NumberFormat(locale, { ...format, signDisplay: 'always' }).format(value)
  const ratio = value / previous - 1
  return new Intl.NumberFormat(locale, { style: 'percent', signDisplay: 'always', maximumFractionDigits: Math.abs(ratio) < 0.1 ? 1 : 0 }).format(ratio)
}
