// The public changelog, read from D1. `npm run changelog:publish` writes it (scripts/publish-changelog.ts).
import { eq, getTableColumns } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/server/db/client'
import { changelogEntry } from '#/server/db/schema'

export const listReleasesInput = z.object({ inApp: z.boolean().optional(), limit: z.number().int().positive().optional() })

/** Published releases, newest first. Public, so it takes no actor. */
export async function listReleases({ inApp, limit }: z.infer<typeof listReleasesInput> = {}) {
  const { createdAt, updatedAt, ...fields } = getTableColumns(changelogEntry)
  const rows = await db
    .select(fields)
    .from(changelogEntry)
    .where(inApp === undefined ? undefined : eq(changelogEntry.inApp, inApp))
  // Sorted here because SQL would put v0.9 above v0.10.
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.version.localeCompare(a.version, 'en', { numeric: true })).slice(0, limit)
}
