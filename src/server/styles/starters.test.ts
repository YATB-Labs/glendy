import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations, migratedDb, migratedDrizzle } from '#/server/db/test-db'
import { STARTER_STYLES } from './starter-catalog'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
const r2 = { deleted: [] as string[] }
Object.assign(env, { MEDIA: { get: async (key: string) => (['starter-styles/split-dialogue/v3/slide-01.jpg', 'brands/b1/library/up_1'].includes(key) ? { key } : null), delete: async (key: string) => void r2.deleted.push(key), list: async () => ({ objects: [], truncated: false }) } })

const { addStarterStyles, isStarterAssetKey, starterAssetPath, starterSlide } = await import('./starters')
const { deleteStyle, getStyle, listStyles, removeStyleImage, restoreStarters, styleSnapshot } = await import('./styles')
const { saveBrand } = await import('#/server/brands')

const dana = { userId: 'u1' }
const titles = STARTER_STYLES.map((s) => s.title)

async function library() {
  const result = await listStyles(dana, {})
  if (!result.ok) throw new Error(result.error)
  return result
}

describe('starter styles', () => {
  beforeEach(() => {
    r2.deleted = []
    harness.current = migratedDrizzle()
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
    `)
  })

  it('refreshes untouched copies in place and leaves customized starters alone', () => {
    const { sqlite } = harness.current
    const insertStyle = sqlite.prepare(`INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, starter_slug, instructions, created_at, updated_at)
      VALUES (?, 'b1', 'u1', ?, ?, ?, 1, ?)`)
    const insertImage = sqlite.prepare(`INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height)
      VALUES (?, ?, ?, ?, ?, 'image/jpeg', 123, 1086, 1448)`)
    const originals = [
      ['split-dialogue', 7, 'Podcast\nOptional minimal uppercase brand watermark in the top-right corner, ending on a single-panel editorial CTA slide.'],
      ['editorial-guide', 9, 'Guide; close on a centered CTA slide.'],
      ['editorial-spotlight', 10, 'Spotlight'],
      ['scrapbook-editorial', 9, 'Use expressive dark espresso-brown condensed serif headlines (italic on slide 1, upright on body slides).\nSlide 1 pairs the large italic headline at the top with a crisp white-outlined centered cutout and subtle accent hearts.'],
    ] as const
    for (const [slug, count, instructions] of originals) {
      insertStyle.run(slug, slug, slug, instructions, 1)
      for (let i = 0; i < count; i++) {
        const name = `slide-${String(i + 1).padStart(2, '0')}.jpg`
        const id = `${slug}-${i}`
        insertImage.run(id, slug, i, `asset:/starter-styles/${slug}/${name}#${id}`, name)
      }
    }
    const slides = (slug: string) => sqlite.prepare('SELECT ordinal, file_name, r2_key, size_bytes FROM carousel_style_image WHERE style_id = ? ORDER BY ordinal').all(slug)
    const migrate = () => applyMigrations(sqlite, ['0084_refresh_starter_slides.sql', '0089_starter_work_photos.sql'])
    sqlite.exec('SAVEPOINT original')
    migrate()
    applyMigrations(sqlite, ['0089_starter_work_photos.sql'])
    for (const [slug] of originals) {
      const starter = STARTER_STYLES.find((s) => s.slug === slug)!
      const offset = slug === 'scrapbook-editorial' ? 1 : 0
      expect(slides(slug)).toEqual(starter.slides.map((s, i) => ({
        ordinal: i, file_name: s.fileName, r2_key: `asset:${s.path}#${slug}-${i + offset}`, size_bytes: s.sizeBytes,
      })))
    }
    expect(sqlite.prepare('SELECT instructions FROM carousel_style ORDER BY starter_slug').all()).toEqual([{ instructions: 'Guide.' }, { instructions: 'Spotlight' }, { instructions: 'Use upright espresso-brown serif headlines with occasional italic emphasis. Start with the same photo layout as the body slides.' }, { instructions: 'Podcast' }])

    sqlite.exec('ROLLBACK TO original; UPDATE carousel_style SET updated_at = 2')
    const before = originals.map(([slug]) => slides(slug))
    migrate()
    expect(originals.map(([slug]) => slides(slug))).toEqual(before)
    for (const [slug, , instructions] of originals) {
      expect(sqlite.prepare('SELECT instructions FROM carousel_style WHERE id = ?').get(slug)).toEqual({ instructions })
    }
  })

  it('gives a new brand every starter, in catalog order, with nothing left to offer', async () => {
    await addStarterStyles('b1', 'u1')
    const { styles, starters } = await library()
    expect(styles.map((s) => s.title)).toEqual(titles)
    expect(styles.map((s) => s.imageCount)).toEqual(STARTER_STYLES.map((s) => s.slides.length))
    expect(starters).toEqual([])

    // The draft model reads the one shared R2 copy of each slide; the library shows the same copy.
    const snap = await styleSnapshot('b1', styles[0].id)
    expect(snap?.references.map((r) => r.key)).toEqual(STARTER_STYLES[0].slides.map((slide) => slide.path.slice(1)))
    const [row] = harness.current.sqlite.prepare(`select r2_key as key from carousel_style_image where style_id = '${styles[0].id}' and ordinal = 0`).all() as { key: string }[]
    expect(isStarterAssetKey(row.key) && starterAssetPath(row.key)).toBe('/starter-styles/split-dialogue/v3/slide-01.jpg')
    const style = await getStyle(dana, { styleId: styles[0].id })
    expect(style.ok && style.style.starter).toBe(true)
  })

  it('serves a slide to anyone, and nothing outside starter-styles/', async () => {
    const slide = STARTER_STYLES[0].slides[0].path.replace('/starter-styles/', '')
    expect(await starterSlide(slide)).toEqual({ ok: true, object: { key: 'starter-styles/split-dialogue/v3/slide-01.jpg' } })
    for (const path of ['../brands/b1/library/up_1', 'brands/b1/library/up_1', '']) expect(await starterSlide(path)).toEqual({ ok: false, error: 'not_found' })
  })

  it('gives a brand made in onboarding the starters once, and not again on a rename', async () => {
    harness.current.sqlite.exec(`INSERT INTO user (id, name, email, email_verified) VALUES ('u3', 'Kim', 'kim@example.com', 1);`)
    expect(await saveBrand({ userId: 'u3' }, { name: 'Kim Studio' })).toEqual({ ok: true })
    expect(await saveBrand({ userId: 'u3' }, { name: 'Kim Studio' })).toEqual({ ok: true })
    expect(await saveBrand({ userId: 'u3' }, { name: 'Kim Makes' })).toEqual({ ok: true })
    const titles = harness.current.sqlite.prepare("select s.title from carousel_style s join brand b on b.id = s.brand_id where b.owner_user_id = 'u3' order by s.updated_at desc").all()
    expect(titles.map((r) => (r as { title: string }).title)).toEqual(STARTER_STYLES.map((s) => s.title))
  })

  it('offers a deleted starter back, restores only the one asked for, and is idempotent', async () => {
    await addStarterStyles('b1', 'u1')
    const { styles } = await library()
    const spotlight = styles.find((s) => s.title === 'Editorial Spotlight')!
    const guide = styles.find((s) => s.title === 'Editorial Photo Guide')!
    await deleteStyle(dana, { styleId: spotlight.id })
    await deleteStyle(dana, { styleId: guide.id })
    expect(r2.deleted).toEqual([])

    const offered = (await library()).starters
    expect(offered.map((s) => s.slug)).toEqual(['editorial-guide', 'editorial-spotlight'])
    expect(offered[1]).toEqual({
      slug: 'editorial-spotlight',
      title: 'Editorial Spotlight',
      slideCount: 9,
      covers: ['/starter-styles/editorial-spotlight/v3/slide-01.jpg', '/starter-styles/editorial-spotlight/v3/slide-02.jpg', '/starter-styles/editorial-spotlight/v3/slide-03.jpg'],
    })

    const restored = await restoreStarters(dana, { slugs: ['editorial-spotlight'] })
    expect(restored.ok && restored.styleIds).toHaveLength(1)
    expect(await restoreStarters(dana, { slugs: ['editorial-spotlight'] })).toEqual({ ok: true, styleIds: [] })
    expect((await library()).starters.map((s) => s.slug)).toEqual(['editorial-guide'])

    expect((await restoreStarters(dana, {})).ok).toBe(true)
    const after = await library()
    expect(after.starters).toEqual([])
    expect(after.styles.map((s) => s.title).sort()).toEqual([...titles].sort())
  })

  it('offers every starter to a brand that predates them, and refuses past the style limit', async () => {
    expect((await library()).starters).toHaveLength(STARTER_STYLES.length)
    harness.current.sqlite.exec(
      Array.from({ length: 47 }, (_, i) => `INSERT INTO carousel_style (id, brand_id, created_by_user_id, title) VALUES ('s${i}', 'b1', 'u1', 'Mine ${i}');`).join('\n'),
    )
    expect(await restoreStarters(dana, {})).toEqual({ ok: false, error: 'too_many_styles' })
    expect((await restoreStarters(dana, { slugs: ['clean-breakdown'] })).ok).toBe(true)
  })

  it("refuses another user's brand", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u2', 'Eve', 'eve@example.com', 1);
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Eve Studio');
    `)
    expect(await restoreStarters(dana, { brandId: 'b2' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('removes a starter slide without touching R2, and seeds two brands without r2_key conflicts', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u2', 'Eve', 'eve@example.com', 1);
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Eve Studio');
    `)
    await addStarterStyles('b1', 'u1')
    await addStarterStyles('b2', 'u2')
    const [first] = (await library()).styles
    expect(await removeStyleImage(dana, { styleId: first.id, imageId: first.fan[0].id })).toEqual({ ok: true })
    expect((await library()).styles[0].imageCount).toBe(STARTER_STYLES[0].slides.length - 1)
    expect(r2.deleted).toEqual([])
  })

  it("migrations 0083 and 0084 update an untouched Split-Screen Podcast copy and leave a creator's edit and their other styles alone", () => {
    const current = STARTER_STYLES[0].instructions
    const original = [...current.split('\n').slice(0, 4), 'Optional minimal uppercase brand watermark in the top-right corner, ending on a single-panel editorial CTA slide.'].join('\n')
    const { db, pending } = migratedDb({ before: '0083' })
    db.exec("INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1)")
    const brand = db.prepare("INSERT INTO brand (id, owner_user_id, name) VALUES (?, 'u1', ?)")
    const style = db.prepare("INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions, starter_slug, created_at, updated_at) VALUES (?, ?, 'u1', ?, ?, ?, 1000, ?)")
    for (const id of ['b1', 'b2']) brand.run(id, id)
    style.run('untouched', 'b1', 'Split-Screen Podcast', original, 'split-dialogue', 1000)
    style.run('edited', 'b2', 'Split-Screen Podcast', `${original} Mine.`, 'split-dialogue', 1001)
    style.run('own', 'b1', 'My podcast', original, null, 1000)
    applyMigrations(db, pending)
    applyMigrations(db, pending.slice(0, 1))
    const rows = db.prepare('SELECT id, instructions, updated_at AS at FROM carousel_style ORDER BY id').all().map((r) => ({ ...r }))
    expect(rows).toEqual([
      { id: 'edited', instructions: `${original} Mine.`, at: 1001 },
      { id: 'own', instructions: original, at: 1000 },
      { id: 'untouched', instructions: current, at: 1000 },
    ])
  })
})
