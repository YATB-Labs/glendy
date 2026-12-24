import { beforeEach, describe, expect, it, vi } from 'vitest'
import { entriesIn } from '../../scripts/content-translations'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { listReleases } = await import('./changelog')
const { Route } = await import('#/routes/changelog_.rss[.]xml')

describe('listReleases', () => {
  beforeEach(() => {
    harness.current = migratedDrizzle()
  })

  it('returns nothing before the first entry is published', async () => {
    expect(await listReleases()).toEqual([])
  })

  it('lists newest first, by version within a day, and filters and limits', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body) VALUES
        ('nine', 'nine', '2026-12-01', 'v0.9', '["Editor"]', 's', '[]', 1, 'b'),
        ('ten', 'ten', '2026-12-01', 'v0.10', '["Editor","Publishing"]', 's', '[7]', 1, '- b'),
        ('hidden', 'hidden', '2026-12-02', 'v1.0', '["Editor"]', 's', '[]', 0, 'b');
    `)
    expect((await listReleases()).map((r) => r.slug)).toEqual(['hidden', 'ten', 'nine'])
    expect(await listReleases({ inApp: true, limit: 1 })).toEqual([
      { slug: 'ten', title: 'ten', date: '2026-12-01', version: 'v0.10', category: ['Editor', 'Publishing'], summary: 's', shortVideoUrl: null, longVideoUrl: null, prNumbers: [7], inApp: true, body: '- b', lang: 'en', langs: ['en'] },
    ])
  })
})

describe('listReleases in a language', () => {
  beforeEach(() => {
    harness.current = migratedDrizzle()
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body) VALUES
        ('glendy-is-here', 'glendy 1.0', '2026-12-22', 'v1.0', '["Editor"]', 's', '[7]', 1, 'b'),
        ('english-only', 'only', '2026-12-01', 'v0.9', '["Editor"]', 's', '[]', 1, 'b');
    `)
  })

  it('takes an entry’s words from its translation, and English where there is none', async () => {
    const [translated, english] = await listReleases({ lang: 'es' })
    expect(translated).toMatchObject({ slug: 'glendy-is-here', lang: 'es', date: '2026-12-22', prNumbers: [7] })
    expect(translated.title).toContain('ya está aquí')
    expect(translated.langs).toContain('es')
    expect(english).toMatchObject({ slug: 'english-only', title: 'only', lang: 'en', langs: ['en'] })
  })
})

describe('the changelog feed', () => {
  beforeEach(() => {
    harness.current = migratedDrizzle()
  })

  it('gives an image an absolute URL, its size when known, and escaped alt text', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body) VALUES
        ('pics', 'pics', '2026-12-01', 'v1.0', '["Editor"]', 's', '[]', 1, '![a "b" & <c>](/changelog/v1.0/a.webp =800x600)

![](/b.webp)');
    `)
    const { GET } = Route.options.server!.handlers as { GET: () => Promise<Response> }
    expect(await (await GET()).text()).toContain(
      '<p><img src="https://glendy.ai/changelog/v1.0/a.webp" alt="a &quot;b&quot; &amp; &lt;c&gt;" width="800" height="600"></p><p><img src="https://glendy.ai/b.webp" alt=""></p>',
    )
  })

  it('holds the whole English entry, which the localization workflow reads back from it', async () => {
    const body = 'it\'s "quoted" & <plain>.\n\n![a "b"](/site/a.webp =800x600)\n\n- **bold & code:** `a<b>`\n- two\n\nend'
    harness.current.sqlite
      .prepare(`INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body) VALUES ('one', 'a & b', '2026-12-01', 'v1.0', '["Editor"]', 'short.', '[]', 1, ?)`)
      .run(body)
    const { GET } = Route.options.server!.handlers as { GET: () => Promise<Response> }
    expect(entriesIn(await (await GET()).text())).toEqual(new Map([['one', { title: 'a & b', summary: 'short.', body }]]))
  })
})
