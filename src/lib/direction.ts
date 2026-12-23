export const isRtl = (el: Element) => getComputedStyle(el).direction === 'rtl'

/** Where an arrow key goes along a row: 1 to the next item, -1 to the one before, 0 for another key. */
export const rowStep = (key: string, row: Element) => {
  const right = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
  return isRtl(row) ? -right : right
}
