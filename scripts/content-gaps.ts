// Lists the blog posts and changelog entries each language has no translation for, or an outdated one, for the localization
// audit: one "<language> <blog|changelog> <slug> <missing|stale>" per line. A report, not a check: it exits 0 with gaps too.
// The English entries come from the public feed. Usage: `npm run -s content:gaps [-- --feed <file or URL>]`.
import { parseArgs } from 'node:util'
import { DEFAULT_LOCALE, LOCALE_CODES } from '../src/i18n/config.ts'
import { BLOG, blogSlugs, blogSource, CHANGELOG, entryHash, hashOf, readFeed, translationFiles } from './content-translations.ts'

const { values } = parseArgs({ options: { feed: { type: 'string' } } })
const entries = await readFeed(values.feed)
const sources = [
  ...blogSlugs().map((slug) => ({ kind: 'blog', slug, hash: hashOf(blogSource(slug)) })),
  ...[...entries].map(([slug, entry]) => ({ kind: 'changelog', slug, hash: entryHash(entry) })),
]
const madeFrom = new Map<string, string | undefined>()
for (const [kind, dir] of [['blog', BLOG], ['changelog', CHANGELOG]] as const) {
  for (const { lang, slug, sourceHash } of translationFiles(dir)) madeFrom.set(`${lang} ${kind} ${slug}`, sourceHash)
}

const counts = { missing: 0, stale: 0 }
for (const lang of LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE)) {
  for (const { kind, slug, hash } of sources) {
    const name = `${lang} ${kind} ${slug}`
    if (madeFrom.get(name) === hash) continue
    const gap = madeFrom.has(name) ? 'stale' : 'missing'
    counts[gap]++
    console.log(`${name} ${gap}`)
  }
}
// On stderr, so that stdout has only the lines above.
console.error(`${counts.missing} missing, ${counts.stale} stale`)
