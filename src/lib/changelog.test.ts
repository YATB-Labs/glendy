import { describe, expect, it } from 'vitest'
import { parseBody, parseRelease, videoEmbed } from './changelog'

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
  it('reads frontmatter, leaves empty values out, and the body splits into blocks', () => {
    const release = parseRelease('drafts/2026-12-19-my-entry.md', file(FIELDS, 'intro with `code`\nand more.\n\n- **bold** first\n- second'))
    expect(release).toMatchObject({
      slug: 'my-entry',
      title: 'a title: with a colon',
      category: ['MCP & Agents', 'Editor'],
      prNumbers: [229, 228],
      inApp: true,
      longVideoUrl: 'https://youtu.be/abc123',
    })
    expect(release.shortVideoUrl).toBeUndefined()
    expect(parseBody(release.body)).toEqual([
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

describe('parseBody images', () => {
  it('reads a block that is only a same-origin image, with and without a size', () => {
    expect(parseBody('![The editor](/changelog/v1.0/editor-2.webp =1634x1604)\n\n![](/a.webp)')).toEqual([
      { kind: 'image', src: '/changelog/v1.0/editor-2.webp', alt: 'The editor', width: 1634, height: 1604 },
      { kind: 'image', src: '/a.webp', alt: '' },
    ])
  })

  it.each([
    '![x](//evil.com/x.png)',
    '![x](/\\evil.com/x.png)',
    '![x](https://evil.com/x.png)',
    '![x](javascript:alert(1))',
    '![x](/a"onerror="alert(1).png)',
    '![x](/a b.png)',
    'see ![x](/a.webp) here',
  ])('keeps %s as text', (body) => expect(parseBody(body)).toMatchObject([{ kind: 'paragraph' }]))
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
