import { beforeEach, describe, expect, it, vi } from 'vitest'
import { entriesIn } from '../../scripts/content-translations'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('cloudflare:workers', () => ({ env: { INTERNAL_ADMIN_EMAILS: 'staff@glendy.test' } }))

const { getWhatsNew, listChangelogPage, listReleases, markWhatsNewSeen } = await import('./changelog')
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
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, published_at) VALUES
        ('nine', 'nine', '2026-12-01', 'v0.9', '["Editor"]', 's', '[]', 1, 'b', 1),
        ('ten', 'ten', '2026-12-01', 'v0.10', '["Editor","Publishing"]', 's', '[7]', 1, '- b', 1),
        ('hidden', 'hidden', '2026-12-02', 'v1.0', '["Editor"]', 's', '[]', 0, 'b', 1);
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
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, published_at) VALUES
        ('glendy-is-here', 'glendy 1.0', '2026-12-22', 'v1.0', '["Editor"]', 's', '[7]', 1, 'b', 1),
        ('english-only', 'only', '2026-12-01', 'v0.9', '["Editor"]', 's', '[]', 1, 'b', 1);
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

describe('What’s new', () => {
  const publish = (slug: string, at: number, inApp = 1) =>
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, created_at, published_at) VALUES
        ('${slug}', 't', '2026-12-01', 'v1.${at}', '["Editor"]', 's', '[]', ${inApp}, 'b', ${at}, ${at});
    `)
  const onboard = (userId: string, at: number) =>
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email) VALUES ('${userId}', 'n', '${userId}@example.com');
      INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('${userId}', 'n', (SELECT code FROM use_case LIMIT 1), ${at});
    `)
  const unread = async (userId: string) => (await getWhatsNew({ userId }, {})).unread
  const mark = (userId: string, slug: string) => markWhatsNewSeen({ userId }, { slug })

  beforeEach(() => {
    harness.current = migratedDrizzle()
    onboard('ada', 1000)
  })

  it('is unread only for a release published after the user finished onboarding', async () => {
    expect(await unread('ada')).toBe(false)
    publish('one', 2000)
    onboard('bob', 3000)
    expect(await unread('ada')).toBe(true)
    expect(await unread('bob')).toBe(false)
    expect(await unread('nobody')).toBe(false)
  })

  it('stays read once marked, until a newer in-app release, and for that user only', async () => {
    onboard('bob', 1000)
    publish('one', 2000)
    await mark('ada', 'one')
    expect(await mark('ada', 'one')).toEqual({ ok: true })
    expect(await unread('ada')).toBe(false)
    expect(await unread('bob')).toBe(true)
    publish('web-only', 3000, 0)
    expect(await unread('ada')).toBe(false)
    publish('two', 4000)
    expect(await unread('ada')).toBe(true)
  })

  it('counts from the publish time of the release marked, and never moves back', async () => {
    publish('one', 2000)
    publish('two', 3000)
    await mark('ada', 'one')
    expect(await unread('ada')).toBe(true)
    await mark('ada', 'two')
    await mark('ada', 'one')
    expect(await unread('ada')).toBe(false)
  })

  it('refuses a release that does not exist', async () => {
    expect(await mark('ada', 'gone')).toEqual({ ok: false, error: 'not_found' })
  })

  it('ignores drafts until they are published, then counts from publish time, not created_at', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, created_at, published_at) VALUES
        ('drafty', 't', '2026-12-01', 'v9.1', '["Editor"]', 's', '[]', 1, 'b', 500, NULL);
    `)
    expect(await unread('ada')).toBe(false)
    expect((await getWhatsNew({ userId: 'ada' }, {})).releases.map((r) => r.slug)).toEqual([])
    expect(await mark('ada', 'drafty')).toEqual({ ok: false, error: 'not_found' })
    harness.current.sqlite.exec(`UPDATE changelog_entry SET published_at = 4000 WHERE slug = 'drafty'`)
    expect(await unread('ada')).toBe(true)
  })
})

describe('listChangelogPage drafts', () => {
  const insert = (slug: string, published: boolean) =>
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, published_at) VALUES
        ('${slug}', '${slug}', '2026-12-01', 'v8.${slug === 'live' ? 1 : 2}', '["Editor"]', 's', '[]', 1, '![x](/changelog-draft-media/x.webp)', ${published ? 1 : 'NULL'});
    `)

  beforeEach(() => {
    harness.current = migratedDrizzle()
    insert('live', true)
    insert('secret', false)
  })

  it('hides drafts from the public list, the page, localized pages, and a customer email', async () => {
    expect((await listReleases()).map((r) => r.slug)).toEqual(['live'])
    expect((await listChangelogPage(null, {})).map((r) => r.slug)).toEqual(['live'])
    expect((await listChangelogPage({ email: 'owner@brand.test' }, {})).map((r) => r.slug)).toEqual(['live'])
    expect((await listChangelogPage({ email: 'staff@glendy.test' }, { lang: 'es' })).map((r) => r.slug)).toEqual(['live'])
    const feed = await (await (Route.options.server!.handlers as { GET: () => Promise<Response> }).GET()).text()
    expect(feed).toContain('live')
    expect(feed).not.toContain('secret')
  })

  it('shows labeled drafts on English /changelog only for an internal admin', async () => {
    expect((await listChangelogPage({ email: 'staff@glendy.test' }, {})).map((r) => [r.slug, r.draft])).toEqual([
      ['secret', true],
      ['live', undefined],
    ])
  })
})

