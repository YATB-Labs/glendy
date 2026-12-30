// The changelog's entry format: a Markdown file with frontmatter, which `npm run changelog:publish` checks and stores in D1.
import { z } from 'zod'
import type { Locale } from '#/i18n/config'
import { siteConfig } from './site.ts'

export const CATEGORIES = ['MCP & Agents', 'Editor', 'Publishing', 'Performance'] as const
export type Category = (typeof CATEGORIES)[number]
/** Only this release shows its version; later ones keep theirs to order releases of the same day. */
export const LAUNCH_VERSION = 'v1.0'
/** Public images on /changelog, stored under `site/changelog/` in the media bucket. */
export const CHANGELOG_PUBLIC_IMAGE_PREFIX = '/site/changelog/'
/** Staff-only draft images. The R2 key is `changelog-drafts/`, not under `site/`. */
export const CHANGELOG_DRAFT_IMAGE_PREFIX = '/changelog-draft-media/'
export const CHANGELOG_PUBLIC_R2_PREFIX = 'site/changelog/'
export const CHANGELOG_DRAFT_R2_PREFIX = 'changelog-drafts/'

export function changelogImageRef(src: string): { relative: string } | null {
  if (src.startsWith(CHANGELOG_PUBLIC_IMAGE_PREFIX)) return { relative: src.slice(CHANGELOG_PUBLIC_IMAGE_PREFIX.length) }
  if (src.startsWith(CHANGELOG_DRAFT_IMAGE_PREFIX)) return { relative: src.slice(CHANGELOG_DRAFT_IMAGE_PREFIX.length) }
  return null
}

export const changelogImageSrc = (relative: string, draft: boolean) => `${draft ? CHANGELOG_DRAFT_IMAGE_PREFIX : CHANGELOG_PUBLIC_IMAGE_PREFIX}${relative}`
export const changelogImageR2Key = (relative: string, draft: boolean) => `${draft ? CHANGELOG_DRAFT_R2_PREFIX : CHANGELOG_PUBLIC_R2_PREFIX}${relative}`

/** Draft rows store draft image URLs; publishing rewrites them to the public prefix. */
export function rewriteChangelogImageUrls(body: string, draft: boolean) {
  const from = draft ? CHANGELOG_PUBLIC_IMAGE_PREFIX : CHANGELOG_DRAFT_IMAGE_PREFIX
  const to = draft ? CHANGELOG_DRAFT_IMAGE_PREFIX : CHANGELOG_PUBLIC_IMAGE_PREFIX
  return body.replaceAll(from, to)
}

const frontmatter = z.object({
  title: z.string().min(1),
  date: z.iso.date(),
  version: z.string().regex(/^v\d+\.\d+$/),
  category: z.array(z.enum(CATEGORIES)).min(1),
  summary: z.string().min(1),
  shortVideoUrl: z.url({ protocol: /^https$/ }).nullish(),
  longVideoUrl: z.url({ protocol: /^https$/ }).nullish(),
  prNumbers: z.array(z.number().int().positive()),
  inApp: z.boolean(),
})

/** A run in a bullet or paragraph: plain, `code` or **bold** text, or a link, whose label is runs too. */
export type Span = { text: string; style?: 'code' | 'bold' } | { href: string; label: Span[] }
export type Block =
  | { kind: 'list'; items: Span[][] }
  | { kind: 'paragraph'; spans: Span[] }
  | { kind: 'image'; src: string; alt: string; width?: number; height?: number }
/** `body` is the entry's Markdown; parseBody splits it for display. */
export type Release = z.infer<typeof frontmatter> & { slug: string; body: string }
/** A release as a page in one language shows it. `lang` is the language of its words: English when it has no translation. `langs` lists every language it can be read in, English included. */
export type LocalizedRelease = Release & { lang: Locale; langs: Locale[] }

/** content/changelog/<slug>/<lang>.md: the words of an entry in one language. The rest comes from the entry itself, in D1. */
const translation = z.strictObject({
  title: z.string().min(1),
  summary: z.string().min(1),
  /** The English it was made from (`npm run content:source`). */
  sourceHash: z.string().regex(/^[0-9a-f]{12}$/),
})
export type ReleaseTranslation = z.infer<typeof translation> & { body: string }

// One `key: value` per line. Values are text, true or false, or a [comma, list]; an empty value is left out.
function parseValue(value: string): unknown {
  if (value === 'true' || value === 'false') return value === 'true'
  if (value.startsWith('[') && value.endsWith(']')) {
    return value
      .slice(1, -1)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => (/^\d+$/.test(item) ? Number(item) : item))
  }
  return value
}

