// Pure helpers for reading and editing words and solid colors inside an html layer without letting user input become
// raw markup. Runs in both browser and Node so optimistic edits and tests share one implementation.
import { MAX_HTML } from './carousel-doc'

export type HtmlTextSlot = {
  /** Editable plain text, with `<br>` decoded as `\n` and HTML entities unescaped. */
  text: string
  /** Source byte range in the original html string. */
  start: number
  end: number
  /** Preserved horizontal whitespace bordering sibling tags so edits don't glue adjacent words together. */
  leadingSpace: string
  trailingSpace: string
}

export type HtmlColorSlot = {
  /** Normalized lowercase `#rrggbb`. */
  hex: string
  /** Short UI label inferred from where the color first appears. */
  label: string
}

const HEX6 = /^#[0-9a-f]{6}$/i
const MAX_COLOR_SLOTS = 8
const PAINT_ATTRS = new Set(['fill', 'stroke', 'stop-color'])

type Token =
  | { kind: 'tag'; start: number; end: number; name: string; closing: boolean; selfClosing: boolean; raw: string }
  | { kind: 'text'; start: number; end: number; raw: string }

/** Splits sanitized HTML/SVG into tag and text tokens with exact source offsets. */
function tokenize(html: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt === -1) {
      tokens.push({ kind: 'text', start: i, end: html.length, raw: html.slice(i) })
      break
    }
    if (lt > i) tokens.push({ kind: 'text', start: i, end: lt, raw: html.slice(i, lt) })
    // Scan past quoted attribute values to find the closing `>`.
    let j = lt + 1
    let quote: string | null = null
    while (j < html.length) {
      const ch = html[j]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      j++
    }
    if (j >= html.length) {
      tokens.push({ kind: 'text', start: lt, end: html.length, raw: html.slice(lt) })
      break
    }
    const raw = html.slice(lt, j + 1)
    const inner = raw.slice(1, -1).trim()
    const closing = inner.startsWith('/')
    const selfClosing = !closing && inner.endsWith('/')
    const nameMatch = (closing ? inner.slice(1) : inner).match(/^([A-Za-z][\w:-]*)/)
    const name = nameMatch ? nameMatch[1].toLowerCase() : ''
    tokens.push({ kind: 'tag', start: lt, end: j + 1, name, closing, selfClosing, raw })
    i = j + 1
  }
  return tokens
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
}

function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    const lower = body.toLowerCase()
    if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower]
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return match
  })
}

/** Escapes plain text so it can never introduce tags or match attribute-like patterns in `HtmlContent`. */
function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replace(/\r\n|\r|\n/g, '<br />')
}

const isBr = (t: Token): boolean => t.kind === 'tag' && t.name === 'br' && !t.closing

/**
 * Extracts editable text slots from an html layer. Each slot is a contiguous run of text and internal `<br>` tags
 * within the same parent element; `<br>` tags directly bordering sibling elements stay outside the slot so editing a
 * headline never deletes its line break before an italic `<span>`.
 */
export function extractHtmlTextSlots(html: string): HtmlTextSlot[] {
  const tokens = tokenize(html)
  const slots: HtmlTextSlot[] = []
  let i = 0
  while (i < tokens.length) {
    if (tokens[i].kind !== 'text' && !isBr(tokens[i])) {
      i++
      continue
    }
    let j = i
    while (j < tokens.length && (tokens[j].kind === 'text' || isBr(tokens[j]))) j++
    // Trim leading/trailing `<br>` and pure-whitespace text tokens at the boundaries of the run.
    let first = i
    let last = j - 1
    while (first <= last && (isBr(tokens[first]) || (tokens[first].kind === 'text' && tokens[first].raw.trim() === ''))) first++
    while (last >= first && (isBr(tokens[last]) || (tokens[last].kind === 'text' && tokens[last].raw.trim() === ''))) last--
    if (first <= last) {
      let decoded = ''
      for (let k = first; k <= last; k++) {
        const tok = tokens[k]
        decoded += tok.kind === 'text' ? decodeEntities(tok.raw) : '\n'
      }
      const leadMatch = decoded.match(/^[ \t]+/)
      const trailMatch = decoded.match(/[ \t]+$/)
      const leadingSpace = leadMatch ? leadMatch[0] : ''
      const trailingSpace = trailMatch ? trailMatch[0] : ''
      const text = decoded.slice(leadingSpace.length, decoded.length - trailingSpace.length)
      if (text.trim().length > 0) {
        slots.push({ text, start: tokens[first].start, end: tokens[last].end, leadingSpace, trailingSpace })
      }
    }
    i = j
  }
  return slots
}

/** True when the html layer contains at least one editable text slot. */
export const hasHtmlText = (html: string): boolean => extractHtmlTextSlots(html).length > 0

/**
 * Replaces the text of slot `index` with escaped plain text. Returns `null` when the slot does not exist or the
 * resulting markup would exceed `MAX_HTML`.
 */