describe('the changelog feed', () => {
  beforeEach(() => {
    harness.current = migratedDrizzle()
  })

  it('gives an image an absolute URL, its size when known, and escaped alt text', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, published_at) VALUES
        ('pics', 'pics', '2026-12-01', 'v1.0', '["Editor"]', 's', '[]', 1, '![a "b" & <c>](/changelog/v1.0/a.webp =800x600)

![](/b.webp)', 1);
    `)
    const { GET } = Route.options.server!.handlers as { GET: () => Promise<Response> }
    expect(await (await GET()).text()).toContain(
      '<p><img src="https://glendy.ai/changelog/v1.0/a.webp" alt="a &quot;b&quot; &amp; &lt;c&gt;" width="800" height="600"></p><p><img src="https://glendy.ai/b.webp" alt=""></p>',
    )
  })

  const feedOf = async (body: string) => {
    harness.current.sqlite
      .prepare(`INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, published_at) VALUES ('links', 't', '2026-12-01', 'v1.0', '["Editor"]', 's', '[]', 1, ?, 1)`)
      .run(body)
    const { GET } = Route.options.server!.handlers as { GET: () => Promise<Response> }
    return (await GET()).text()
  }

  it.each([
    ['[a <b> & "c"](https://a.test/?q="1"&r=2)', '<p><a href="https://a.test/?q=&quot;1&quot;&amp;r=2">a &lt;b&gt; &amp; &quot;c&quot;</a></p>'],
    ['[**b** `c`](/pricing)', '<p><a href="https://glendy.ai/pricing"><strong>b</strong> <code>c</code></a></p>'],
  ])('writes the link %s', async (body, html) => expect(await feedOf(body)).toContain(html))

  it('keeps a link to an unsafe URL as text', async () => {
    expect(await feedOf('[x](javascript:alert(1))')).toContain('<p>[x](javascript:alert(1))</p>')
  })

  it('holds the whole English entry, which the localization workflow reads back from it', async () => {
    const body = 'it\'s "quoted" & <plain>.\n\n![a "b"](/site/a.webp =800x600)\n\n- **bold & code:** `a<b>`\n- two, [**bold** `code`](https://a.test/?a=1&b=2)\n\nend'
    harness.current.sqlite
      .prepare(`INSERT INTO changelog_entry (slug, title, date, version, category, summary, pr_numbers, in_app, body, published_at) VALUES ('one', 'a & b', '2026-12-01', 'v1.0', '["Editor"]', 'short.', '[]', 1, ?, 1)`)
      .run(body)
    const { GET } = Route.options.server!.handlers as { GET: () => Promise<Response> }
    expect(entriesIn(await (await GET()).text())).toEqual(new Map([['one', { title: 'a & b', summary: 'short.', body }]]))
  })
})
