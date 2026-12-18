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
