// The translations of blog posts and changelog entries as files: the English each was made from, and what it must keep of
// it. content-gaps.ts and content-source.ts use this, and content-translations.test.ts checks every file in `npm test`.
import { createProcessor } from '@mdx-js/mdx'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import remarkGfm from 'remark-gfm'
import { parse as parseYaml } from 'yaml'
import { parseBody, parseReleaseTranslation, type Span } from '../src/lib/changelog.ts'
import { siteConfig } from '../src/lib/site.ts'

export const BLOG = 'content/blog'
export const CHANGELOG = 'content/changelog'

/** An English source's revision, which a translation records as `sourceHash`. */
export const hashOf = (text: string) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12)

/** The published posts' slugs. */
export const blogSlugs = () => readdirSync(BLOG).flatMap((file) => (file.endsWith('.mdx') ? file.slice(0, -4) : []))
export const blogSource = (slug: string) => readFileSync(`${BLOG}/${slug}.mdx`, 'utf8')

/** The files in content/blog/<slug>/ or content/changelog/<slug>/, by the names they have before the extension. */
export function translationFiles(dir: typeof BLOG | typeof CHANGELOG) {
  if (!existsSync(dir)) return []
  const folders = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'drafts')
  return folders.flatMap(({ name: slug }) =>
    readdirSync(`${dir}/${slug}`)
      .filter((file) => /\.mdx?$/.test(file))
      .map((file) => {
        const path = `${dir}/${slug}/${file}`
        const text = readFileSync(path, 'utf8')
        return { path, slug, lang: file.replace(/\.mdx?$/, ''), text, sourceHash: /^sourceHash: ['"]?([0-9a-f]{12})\b/m.exec(text)?.[1] }
      }),
  )
}

export type Entry = { title: string; summary: string; body: string }
export const entryHash = ({ title, summary, body }: Entry) => hashOf([title, summary, body].join('\n'))

const unescape = (text: string) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
const markdown = (html: string) => unescape(html.replace(/<a href="([^"]*)">(.*?)<\/a>/g, '[$2]($1)').replace(/<\/?code>/g, '`').replace(/<\/?strong>/g, '**'))

/** The English entries by slug, read back into Markdown from the feed, since they live in D1 (src/routes/changelog_.rss[.]xml.ts). */
export function entriesIn(feed: string): Map<string, Entry> {
  if (!feed.includes('<rss ')) throw new Error('This is not the changelog’s RSS feed')
  const items = feed.matchAll(/<item><title>([^<]*)<\/title><link>[^<]*#([a-z0-9-]+)<\/link>.*?<!\[CDATA\[(.*?)\]\]>/gs)
  return new Map(
    [...items].map(([, title, slug, html]) => {
      const blocks = [...html.matchAll(/<p><img src="([^"]*)" alt="([^"]*)"(?: width="(\d+)" height="(\d+)")?><\/p>|<p>(.*?)<\/p>|<ul>(.*?)<\/ul>/gs)]
      const [summary, ...body] = blocks.map(([, src, alt, width, height, words, list]) => {
        if (src !== undefined) return `![${unescape(alt)}](${new URL(unescape(src)).pathname}${width ? ` =${width}x${height}` : ''})`
        if (list !== undefined) return [...list.matchAll(/<li>(.*?)<\/li>/gs)].map(([, item]) => `- ${markdown(item)}`).join('\n')
        return markdown(words)
      })
      return [slug, { title: unescape(title), summary, body: body.join('\n\n') }]
    }),
  )
}

/** Reads the feed from a file or a URL: this site's own unless named. */
export async function readFeed(from = `${siteConfig.url}/changelog/rss.xml`) {
  if (!/^https?:/.test(from)) return entriesIn(readFileSync(from, 'utf8'))
  const response = await fetch(from)
  if (!response.ok) throw new Error(`${from} answered ${response.status}`)
  return entriesIn(await response.text())
}

type Node = { type: string; children?: Node[]; url?: string; value?: string; lang?: string | null; depth?: number; name?: string | null; attributes?: { name?: string; value?: unknown }[] }

const WORDS = ['text', 'strong', 'emphasis', 'delete', 'break']
// Props that are read as words, such as a video's caption.
const TRANSLATED_PROPS = ['alt', 'caption', 'label', 'title']
const propOf = ({ name, value }: NonNullable<Node['attributes']>[number]) => {
  const text = value && typeof value === 'object' && 'value' in value ? `{${value.value}}` : JSON.stringify(value)
  return TRANSLATED_PROPS.includes(name ?? '') ? name : `${name}=${text}`
}

/** What a translation keeps of a node: its kind, level, URL, code and props, but not its words. */
function kept(node: Node) {
  if (node.type === 'heading') return `h${node.depth}`
  if (node.type.startsWith('mdxJsx')) return `<${[node.name, ...(node.attributes ?? []).map(propOf)].join(' ')}>`
  return [node.type, node.lang, node.url, node.type === 'text' ? undefined : node.value].filter(Boolean).join(' ')
}

/** Blocks in order. The links and code inside one are sorted, because word order differs between languages. */
function outline(node: Node): string[] {
  const children = node.children ?? []
  if (!['paragraph', 'heading', 'tableCell'].includes(node.type)) return [kept(node), ...children.flatMap(outline)]
  const inside = (n: Node): string[] => [...(WORDS.includes(n.type) ? [] : [kept(n)]), ...(n.children ?? []).flatMap(inside)]
  return [[kept(node), ...children.flatMap(inside).sort()].join(' | ')]
}

function difference(english: string[], translated: string[]): string[] {
  const at = english.findIndex((line, i) => line !== translated[i])
  if (at < 0 && english.length === translated.length) return []
  const i = at < 0 ? english.length : at
  return [`block ${i + 1} is "${translated[i] ?? 'missing'}", not "${english[i] ?? 'the end'}"`]
}

const split = (text: string) => {
  const [, yaml, body] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text) ?? []
  return { fields: parseYaml(yaml) as Record<string, unknown>, body }
}
const TRANSLATED_FIELDS = ['title', 'description', 'tldr', 'tags', 'faq']
const mdx = createProcessor({ remarkPlugins: [remarkGfm] })

/** How a post's translation differs from the English it was made from, in anything but its words. */
export function blogProblems(english: string, translated: string): string[] {
  const [from, to] = [split(english), split(translated)]
  const { sourceHash: _sourceHash, ...fields } = to.fields
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const count = (value: unknown) => (Array.isArray(value) ? value.length : undefined)
  return [
    ...[...new Set([...Object.keys(from.fields), ...Object.keys(fields)])].flatMap((key) => {
      if (!(key in fields)) return [`${key} is missing`]
      if (!(key in from.fields)) return [`${key} is not in the English post`]
      if (!TRANSLATED_FIELDS.includes(key)) return same(from.fields[key], fields[key]) ? [] : [`${key} must stay ${JSON.stringify(from.fields[key])}`]
      return count(from.fields[key]) === count(fields[key]) ? [] : [`${key} has ${count(fields[key])} items, not ${count(from.fields[key])}`]
    }),
    ...difference(outline(mdx.parse(from.body) as Node), outline(mdx.parse(to.body) as Node)),
  ]
}

const keptSpans = (spans: Span[]): string[] =>
  spans
    .flatMap((s) => {
      if ('href' in s) return [s.href, ...keptSpans(s.label)]
      return s.style === 'code' ? [`\`${s.text}\``] : (s.text.match(/https?:\/\/[\w./?=&%#~-]*[\w/]/g) ?? [])
    })
    .sort()
const entryOutline = (body: string) =>
  parseBody(body).map((block) => {
    if (block.kind === 'image') return `image ${block.src} ${block.width}x${block.height}`
    return [block.kind, ...(block.kind === 'list' ? block.items : [block.spans]).map((spans) => ['•', ...keptSpans(spans)].join(' '))].join(' ')
  })

/** How an entry's translation differs from the English it was made from, in anything but its words. */
export const entryProblems = (english: Entry, translated: Entry) => difference(entryOutline(english.body), entryOutline(translated.body))

export const readEntry = (path: string) => parseReleaseTranslation(path, readFileSync(path, 'utf8'))
