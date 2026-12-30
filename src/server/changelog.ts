// The public changelog, read from D1. `npm run changelog:publish` writes it (scripts/publish-changelog.ts).
import { and, eq, getTableColumns, gt, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { DEFAULT_LOCALE, LOCALE_CODES, type Locale } from '#/i18n/config'
import { keepSizes } from '#/i18n/sizes'
import { parseReleaseTranslation, type LocalizedRelease, type Release } from '#/lib/changelog'
import { db } from '#/server/db/client'
import { changelogEntry, profile } from '#/server/db/schema'
import { isInternalAdminEmail } from '#/server/internal-admin'

export const listReleasesInput = z.object({ inApp: z.boolean().optional(), limit: z.number().int().positive().optional(), lang: z.enum(LOCALE_CODES).default(DEFAULT_LOCALE) })

export type PageRelease = LocalizedRelease & { draft?: true }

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

function newestFirst<T extends { date: string; version: string }>(rows: T[], limit?: number) {
  // Sorted here because SQL would put v0.9 above v0.10.
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.version.localeCompare(a.version, 'en', { numeric: true })).slice(0, limit)
}

async function loadRows(published: boolean, inApp: boolean | undefined, lang: Locale, limit?: number) {
  const { createdAt: _c, updatedAt: _u, publishedAt: _p, ...fields } = getTableColumns(changelogEntry)
  const status = published ? isNotNull(changelogEntry.publishedAt) : isNull(changelogEntry.publishedAt)
  const rows = await db.select(fields).from(changelogEntry).where(inApp === undefined ? status : and(status, eq(changelogEntry.inApp, inApp)))
  return Promise.all(newestFirst(rows, limit).map((row) => translate(row, lang)))
}

/** Published releases, newest first, each in `lang` or else in English. Public, so it takes no actor. */
export async function listReleases({ inApp, limit, lang = DEFAULT_LOCALE }: z.input<typeof listReleasesInput> = {}) {
  return loadRows(true, inApp, lang, limit)
}

/** `/changelog` for a visitor: published entries, plus unlabeled-elsewhere drafts only for internal staff on English. */
export async function listChangelogPage(actor: { email: string } | null, { inApp, lang = DEFAULT_LOCALE }: z.input<typeof listReleasesInput> = {}): Promise<PageRelease[]> {
  const published = await listReleases({ inApp, lang })
  if (!isInternalAdminEmail(actor?.email) || lang !== DEFAULT_LOCALE) return published
  const drafts = (await loadRows(false, inApp, lang)).map((release): PageRelease => ({ ...release, draft: true }))
  return newestFirst<PageRelease>([...drafts, ...published])
}

export const whatsNewInput = listReleasesInput.pick({ lang: true })

/** The releases in the app's What's new drawer, and whether the newest was published since the user last looked. */
export async function getWhatsNew(actor: { userId: string }, { lang }: z.input<typeof whatsNewInput>) {
  const releases = await listReleases({ inApp: true, limit: 4, lang })
  if (!releases.length) return { releases, unread: false }
  // Before their first look, everything published by the end of onboarding counts as seen.
  const rows = await db
    .select({ slug: changelogEntry.slug })
    .from(changelogEntry)
    .innerJoin(profile, eq(profile.userId, actor.userId))
    .where(and(eq(changelogEntry.slug, releases[0].slug), gt(changelogEntry.publishedAt, sql`coalesce(${profile.whatsNewSeenAt}, ${profile.onboardingCompletedAt})`)))
  return { releases, unread: rows.length > 0 }
}

export const markWhatsNewSeenInput = z.object({ slug: z.string() })

export async function markWhatsNewSeen(actor: { userId: string }, { slug }: z.infer<typeof markWhatsNewSeenInput>) {
  const [entry] = await db.select({ publishedAt: changelogEntry.publishedAt }).from(changelogEntry).where(eq(changelogEntry.slug, slug))
  if (!entry?.publishedAt) return { ok: false as const, error: 'not_found' as const }
  // The entry's publish time, not now: a release published after the page loaded stays unread.
  await db
    .update(profile)
    .set({ whatsNewSeenAt: entry.publishedAt })
    .where(and(eq(profile.userId, actor.userId), or(isNull(profile.whatsNewSeenAt), lt(profile.whatsNewSeenAt, entry.publishedAt))))
  return { ok: true as const }
}