export function setHtmlTextSlot(html: string, index: number, value: string): string | null {
  const slots = extractHtmlTextSlots(html)
  const slot = slots[index]
  if (!slot) return null
  const prefix = value.length > 0 && !/^[ \t\r\n]/.test(value) ? slot.leadingSpace : ''
  const suffix = value.length > 0 && !/[ \t\r\n]$/.test(value) ? slot.trailingSpace : ''
  const encoded = escapeHtmlText(`${prefix}${value}${suffix}`)
  const next = `${html.slice(0, slot.start)}${encoded}${html.slice(slot.end)}`
  return next.length <= MAX_HTML ? next : null
}

/** Normalizes a matched CSS/SVG color token to lowercase `#rrggbb`, or `null` if translucent or unsupported. */
function normalizeColor(token: string): string | null {
  const s = token.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  const rgb = s.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([01](?:\.\d+)?|\.\d+))?\s*\)$/)
  if (!rgb) return null
  const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  if (r > 255 || g > 255 || b > 255) return null
  if (rgb[4] !== undefined && Number(rgb[4]) !== 1) return null
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

// Not `url(#id)`: an SVG paint reference whose id happens to look like hex.
const COLOR_TOKEN = /(?<!url\(\s*)#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi

function roleForProperty(prop: string): string {
  const p = prop.trim().toLowerCase()
  if (p === 'color') return 'Text'
  if (p === 'background' || p === 'background-color') return 'Background'
  if (p.startsWith('border') || p === 'outline') return 'Border'
  if (p === 'fill') return 'Fill'
  if (p === 'stroke') return 'Stroke'
  if (p === 'stop-color') return 'Gradient'
  return 'Color'
}

type AttrMatch = { name: string; valueStart: number; valueEnd: number; value: string }

/** Finds `name="value"` or `name='value'` attributes inside an opening tag token, with offsets relative to `html`. */
function parseTagAttrs(tag: Extract<Token, { kind: 'tag' }>): AttrMatch[] {
  if (tag.closing || !tag.name) return []
  const attrs: AttrMatch[] = []
  const re = /\b([A-Za-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tag.raw))) {
    const quoteChar = m[2] !== undefined ? '"' : "'"
    const value = m[2] ?? m[3] ?? ''
    const valueStart = tag.start + m.index + m[0].indexOf(quoteChar) + 1
    attrs.push({ name: m[1].toLowerCase(), valueStart, valueEnd: valueStart + value.length, value })
  }
  return attrs
}

/**
 * Extracts unique solid colors from inline `style` and SVG paint attributes (`fill`, `stroke`, `stop-color`),
 * normalized to lowercase `#rrggbb`. Never reads text content.
 */
export function extractHtmlColors(html: string): HtmlColorSlot[] {
  const seen = new Map<string, string>()
  const record = (token: string, prop: string) => {
    if (seen.size >= MAX_COLOR_SLOTS) return
    const hex = normalizeColor(token)
    if (hex && !seen.has(hex)) seen.set(hex, roleForProperty(prop))
  }

  for (const tok of tokenize(html)) {
    if (tok.kind !== 'tag' || tok.closing) continue
    for (const attr of parseTagAttrs(tok)) {
      if (attr.name === 'style') {
        for (const decl of attr.value.split(';')) {
          const colon = decl.indexOf(':')
          if (colon === -1) continue
          const prop = decl.slice(0, colon)
          const val = decl.slice(colon + 1)
          for (const m of val.matchAll(COLOR_TOKEN)) record(m[0], prop)
        }
      } else if (PAINT_ATTRS.has(attr.name)) {
        for (const m of attr.value.matchAll(COLOR_TOKEN)) record(m[0], attr.name)
      }
    }
  }

  const counts = new Map<string, number>()
  for (const role of seen.values()) counts.set(role, (counts.get(role) ?? 0) + 1)
  const used = new Map<string, number>()
  return [...seen.entries()].map(([hex, role]) => {
    if ((counts.get(role) ?? 0) <= 1) return { hex, label: role }
    const n = (used.get(role) ?? 0) + 1
    used.set(role, n)
    return { hex, label: `${role} ${n}` }
  })
}

/**
 * Replaces every occurrence of `fromHex` with `toHex` inside inline `style` and SVG paint attributes only. Never
 * touches text content. Returns `null` when either color is invalid or the result would exceed `MAX_HTML`.
 */
export function replaceHtmlColor(html: string, fromHex: string, toHex: string): string | null {
  if (!HEX6.test(fromHex) || !HEX6.test(toHex)) return null
  const from = fromHex.toLowerCase()
  const to = toHex.toLowerCase()
  if (from === to) return html

  const edits: { start: number; end: number; value: string }[] = []
  for (const tok of tokenize(html)) {
    if (tok.kind !== 'tag' || tok.closing) continue
    for (const attr of parseTagAttrs(tok)) {
      if (attr.name !== 'style' && !PAINT_ATTRS.has(attr.name)) continue
      for (const m of attr.value.matchAll(COLOR_TOKEN)) {
        if (m.index === undefined) continue
        if (normalizeColor(m[0]) === from) {
          edits.push({ start: attr.valueStart + m.index, end: attr.valueStart + m.index + m[0].length, value: to })
        }
      }
    }
  }
  if (edits.length === 0) return html

  let out = ''
  let cursor = 0
  for (const edit of edits) {
    out += html.slice(cursor, edit.start) + edit.value
    cursor = edit.end
  }
  out += html.slice(cursor)
  return out.length <= MAX_HTML ? out : null
}
