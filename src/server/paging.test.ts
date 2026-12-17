import { describe, expect, it } from 'vitest'
import { pageLimit, readPage } from './paging'

const sizes = (items: number[], args: { limit?: number; cursor?: string }, bytes: number) =>
  readPage(items, args, async (n) => n, { bytes, size: (n) => n }).then((r) => (r.ok ? { items: r.page.map((p) => p.item), nextCursor: r.nextCursor } : r))

describe('readPage', () => {
  it('reads everything when limit is omitted and it fits', async () => {
    expect(await sizes([1, 2, 3], {}, 100)).toEqual({ items: [1, 2, 3], nextCursor: null })
  })

  it('stops at limit or at the budget, and the cursor continues from there', async () => {
    expect(await sizes([1, 2, 3], { limit: 2 }, 100)).toEqual({ items: [1, 2], nextCursor: '2' })
    expect(await sizes([4, 4, 4], {}, 9)).toEqual({ items: [4, 4], nextCursor: '2' })
    expect(await sizes([4, 4, 4], { cursor: '2' }, 9)).toEqual({ items: [4], nextCursor: null })
  })

  it('always takes the first item, so a page bigger than the budget still moves on', async () => {
    expect(await sizes([50, 1], {}, 10)).toEqual({ items: [50], nextCursor: '1' })
  })

  it('refuses a cursor that is not a place in the list', async () => {
    for (const cursor of ['x', '-1', '1.5', '4']) expect(await sizes([1, 2, 3], { cursor }, 100)).toEqual({ ok: false, error: 'bad_cursor' })
    expect(await sizes([1, 2, 3], { cursor: '3' }, 100)).toEqual({ items: [], nextCursor: null })
  })
})

describe('pageLimit', () => {
  it("is the store's page size when limit is omitted or bigger", () => {
    expect([pageLimit({}, 50), pageLimit({ limit: 500 }, 50), pageLimit({ limit: 3 }, 50)]).toEqual([50, 50, 3])
  })
})
