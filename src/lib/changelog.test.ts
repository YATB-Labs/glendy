import { describe, expect, it } from 'vitest'
import { parseRelease, releases, videoEmbed } from './changelog'

const file = (fields: string, body = '- one') => `---\n${fields}\n---\n${body}\n`
const FIELDS = `title: a title: with a colon
date: 2026-12-19
version: v0.42
category: [MCP & Agents, Editor]
summary: short.
shortVideoUrl:
longVideoUrl: https://youtu.be/abc123
prNumbers: [229, 228]
inApp: true`

describe('parseRelease', () => {
  it('reads frontmatter, leaves empty values out, and splits the body into blocks', () => {
    const release = parseRelease('/content/changelog/2026-12-19-my-entry.md', file(FIELDS, 'intro with `code`\nand more.\n\n- **bold** first\n- second'))
    expect(release).toMatchObject({
      slug: 'my-entry',
      title: 'a title: with a colon',
      category: ['MCP & Agents', 'Editor'],
      prNumbers: [229, 228],
      inApp: true,
      longVideoUrl: 'https://youtu.be/abc123',
    })
    expect(release.shortVideoUrl).toBeUndefined()
    expect(release.body).toEqual([
      { kind: 'paragraph', spans: [{ text: 'intro with ' }, { text: 'code', style: 'code' }, { text: ' and more.' }] },
      { kind: 'list', items: [[{ text: 'bold', style: 'bold' }, { text: ' first' }], [{ text: 'second' }]] },
    ])
  })

  it('throws on a bad category, a missing field, or a bad file name', () => {
    expect(() => parseRelease('2026-12-19-x.md', file(FIELDS.replace('Editor', 'Billing')))).toThrow(/category/)
    expect(() => parseRelease('2026-12-19-x.md', file(FIELDS.replace('summary: short.', '')))).toThrow(/summary/)
    expect(() => parseRelease('notes.md', file(FIELDS))).toThrow(/yyyy-mm-dd/)
  })
})

describe('releases', () => {
  it('loads every bundled entry, newest first, with unique slugs and versions', () => {
    expect(releases.length).toBeGreaterThan(0)
    expect(new Set(releases.map((r) => r.slug)).size).toBe(releases.length)
    expect(new Set(releases.map((r) => r.version)).size).toBe(releases.length)
    const versions = releases.map((r) => Number(r.version.split('.')[1]))
    expect(versions).toEqual([...versions].sort((a, b) => b - a))
  })
})

describe('videoEmbed', () => {
  it.each([
    ['https://www.youtube.com/watch?v=abc123', 'https://www.youtube-nocookie.com/embed/abc123'],
    ['https://youtu.be/abc123', 'https://www.youtube-nocookie.com/embed/abc123'],
    ['https://youtube.com/shorts/abc123', 'https://www.youtube-nocookie.com/embed/abc123'],
    ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
  ])('embeds %s', (url, src) => expect(videoEmbed(url)).toEqual({ kind: 'iframe', src }))

  it('plays any other URL as a file', () => {
    expect(videoEmbed('https://cdn.example.com/release.mp4')).toEqual({ kind: 'file', src: 'https://cdn.example.com/release.mp4' })
  })
})
