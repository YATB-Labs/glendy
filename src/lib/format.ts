// Small formatters shared by the server's words to the model and the pages' copy.

/** "1 slide", "3 slides". */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A length or a moment of a video, to the nearest second: "0:48", "12:03". */
export function clock(ms: number) {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** One shell word, safe to paste into a terminal: `it's` becomes `'it'\''s'`. */
export const shellQuote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** `now` is the loader's instant, so the server HTML and the hydrating client format the same relative time. */
export function ago(date: Date, locale: string, now: number) {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const minutes = Math.round((date.getTime() - now) / 60_000)
  if (minutes > -60) return relative.format(Math.min(minutes, 0), 'minute')
  if (minutes > -24 * 60) return relative.format(Math.round(minutes / 60), 'hour')
  return relative.format(Math.round(minutes / (24 * 60)), 'day')
}
