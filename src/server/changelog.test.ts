import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { listReleases } = await import('./changelog')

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
      { slug: 'ten', title: 'ten', date: '2026-12-01', version: 'v0.10', category: ['Editor', 'Publishing'], summary: 's', shortVideoUrl: null, longVideoUrl: null, prNumbers: [7], inApp: true, body: '- b' },
    ])
  })
})
