import { describe, expect, it } from 'vitest'
import {
  changelogImageR2Key,
  changelogImageRef,
  changelogImageSrc,
  isExternal,
  parseBody,
  parseRelease,
  rewriteChangelogImageUrls,
  videoEmbed,
  type Span,
} from './changelog'
import { siteConfig } from './site'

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

describe('changelog image URLs', () => {
  it('maps public and draft prefixes to the same relative key', () => {
    expect(changelogImageRef('/site/changelog/v1-6/a.webp')).toEqual({ relative: 'v1-6/a.webp' })
    expect(changelogImageRef('/changelog-draft-media/v1-6/a.webp')).toEqual({ relative: 'v1-6/a.webp' })
    expect(changelogImageRef('/site/founder/x.jpg')).toBeNull()
    expect(changelogImageSrc('v1-6/a.webp', true)).toBe('/changelog-draft-media/v1-6/a.webp')
    expect(changelogImageR2Key('v1-6/a.webp', true)).toBe('changelog-drafts/v1-6/a.webp')
    expect(changelogImageR2Key('v1-6/a.webp', false)).toBe('site/changelog/v1-6/a.webp')
  })

  it('rewrites public image URLs to the draft prefix and back, without touching other paths', () => {
    const body = '![a](/site/changelog/v1-6/a.webp =10x10)\n\nsee /site/founder/x.jpg'
    const draft = rewriteChangelogImageUrls(body, true)
    expect(draft).toBe('![a](/changelog-draft-media/v1-6/a.webp =10x10)\n\nsee /site/founder/x.jpg')
    expect(rewriteChangelogImageUrls(draft, false)).toBe(body)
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

describe('parseBody links', () => {
  const t = (text: string): Span => ({ text })
  const code = (text: string): Span => ({ text, style: 'code' })
  const bold = (text: string): Span => ({ text, style: 'bold' })
  const link = (href: string, ...label: Span[]): Span => ({ href, label: label.length ? label : [{ text: 'x' }] })
  const paragraph = (...spans: Span[]) => ({ kind: 'paragraph', spans })

  it.each(['https://a.test/p?q=1&r=2#s', 'http://a.test', '/pricing', '/'])('links %s', (href) => expect(parseBody(`[x](${href})`)).toEqual([paragraph(link(href))]))

  it.each<[string, Span[]]>([
    ['see [x](/a) and [x](/b).', [t('see '), link('/a'), t(' and '), link('/b'), t('.')]],
    ['[**bold** and `code`](/a)', [link('/a', bold('bold'), t(' and '), code('code'))]],
    ['**b**[x](/a)`c`', [bold('b'), link('/a'), code('c')]],
    ['`[x](/a)`', [code('[x](/a)')]],
    ['[x](/a) then `open', [link('/a'), t(' then `open')]],
    ['[x](/a) then **open', [link('/a'), t(' then **open')]],
    ['![a](/a.webp)[x](/a)', [t('![a](/a.webp)'), link('/a')]],
    ['see ![a](https://a.test/a.png) here', [t('see ![a](https://a.test/a.png) here')]],
    ['[![a](/a.webp)](https://a.test)', [t('[![a](/a.webp)](https://a.test)')]],
  ])('reads %s', (body, spans) => expect(parseBody(body)).toEqual([paragraph(...spans)]))

  it('links inside a list item', () => {
    expect(parseBody('- see [x](/a)')).toEqual([{ kind: 'list', items: [[t('see '), link('/a')]] }])
  })

  it('keeps an image block, then links the next block', () => {
    expect(parseBody('![a](/a.webp)\n\n[x](/a)')).toEqual([{ kind: 'image', src: '/a.webp', alt: 'a' }, paragraph(link('/a'))])
  })

  it.each([
    '[x](javascript:alert(1))',
    '[x](javascript:void)',
    '[x](JaVaScRiPt:void)',
    '[x]( javascript:void)',
    '[x](java\tscript:void)',
    '[x](data:text/html,hi)',
    '[x](vbscript:msgbox)',
    '[x](mailto:a@a.test)',
    '[x](//evil.com)',
    '[x](/\\evil.com)',
    '[x](/\t/evil.com)',
    '[x](javascript%3Avoid)',
    '[x](&#106;avascript:void)',
    '[x](javascript://%0aalert(1))',
    '[x](ftp://a.test)',
    '[x](HTTPS://a.test)',
    '[x](evil.com)',
    '[x]',
    '[x](',
    '[x]()',
    '[](https://a.test)',
    '[x] (https://a.test)',
    '[x](https://a.test',
    '[x](https://a.test "title")',
  ])('keeps %j as text', (body) => expect(parseBody(body)).toEqual([paragraph(t(body))]))
})

describe('isExternal', () => {
  it.each([
    [`${siteConfig.url}/pricing`, false],
    [`https://www.${siteConfig.host}`, false],
    ['/pricing', false],
    ['https://a.test/x', true],
    [`https://${siteConfig.host}.evil.com`, true],
    [`https://${siteConfig.host}@evil.com`, true],
    ['https://%', true],
  ])('%s is %s', (href, external) => expect(isExternal(href)).toBe(external))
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
