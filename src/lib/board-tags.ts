/** A slide tag's chip: "Title › Slide N", or "Title › Slide N (alternate M)" for an alternate of slide N. */
export const slideTagLabel = (title: string, number: number, alternate?: number) => `${title} › Slide ${number}${alternate ? ` (alternate ${alternate})` : ''}`

/** Where a tag in the board's message box came from: picked with @ in the box, or clicked on the canvas. */
export type TagSource = 'at' | 'canvas'

/**
 * The tags after a click on the board's canvas, on an item (its tag) or on empty canvas (null). A plain click tags just
 * that item in place of the canvas's tags. Shift-click adds the item, or removes it if it is tagged. A click on empty
 * canvas clears the canvas's tags. Tags picked with @ stay, unless a shift-click removes one.
 */
export function clickCanvas<T extends { key: string; from: TagSource }>(tags: T[], item: T | null, shift: boolean): T[] {
  const next = nextTags(tags, item, shift)
  // The same tags keep their list, so a click that changes nothing doesn't count as a new message.
  return next.length === tags.length && next.every((t, i) => t.key === tags[i].key && t.from === tags[i].from) ? tags : next
}

function nextTags<T extends { key: string; from: TagSource }>(tags: T[], item: T | null, shift: boolean): T[] {
  const picked = tags.filter((t) => t.from === 'at')
  if (!item) return picked
  const tagged = (list: T[]) => list.some((t) => t.key === item.key)
  if (shift) return tagged(tags) ? tags.filter((t) => t.key !== item.key) : [...tags, item]
  return tagged(picked) ? picked : [...picked, item]
}
