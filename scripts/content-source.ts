// Prints the `sourceHash` line for a new or updated translation: the revision of the English it is made from. An entry's
// English lives in D1, so this also saves it from the public feed as content/changelog/<slug>/en.md, to translate and to
// check translations against. Usage: `npm run content:source -- <blog|changelog> <slug> [--feed <file or URL>]`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { blogSlugs, blogSource, CHANGELOG, entryHash, hashOf, readFeed } from './content-translations.ts'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { feed: { type: 'string' } } })
const [kind, slug] = positionals
if (kind === 'blog' && blogSlugs().includes(slug)) {
  // Quoted, because YAML reads some hashes as numbers.
  console.log(`sourceHash: "${hashOf(blogSource(slug))}"`)
} else if (kind === 'changelog') {
  const entry = (await readFeed(values.feed)).get(slug)
  if (!entry) throw new Error(`No entry "${slug}" in the changelog’s feed`)
  const line = `sourceHash: ${entryHash(entry)}`
  mkdirSync(`${CHANGELOG}/${slug}`, { recursive: true })
  writeFileSync(`${CHANGELOG}/${slug}/en.md`, `---\ntitle: ${entry.title}\nsummary: ${entry.summary}\n${line}\n---\n${entry.body}\n`)
  console.log(line)
} else {
  throw new Error('Name a post or an entry: npm run content:source -- <blog|changelog> <slug>')
}
