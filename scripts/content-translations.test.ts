import { describe, expect, it } from 'vitest'
import { DEFAULT_LOCALE } from '../src/i18n/config'
import { isLocale } from '../src/i18n/resolve'
import { parseBlogTranslation } from '../src/lib/blog'
import { BLOG, blogProblems, blogSlugs, blogSource, CHANGELOG, entryHash, entryProblems, hashOf, readEntry, translationFiles } from './content-translations'

// A translation of an older English is only checked for being readable: the English changes in feature PRs, which must not
// touch translations. `npm run content:gaps` reports it as stale.
describe('every translation keeps its English source’s structure', () => {
  const posts = translationFiles(BLOG)
  const entries = translationFiles(CHANGELOG)

  it.each(posts.map((file) => [file.path, file] as const))('%s', (path, { slug, lang, text, sourceHash }) => {
    expect(isLocale(lang) && lang !== DEFAULT_LOCALE, `${lang} is a language in src/i18n/config.ts`).toBe(true)
    expect(blogSlugs()).toContain(slug)
    parseBlogTranslation(path, text)
    const english = blogSource(slug)
    if (sourceHash === hashOf(english)) expect(blogProblems(english, text)).toEqual([])
  })

  it.each(entries.map((file) => [file.path, file] as const))('%s', (path, { slug, lang, sourceHash }) => {
    expect(isLocale(lang), `${lang} is a language in src/i18n/config.ts`).toBe(true)
    const english = readEntry(`${CHANGELOG}/${slug}/en.md`)
    // Only `npm run content:source` writes en.md, so its hash is its own.
    expect(english.sourceHash).toBe(entryHash(english))
    const translated = readEntry(path)
    if (sourceHash === english.sourceHash) expect(entryProblems(english, translated)).toEqual([])
  })
})

describe('blogProblems', () => {
  const english = `---
title: Sizes
slug: sizes
faq:
  - question: q
    answer: a
---
import { AspectRatios } from '#/components/blog/aspect-ratios'

## Sizes

Read [the docs](https://a.test/1) or run \`npm\`.

<AspectRatios initial="4:5" />

<Video src="/blog-media/a.mp4" caption="A clip" />

![A slide](/a.webp)

\`\`\`sh
npm run dev
\`\`\`
`
  const spanish = english
    .replace('title: Sizes', 'title: Tamaños')
    .replace('answer: a\n', 'answer: r\nsourceHash: "0123456789ab"\n')
    .replace('## Sizes', '## Tamaños')
    .replace('Read [the docs](https://a.test/1) or run `npm`.', 'Ejecuta `npm` o lee [la guía](https://a.test/1).')
    .replace('A clip', 'Un clip')
    .replace('A slide', 'Una diapositiva')

  it('accepts other words in another order', () => expect(blogProblems(english, spanish)).toEqual([]))

  it.each([
    ['a dropped import', "import { AspectRatios } from '#/components/blog/aspect-ratios'\n", ''],
    ['a changed component prop', 'initial="4:5"', 'initial="1:1"'],
    ['another link', 'https://a.test/1', 'https://a.test/2'],
    ['another video', 'a.mp4', 'b.mp4'],
    ['another image', '/a.webp', '/b.webp'],
    ['changed code', 'npm run dev', 'npm run build'],
    ['another heading level', '## Tamaños', '### Tamaños'],
    ['a dropped last block', '```sh\nnpm run dev\n```\n', ''],
    ['a changed slug', 'slug: sizes', 'slug: tamanos'],
    ['a missing field', 'title: Tamaños\n', ''],
    ['a missing question', '  - question: q\n    answer: r\n', '  []\n'],
  ])('finds %s', (_, from, to) => {
    expect(spanish).toContain(from)
    expect(blogProblems(english, spanish.replace(from, to))).not.toEqual([])
  })
})

describe('entryProblems', () => {
  const entry = (body: string) => ({ title: 't', summary: 's', body })
  const english = entry('intro\n\n![a](/a.webp =1x2)\n\n- run `npm`, see https://a.test/x.\n- two')

  it('accepts other words in another order', () => {
    expect(entryProblems(english, entry('hola\n\n![b](/a.webp =1x2)\n\n- mira https://a.test/x, luego `npm`.\n- dos'))).toEqual([])
  })

  const linked = entry('read [the **docs**](/docs) now')

  it('accepts a translated link label', () => expect(entryProblems(linked, entry('ahora lee [la **guía**](/docs)'))).toEqual([]))

  it.each([
    ['a changed Markdown link', '(/docs)', '(/other)'],
    ['a dropped Markdown link', '(/docs)', ''],
  ])('finds %s', (_, from, to) => expect(entryProblems(linked, entry(linked.body.replace(from, to)))).not.toEqual([]))

  it.each([
    ['another image', '/a.webp', '/b.webp'],
    ['changed code', '`npm`', '`yarn`'],
    ['another link', 'a.test/x', 'a.test/y'],
    ['a dropped item', '\n- two', ''],
    ['a dropped block', 'intro\n\n', ''],
  ])('finds %s', (_, from, to) => expect(entryProblems(english, entry(english.body.replace(from, to)))).not.toEqual([]))
})