// `code`, **bold** or a `[label](url)`. A URL that isn't https://, http:// or a path on this site never matches, so it stays text.
const TOKEN = /(`[^`]+`|\*\*[^*]+\*\*|(?<!!)\[[^[\]]+\]\((?:https?:\/\/[^\s()]+|\/(?![/\\])[^\s()]*)\))/

function spans(text: string): Span[] {
  return text.split(TOKEN).flatMap((part, i): Span[] => {
    if (!part) return []
    // split puts the tokens at the odd places; plain text that looks like one stays text.
    if (i % 2 === 0) return [{ text: part }]
    if (part.startsWith('`')) return [{ text: part.slice(1, -1), style: 'code' }]
    if (part.startsWith('**')) return [{ text: part.slice(2, -2), style: 'bold' }]
    const [label, href] = part.slice(1, -1).split('](')
    return [{ href, label: spans(label) }]
  })
}

/** `new URL` would throw on a bad host and take the page down. */
export function isExternal(href: string) {
  if (href.startsWith('/')) return false
  const host = href.split(/[/?#]/)[2]
  return host !== siteConfig.host && host !== `www.${siteConfig.host}`
}

// `![alt](/path)` or `![alt](/path =WIDTHxHEIGHT)`. The path must be on this site, so `//host` and full URLs stay text.
const IMAGE = /^!\[([^\]]*)\]\((\/\w[\w./-]*)(?: =(\d+)x(\d+))?\)$/

// Blank lines separate blocks; a block whose lines all start with "- " is a list, and one that is only an image is an image.
export function parseBody(body: string): Block[] {
  return body
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block): Block => {
      const image = IMAGE.exec(block)
      if (image) {
        const [, alt, src, width, height] = image
        return { kind: 'image', src, alt, ...(width && { width: Number(width), height: Number(height) }) }
      }
      const lines = block.split('\n').map((line) => line.trim())
      return lines.every((line) => line.startsWith('- '))
        ? { kind: 'list', items: lines.map((line) => spans(line.slice(2))) }
        : { kind: 'paragraph', spans: spans(lines.join(' ')) }
    })
}

function readFile<T extends z.ZodType>(path: string, raw: string, schema: T) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw.replace(/\r\n/g, '\n'))
  if (!match) throw new Error(`${path}: no frontmatter`)
  const fields: Record<string, unknown> = {}
  for (const line of match[1].split('\n')) {
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const value = line.slice(colon + 1).trim()
    if (value) fields[line.slice(0, colon).trim()] = parseValue(value)
  }
  const parsed = schema.safeParse(fields)
  if (!parsed.success) throw new Error(`${path}: ${z.prettifyError(parsed.error)}`)
  return { fields: parsed.data, body: match[2].trim() }
}

/** Parses one changelog file. Throws on a malformed file, so a bad entry is never published. */
export function parseRelease(path: string, raw: string): Release {
  const { fields, body } = readFile(path, raw, frontmatter)
  const slug = /\d{4}-\d{2}-\d{2}-([a-z0-9-]+)\.md$/.exec(path)?.[1]
  if (!slug) throw new Error(`${path}: name it <yyyy-mm-dd>-<slug>.md`)
  return { ...fields, slug, body }
}

export function parseReleaseTranslation(path: string, raw: string): ReleaseTranslation {
  const { fields, body } = readFile(path, raw, translation)
  return { ...fields, body }
}

/** "Dec 19, 2026". In UTC, so the server and the browser print the same day. */
export const formatReleaseDate = (date: string, locale: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export type VideoEmbed = { kind: 'iframe'; src: string } | { kind: 'file'; src: string }

/** YouTube and Vimeo links play in their embed player; any other URL is a video file. */
export function videoEmbed(url: string): VideoEmbed {
  const { hostname, pathname, searchParams } = new URL(url)
  const host = hostname.replace(/^(www|m)\./, '')
  const youtubeId =
    host === 'youtu.be' ? pathname.slice(1) : host === 'youtube.com' ? (searchParams.get('v') ?? /^\/(?:shorts|embed|live)\/([^/]+)/.exec(pathname)?.[1]) : undefined
  if (youtubeId) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}` }
  const vimeoId = host === 'vimeo.com' ? /^\/(\d+)/.exec(pathname)?.[1] : host === 'player.vimeo.com' ? /^\/video\/(\d+)/.exec(pathname)?.[1] : undefined
  if (vimeoId) return { kind: 'iframe', src: `https://player.vimeo.com/video/${vimeoId}` }
  return { kind: 'file', src: url }
}
