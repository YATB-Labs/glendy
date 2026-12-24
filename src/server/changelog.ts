// The public changelog, read from D1. `npm run changelog:publish` writes it (scripts/publish-changelog.ts).
import { eq, getTableColumns } from 'drizzle-orm'
import { z } from 'zod'
import { DEFAULT_LOCALE, LOCALE_CODES, type Locale } from '#/i18n/config'
import { keepSizes } from '#/i18n/sizes'
import { parseReleaseTranslation, type LocalizedRelease, type Release } from '#/lib/changelog'
import { db } from '#/server/db/client'
import { changelogEntry } from '#/server/db/schema'

export const listReleasesInput = z.object({ inApp: z.boolean().optional(), limit: z.number().int().positive().optional(), lang: z.enum(LOCALE_CODES).default(DEFAULT_LOCALE) })

// Built into the Worker, each loaded when a page in its language is. en.md is the English they were made from, for translators.
const translations = import.meta.glob<string>(['/content/changelog/*/*.md', '!/content/changelog/*/en.md'], { query: '?raw', import: 'default' })
const translationPath = (slug: string, lang: Locale) => `/content/changelog/${slug}/${lang}.md`

async function translate(release: Release, lang: Locale): Promise<LocalizedRelease> {
  const langs = LOCALE_CODES.filter((l) => l === DEFAULT_LOCALE || translationPath(release.slug, l) in translations)
  const path = translationPath(release.slug, lang)
  if (!(path in translations)) return { ...release, lang: DEFAULT_LOCALE, langs }
  const { title, summary, body } = parseReleaseTranslation(path, keepSizes(await translations[path](), lang))
  return { ...release, title, summary, body, lang, langs }
}

/** Published releases, newest first, each in `lang` or else in English. Public, so it takes no actor. */
export async function listReleases({ inApp, limit, lang = DEFAULT_LOCALE }: z.input<typeof listReleasesInput> = {}) {
  const { createdAt, updatedAt, ...fields } = getTableColumns(changelogEntry)
  const rows = await db
    .select(fields)
    .from(changelogEntry)
    .where(inApp === undefined ? undefined : eq(changelogEntry.inApp, inApp))
  // Sorted here because SQL would put v0.9 above v0.10.
  const newest = rows.sort((a, b) => b.date.localeCompare(a.date) || b.version.localeCompare(a.version, 'en', { numeric: true })).slice(0, limit)
  return Promise.all(newest.map((row) => translate(row, lang)))
}
