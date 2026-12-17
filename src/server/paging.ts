// One paging contract for every agent tool that returns a list, over MCP and in the board chat: `limit` and `cursor`
// in, `nextCursor` out. Omitting `limit` asks for everything. A page still ends where the tool's response budget does
// (image bytes, a store's page size), and `nextCursor` then says where the rest starts, so nothing is dropped unsaid.
import { z } from 'zod'

export const PageArgs = z.object({
  limit: z.number().int().min(1).optional().describe('The most items to return. Omit for all of them: a response that would get too big stops early, with nextCursor set.'),
  cursor: z.string().min(1).optional().describe("The nextCursor of the page before, to continue after it. Omit for the first page."),
})
export type PageArgs = z.infer<typeof PageArgs>

/** The rows to ask a store for: `limit`, but at most the store's page size `max`. */
export const pageLimit = ({ limit }: PageArgs, max: number) => Math.min(limit ?? max, max)

/**
 * One page of an in-memory list: from `cursor`, up to `limit` items, each read in order, stopping before the read that
 * would take the page past `budget` (by `size`). The first read always fits, so every page moves on. The cursor is
 * the index the next page starts at.
 */
export async function readPage<T, R>(
  items: readonly T[],
  { limit, cursor }: PageArgs,
  read: (item: T) => Promise<R>,
  budget: { bytes: number; size: (read: R) => number },
): Promise<{ ok: true; page: { item: T; read: R }[]; nextCursor: string | null } | { ok: false; error: 'bad_cursor' }> {
  const start = cursor === undefined ? 0 : Number(cursor)
  if (!Number.isInteger(start) || start < 0 || start > items.length) return { ok: false, error: 'bad_cursor' }
  const end = Math.min(items.length, start + (limit ?? items.length))
  const page: { item: T; read: R }[] = []
  let used = 0
  for (let i = start; i < end; i++) {
    const got = await read(items[i])
    const size = budget.size(got)
    if (page.length > 0 && used + size > budget.bytes) break
    used += size
    page.push({ item: items[i], read: got })
  }
  const next = start + page.length
  return { ok: true, page, nextCursor: next < items.length ? String(next) : null }
}
