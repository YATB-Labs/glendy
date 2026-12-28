import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { LOOKUP_TABLES } from './schema'
import { applyAll, CarouselDoc } from '#/lib/carousel-doc'
import { applyMigrations, migratedDb } from './test-db'

function fresh() {
  const { db } = migratedDb()
  db.prepare(`INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'dana@example.com')`).run()
  return db
}

describe('lookup tables', () => {
  it.each(LOOKUP_TABLES.map(([table, values]) => [getTableConfig(table).name, values] as const))(
    '%s holds exactly its TypeScript tuple',
    (name, values) => {
      const rows = fresh().prepare(`SELECT code FROM ${name} ORDER BY code`).all().map((r) => r.code)
      expect(rows).toEqual([...values].sort())
    },
  )
})

describe('profile', () => {
  it('rejects an unknown use case or referral source', () => {
    const db = fresh()
    const insert = (useCase: string, source: string | null) =>
      db
        .prepare(`INSERT OR REPLACE INTO profile (user_id, display_name, use_case, referral_source) VALUES ('u1', 'Dana', ?, ?)`)
        .run(useCase, source)
    expect(() => insert('creator', 'tiktok')).not.toThrow()
    expect(() => insert('influencer', null)).toThrow(/FOREIGN KEY/)
    expect(() => insert('creator', 'billboard')).toThrow(/FOREIGN KEY/)
  })

  it('migration 0001 keeps existing profiles and maps the old use cases', () => {
    const { db, pending } = migratedDb({ before: '0001' })
    db.exec(`INSERT INTO user (id, name, email) VALUES ('u1', 'A', 'a@x.co'), ('u2', 'B', 'b@x.co'), ('u3', 'C', 'c@x.co')`)
    db.exec(`INSERT INTO profile (user_id, display_name, use_case, product_updates, onboarding_completed_at)
             VALUES ('u1', 'A', 'personal', 1, 5), ('u2', 'B', 'work', 0, 6), ('u3', 'C', 'exploring', 0, NULL)`)
    applyMigrations(db, pending.slice(0, 1))
    expect(db.prepare(`SELECT user_id, use_case, product_updates, onboarding_completed_at, referral_source FROM profile ORDER BY user_id`).all()).toEqual([
      { user_id: 'u1', use_case: 'creator', product_updates: 1, onboarding_completed_at: 5, referral_source: null },
      { user_id: 'u2', use_case: 'manager', product_updates: 0, onboarding_completed_at: 6, referral_source: null },
      { user_id: 'u3', use_case: 'exploring', product_updates: 0, onboarding_completed_at: null, referral_source: null },
    ])
  })
})

describe('brand', () => {
  const insert = (db: ReturnType<typeof fresh>, id: string, name: string) =>
    db.prepare(`INSERT INTO brand (id, owner_user_id, name) VALUES (?, 'u1', ?)`).run(id, name)

  it('rejects a blank name and a duplicate that differs only in case', () => {
    const db = fresh()
    insert(db, 'b1', 'Dana Kim')
    expect(() => insert(db, 'b2', '   ')).toThrow(/CHECK/)
    expect(() => insert(db, 'b2', 'dana kim')).toThrow(/UNIQUE/)
  })

  it('lets two users use the same name, and is deleted with its owner', () => {
    const db = fresh()
    db.exec(`INSERT INTO user (id, name, email) VALUES ('u2', 'Sam', 'sam@example.com')`)
    insert(db, 'b1', 'Studio')
    db.prepare(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Studio')`).run()
    db.exec(`DELETE FROM user WHERE id = 'u1'`)
    expect(db.prepare(`SELECT id FROM brand`).all()).toEqual([{ id: 'b2' }])
  })
})

describe('migration 0002', () => {
  it('maps profiles still holding a retired use case, then removes the retired values', () => {
    const { db, pending } = migratedDb({ before: '0002' })
    db.exec(`INSERT INTO user (id, name, email) VALUES ('u1', 'A', 'a@x.co')`)
    db.exec(`INSERT INTO profile (user_id, display_name, use_case) VALUES ('u1', 'A', 'work')`)
    applyMigrations(db, pending.slice(0, 1))
    expect(db.prepare(`SELECT use_case FROM profile`).all()).toEqual([{ use_case: 'manager' }])
    expect(db.prepare(`SELECT code FROM use_case WHERE code IN ('personal', 'work')`).all()).toEqual([])
  })
})

describe('social connections', () => {
  function connected() {
    const db = fresh()
    db.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'One'), ('b2', 'u1', 'Two')`)
    db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'tiktok', 'union-1')`)
    connect(db, 'c1', 'b1', 'a1')
    return db
  }
  const connect = (db: ReturnType<typeof fresh>, id: string, brandId: string, accountId: string, platform = 'tiktok', status = 'active') =>
    db
      .prepare(
        `INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
         VALUES (?, ?, ?, ?, ?, '', 'u1', 0)`,
      )
      .run(id, brandId, accountId, platform, status)
  const addToken = (db: ReturnType<typeof fresh>, connectionId: string) =>
    db
      .prepare(
        `INSERT INTO connection_token (connection_id, access_token, access_expires_at, refresh_token, refresh_expires_at, issued_at)
         VALUES (?, 'v1.a', 1, 'v1.r', 2, 0)`,
      )
      .run(connectionId)

  it('rejects an unknown platform or status', () => {
    const db = connected()
    expect(() =>
      db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a2', 'myspace', 'x')`),
    ).toThrow(/FOREIGN KEY/)
    expect(() => db.exec(`UPDATE social_connection SET status = 'paused' WHERE id = 'c1'`)).toThrow(/FOREIGN KEY/)
  })

  it('stores each platform account once', () => {
    const db = connected()
    expect(() =>
      db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a2', 'tiktok', 'union-1')`),
    ).toThrow(/UNIQUE/)
  })

  it('connects an account to a brand at most once while live, but allows reconnecting and several per platform', () => {
    const db = connected()
    expect(() => connect(db, 'c2', 'b1', 'a1', 'tiktok', 'needs_reauth')).toThrow(/UNIQUE/)
    db.exec(`UPDATE social_connection SET status = 'disconnected' WHERE id = 'c1'`)
    connect(db, 'c2', 'b1', 'a1')
    db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a2', 'tiktok', 'union-2')`)
    connect(db, 'c3', 'b1', 'a2')
    connect(db, 'c4', 'b2', 'a1')
    expect(db.prepare(`SELECT count(*) AS n FROM social_connection WHERE status = 'active'`).get()).toEqual({ n: 3 })
  })

  it("rejects a connection whose platform differs from its account's", () => {
    const db = connected()
    expect(() => connect(db, 'c2', 'b2', 'a1', 'instagram')).toThrow(/FOREIGN KEY/)
  })

  it('holds tokens only for active connections', () => {
    const db = connected()
    db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a2', 'tiktok', 'union-2')`)
    connect(db, 'c2', 'b1', 'a2', 'tiktok', 'needs_reauth')
    expect(() => addToken(db, 'c2')).toThrow(/requires an active connection/)
    addToken(db, 'c1')
    db.exec(`UPDATE social_connection SET status = 'revoked' WHERE id = 'c1'`)
    expect(db.prepare(`SELECT * FROM connection_token`).all()).toEqual([])
  })

  it('rejects a refresh token without its expiry', () => {
    const db = connected()
    expect(() =>
      db.exec(`INSERT INTO connection_token (connection_id, access_token, refresh_token, issued_at) VALUES ('c1', 'a', 'r', 0)`),
    ).toThrow(/CHECK/)
  })

  it('accepts only an enum as an OAuth return target', () => {
    const db = connected()
    expect(() =>
      db.exec(
        `INSERT INTO oauth_state (state, user_id, brand_id, platform, return_to, expires_at) VALUES ('s', 'u1', 'b1', 'tiktok', 'https://evil.example', 0)`,
      ),
    ).toThrow(/FOREIGN KEY/)
  })

  it('deleting a brand removes its connections and their tokens', () => {
    const db = connected()
    addToken(db, 'c1')
    db.exec(`DELETE FROM brand WHERE id = 'b1'`)
    expect(db.prepare(`SELECT * FROM social_connection`).all()).toEqual([])
    expect(db.prepare(`SELECT * FROM connection_token`).all()).toEqual([])
  })
})

describe('post', () => {
  const withAccount = () => {
    const db = fresh()
    db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'tiktok', 'union-dana')`)
    return db
  }
  const insert = (db: ReturnType<typeof fresh>, id: string, mediaType: string, coverUrl: string | null, expiresAt: number | null) =>
    db
      .prepare(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at, cover_url, cover_url_expires_at)
                VALUES (?, 'tiktok', 'a1', ?, 'https://t.co/x', ?, 1, ?, ?)`)
      .run(id, id, mediaType, coverUrl, expiresAt)

  it('rejects an unknown media type and a cover URL without its expiry', () => {
    const db = withAccount()
    expect(() => insert(db, 'p1', 'video', 'https://cdn/x.jpg', 5)).not.toThrow()
    expect(() => insert(db, 'p2', 'video', null, null)).not.toThrow()
    expect(() => insert(db, 'p3', 'gif', null, null)).toThrow(/FOREIGN KEY/)
    expect(() => insert(db, 'p4', 'video', 'https://cdn/x.jpg', null)).toThrow(/CHECK/)
  })

  it('goes away with its account, along with its snapshots', () => {
    const db = withAccount()
    insert(db, 'p1', 'video', null, null)
    db.exec(`INSERT INTO post_metric_snapshot (post_id, captured_at, view_count) VALUES ('p1', 1, 10)`)
    db.exec(`INSERT INTO account_metric_snapshot (social_account_id, captured_at, follower_count) VALUES ('a1', 1, 10)`)
    db.exec(`DELETE FROM social_account WHERE id = 'a1'`)
    for (const table of ['post', 'post_metric_snapshot', 'account_metric_snapshot']) {
      expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
    }
  })
})

describe('reply rule', () => {
  it('holds a media id exactly when it answers one post', () => {
    const db = fresh()
    db.exec(`
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'instagram', '1');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c1', 'b1', 'a1', 'instagram', 'active', '', 'u1', 0);
    `)
    const insert = (id: string, target: string, media: string | null) =>
      db
        .prepare(`INSERT INTO reply_rule (id, brand_id, connection_id, target, media_id, trigger, status, created_by_user_id) VALUES (?, 'b1', 'c1', ?, ?, 'any_comment', 'active', 'u1')`)
        .run(id, target, media)
    expect(() => insert('r1', 'post', null)).toThrow(/CHECK/)
    expect(() => insert('r2', 'all_posts', '17')).toThrow(/CHECK/)
    expect(() => insert('r3', 'everything', null)).toThrow(/FOREIGN KEY/)
    insert('r4', 'post', '17')
    insert('r5', 'all_posts', null)
  })
})

describe('carousel style', () => {
  function withBrand() {
    const db = fresh()
    db.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana')`)
    return db
  }
  const style = (db: ReturnType<typeof fresh>, id: string, title: string, instructions = '') =>
    db.prepare(`INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES (?, 'b1', 'u1', ?, ?)`).run(id, title, instructions)
  const image = (db: ReturnType<typeof fresh>, id: string, type: string, size: number) =>
    db
      .prepare(`INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height) VALUES (?, 's1', 0, ?, 'a', ?, ?, 10, 10)`)
      .run(id, `k/${id}`, type, size)

  it('rejects a blank or 61-character title and instructions over 4,000 characters, and allows duplicate titles', () => {
    const db = withBrand()
    style(db, 's1', 'Cozy', 'x'.repeat(4000))
    expect(() => style(db, 's2', 'Cozy')).not.toThrow()
    expect(() => style(db, 's3', 'x'.repeat(60))).not.toThrow()
    expect(() => style(db, 's4', '   ')).toThrow(/CHECK/)
    expect(() => style(db, 's5', 'x'.repeat(61))).toThrow(/CHECK/)
    expect(() => style(db, 's6', 'Long', 'x'.repeat(4001))).toThrow(/CHECK/)
  })

  it('rejects an image of another type, an empty one, or one over 10 MB', () => {
    const db = withBrand()
    style(db, 's1', 'Cozy')
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) expect(() => image(db, type, type, 10485760)).not.toThrow()
    expect(() => image(db, 'gif', 'image/gif', 10)).toThrow(/CHECK/)
    expect(() => image(db, 'empty', 'image/png', 0)).toThrow(/CHECK/)
    expect(() => image(db, 'big', 'image/png', 10485761)).toThrow(/CHECK/)
  })

  it('goes with its brand, and its images with it', () => {
    const db = withBrand()
    style(db, 's1', 'Cozy')
    image(db, 'i1', 'image/png', 10)
    db.exec(`DELETE FROM brand WHERE id = 'b1'`)
    expect(db.prepare(`SELECT count(*) AS n FROM carousel_style`).get()).toEqual({ n: 0 })
    expect(db.prepare(`SELECT count(*) AS n FROM carousel_style_image`).get()).toEqual({ n: 0 })
  })
})

describe('migration 0019', () => {
  it("turns a conversion's linked style into the message it stood for, drops the style links, and keeps every carousel", () => {
    const { db, pending } = migratedDb({ before: '0019' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES
        ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1), ('p2', 'tiktok', 'a1', 'v2', 'https://x.co/v2', 'video', 2);
      INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES ('s1', 'b1', 'u1', 'Cozy', '');
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status, style_id) VALUES
        ('vc1', 'b1', 'p1', 'u1', 'ready', 's1'), ('vc2', 'b1', 'p2', 'u1', 'ready', NULL);
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, style) VALUES ('c1', 'vc1', 'b1', 'u1', 'generating', '{"title":"Cozy"}');
    `)
    // 0023 wipes every carousel, so this stops before it.
    applyMigrations(db, pending.filter((f) => f < '0023'))
    expect(db.prepare(`SELECT * FROM video_conversion ORDER BY id`).all().map((r) => [r.id, r.message, 'style_id' in r])).toEqual([
      ['vc1', 'Turn this video into an Instagram carousel in my style, Cozy.', false],
      ['vc2', null, false],
    ])
    expect(db.prepare(`SELECT * FROM carousel`).all().map((r) => [r.id, 'style' in r])).toEqual([['c1', false]])
  })
})

describe('migration 0023', () => {
  it('wipes every carousel and what hangs off it, and keeps the conversions and their photos', () => {
    const { db, pending } = migratedDb({ before: '0023' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES ('ph1', 'vc1', 'b1', 'frame', 3000, 'k', 1080, 1920);
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('c1', 1, 'b', 'web', 'u1', '[]', '[]');
    `)
    applyMigrations(db, pending.slice(0, 1))
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    expect([count('carousel'), count('carousel_revision'), count('video_conversion'), count('carousel_photo')]).toEqual([0, 0, 1, 1])
  })
})

describe('migration 0024', () => {
  it('wipes the carousels, drops carousel.doc, and stores slides as slot and slide rows', () => {
    const { db, pending } = migratedDb({ before: '0024' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, doc) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft', '{}');
    `)
    applyMigrations(db, pending.slice(0, 1))
    const columns = (db.prepare(`SELECT name FROM pragma_table_info('carousel')`).all() as { name: string }[]).map((c) => c.name)
    expect([db.prepare(`SELECT count(*) AS n FROM carousel`).get(), columns.includes('doc'), columns.includes('aspect')]).toEqual([{ n: 0 }, false, true])
    db.exec(`
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_slot (carousel_id, id, position) VALUES ('c1', 'st_1', 1);
      INSERT INTO carousel_slide (id, carousel_id, slot_id, content) VALUES ('sl_1', 'c1', 'st_1', '[]');
    `)
    // One selected slide per slot, and deleting a slot deletes its slides.
    expect(() => db.exec(`INSERT INTO carousel_slide (id, carousel_id, slot_id, content) VALUES ('sl_2', 'c1', 'st_1', '[]')`)).toThrow(/UNIQUE/)
    db.exec(`DELETE FROM carousel_slot`)
    expect(db.prepare(`SELECT count(*) AS n FROM carousel_slide`).get()).toEqual({ n: 0 })
  })
})

describe('migration 0025', () => {
  it('wipes the carousels and conversions with everything under them, and adds boards, sources and photos', () => {
    const { db, pending } = migratedDb({ before: '0025' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES ('v1', 'p1', 'video', 0, 'k/v1', 'video/mp4', 1, 'apify');
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES ('ph1', 'vc1', 'b1', 'frame', 3000, 'k/ph1', 1080, 1920);
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_slot (carousel_id, id, position) VALUES ('c1', 'st_1', 1);
      INSERT INTO carousel_slide (id, carousel_id, slot_id, content) VALUES ('sl_1', 'c1', 'st_1', '[]');
      INSERT INTO photo_edit (id, carousel_id, slide_id, source_photo_id, edit, status) VALUES ('e1', 'c1', 'sl_1', 'ph1', 'remove_captions', 'working');
    `)
    applyMigrations(db, pending.slice(0, 1))
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((t) => t.name)
    expect(['video_conversion', 'carousel_photo', 'conversion_status'].filter((t) => tables.includes(t))).toEqual([])
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    expect(['carousel', 'carousel_slot', 'carousel_slide', 'photo_edit', 'board', 'photo'].map(count)).toEqual([0, 0, 0, 0, 0, 0])
    // The post and its files stay.
    expect([count('post'), count('post_asset')]).toEqual([1, 1])
    expect(db.prepare(`SELECT code FROM source_kind`).all()).toEqual([{ code: 'post' }])
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])

    db.exec(`
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO board_source (id, board_id, kind, post_id, added_by_user_id) VALUES ('s1', 'bd1', 'post', 'p1', 'u1');
      INSERT INTO photo (id, board_id, brand_id, origin, source_id, asset_id, time_ms, r2_key, width, height) VALUES ('ph1', 'bd1', 'b1', 'frame', 's1', 'v1', 3000, 'k/ph1', 1080, 1920);
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_slot (carousel_id, id, position) VALUES ('c1', 'st_1', 1);
      INSERT INTO carousel_slide (id, carousel_id, slot_id, content) VALUES ('sl_1', 'c1', 'st_1', '[]');
      INSERT INTO photo_edit (id, carousel_id, slide_id, source_photo_id, edit, status) VALUES ('e1', 'c1', 'sl_1', 'ph1', 'remove_captions', 'working');
    `)
    // A post is a board's source once, a moment of a video is one frame per board, and an edit names a slide of its carousel.
    expect(() => db.exec(`INSERT INTO board_source (id, board_id, kind, post_id, added_by_user_id) VALUES ('s2', 'bd1', 'post', 'p1', 'u1')`)).toThrow(/UNIQUE/)
    expect(() =>
      db.exec(`INSERT INTO photo (id, board_id, brand_id, origin, source_id, asset_id, time_ms, r2_key, width, height) VALUES ('ph2', 'bd1', 'b1', 'frame', 's1', 'v1', 3000, 'k/ph2', 1, 1)`),
    ).toThrow(/UNIQUE/)
    expect(() => db.exec(`INSERT INTO photo_edit (id, carousel_id, slide_id, source_photo_id, edit, status) VALUES ('e2', 'c1', 'sl_x', 'ph1', 'remove_captions', 'failed')`)).toThrow(
      /FOREIGN KEY/,
    )
    // Deleting the board deletes its sources, photos, carousels and their edits; the post stays.
    db.exec(`DELETE FROM board`)
    expect(['board_source', 'photo', 'carousel', 'carousel_slide', 'photo_edit', 'post'].map(count)).toEqual([0, 0, 0, 0, 0, 1])
  })
})

describe('migration 0026', () => {
  it("wipes the boards and drops each carousel's conversations, and adds one chat per board with one turn under way at a time", () => {
    const { db, pending } = migratedDb({ before: '0026' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO board_source (id, board_id, kind, post_id, added_by_user_id) VALUES ('s1', 'bd1', 'post', 'p1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_conversation (id, carousel_id, title, created_by_user_id) VALUES ('draft-c1', 'c1', 'Convert to carousel', 'u1');
      INSERT INTO carousel_message (id, conversation_id, seq, role, content) VALUES ('m1', 'draft-c1', 0, 'user', '[]');
    `)
    applyMigrations(db, pending.slice(0, 1))
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((t) => t.name)
    expect(['carousel_conversation', 'carousel_message'].filter((t) => tables.includes(t))).toEqual([])
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    expect(['board', 'board_source', 'carousel'].map(count)).toEqual([0, 0, 0])
    expect(count('post')).toBe(1)
    expect(db.prepare(`SELECT code FROM glendy_turn_status ORDER BY code`).all()).toEqual(['done', 'failed', 'queued', 'running', 'waiting_for_sources'].map((code) => ({ code })))
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])

    db.exec(`
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'generating'), ('c2', 'bd1', 'b1', 'u1', 'generating');
      INSERT INTO chat_message (id, board_id, seq, role, content, turn_id) VALUES ('m0', 'bd1', 0, 'user', '[]', 't1'), ('m1', 'bd1', 1, 'user', '[]', 't2');
      INSERT INTO glendy_turn (id, board_id, trigger_message_id, carousel_id, status) VALUES ('t1', 'bd1', 'm0', 'c1', 'running');
    `)
    // One message per seq of a board, and one turn under way per board; a finished turn leaves room for the next.
    expect(() => db.exec(`INSERT INTO chat_message (id, board_id, seq, role, content) VALUES ('mx', 'bd1', 1, 'user', '[]')`)).toThrow(/UNIQUE/)
    expect(() => db.exec(`INSERT INTO glendy_turn (id, board_id, trigger_message_id, carousel_id, status) VALUES ('t2', 'bd1', 'm1', 'c2', 'queued')`)).toThrow(/UNIQUE/)
    db.exec(`UPDATE glendy_turn SET status = 'done' WHERE id = 't1'`)
    db.exec(`INSERT INTO glendy_turn (id, board_id, trigger_message_id, carousel_id, status) VALUES ('t2', 'bd1', 'm1', 'c2', 'queued')`)
    // Deleting a carousel keeps its turn in the chat; deleting the board takes the chat and its turns.
    db.exec(`DELETE FROM carousel WHERE id = 'c1'`)
    expect(db.prepare(`SELECT id, carousel_id FROM glendy_turn ORDER BY id`).all()).toEqual([
      { id: 't1', carousel_id: null },
      { id: 't2', carousel_id: 'c2' },
    ])
    db.exec(`DELETE FROM board`)
    expect(['chat_message', 'glendy_turn', 'carousel'].map(count)).toEqual([0, 0, 0])
  })
})

describe('migration 0027', () => {
  it("drops the turn's carousel and keeps its turns, failing the ones under way, and adds tasks, one per call of a turn, each with its own chat", () => {
    const { db, pending } = migratedDb({ before: '0027' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'draft'), ('c2', 'bd1', 'b1', 'u1', 'generating');
      INSERT INTO chat_message (id, board_id, seq, role, content, turn_id) VALUES ('m0', 'bd1', 0, 'user', '[]', 't1'), ('m1', 'bd1', 1, 'user', '[]', 't2'), ('m2', 'bd1', 2, 'user', '[]', 't3');
      INSERT INTO glendy_turn (id, board_id, trigger_message_id, carousel_id, status) VALUES ('t1', 'bd1', 'm0', 'c2', 'running');
    `)
    applyMigrations(db, pending.slice(0, 1))
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    // The old code's turn and draft under way can't finish under the new code, so they fail, ready to run again.
    expect(db.prepare(`SELECT id, status, attempt, error_code AS error, finished_at > 0 AS finished FROM glendy_turn`).all()).toEqual([{ id: 't1', status: 'failed', attempt: 1, error: 'unknown', finished: 1 }])
    expect(db.prepare(`SELECT id, status, error_code AS error FROM carousel ORDER BY id`).all()).toEqual([{ id: 'c1', status: 'draft', error: null }, { id: 'c2', status: 'failed', error: 'unknown' }])
    expect((db.prepare(`PRAGMA table_info(glendy_turn)`).all() as { name: string }[]).map((c) => c.name)).not.toContain('carousel_id')
    expect(['carousel', 'chat_message'].map(count)).toEqual([2, 3])
    expect(db.prepare(`SELECT code FROM glendy_task_status ORDER BY code`).all()).toEqual(['done', 'failed', 'queued', 'running'].map((code) => ({ code })))
    expect(db.prepare(`SELECT code FROM glendy_task_kind ORDER BY code`).all()).toEqual(['create', 'edit', 'vary'].map((code) => ({ code })))
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    // Still one turn under way per board.
    db.exec(`INSERT INTO glendy_turn (id, board_id, trigger_message_id, status) VALUES ('t2', 'bd1', 'm1', 'queued')`)
    expect(() => db.exec(`INSERT INTO glendy_turn (id, board_id, trigger_message_id, status) VALUES ('t3', 'bd1', 'm2', 'queued')`)).toThrow(/UNIQUE/)

    const task = (id: string, key: string, carousel: string) =>
      `INSERT INTO glendy_task (id, turn_id, board_id, kind, key, carousel_id, input, status) VALUES ('${id}', 't1', 'bd1', 'create', '${key}', '${carousel}', '{}', 'running')`
    db.exec(`${task('k1', 'toolu_1', 'c1')}; INSERT INTO glendy_task_message (id, task_id, seq, role, content) VALUES ('tm0', 'k1', 0, 'user', '[]')`)
    // One task per call of a turn, and one message per seq of a task.
    expect(() => db.exec(task('k2', 'toolu_1', 'c1'))).toThrow(/UNIQUE/)
    expect(() => db.exec(`INSERT INTO glendy_task_message (id, task_id, seq, role, content) VALUES ('tmx', 'k1', 0, 'user', '[]')`)).toThrow(/UNIQUE/)
    expect(() => db.exec(`INSERT INTO glendy_task (id, turn_id, board_id, kind, key, input, status) VALUES ('k3', 't1', 'bd1', 'draw', 'toolu_3', '{}', 'running')`)).toThrow(/FOREIGN KEY/)
    // Deleting the carousel keeps its task, as the step that started it; deleting the turn takes its tasks and their chats.
    db.exec(`DELETE FROM carousel`)
    expect(db.prepare(`SELECT id, carousel_id FROM glendy_task`).all()).toEqual([{ id: 'k1', carousel_id: null }])
    db.exec(`DELETE FROM glendy_turn WHERE id = 't1'`)
    expect(['glendy_task', 'glendy_task_message'].map(count)).toEqual([0, 0])
  })
})

describe('migration 0028', () => {
  it("keeps every carousel, unplaced, and stores where the creator puts one on the board's canvas", () => {
    const { db, pending } = migratedDb({ before: '0028' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'draft');
    `)
    applyMigrations(db, pending.slice(0, 1))
    expect(db.prepare(`SELECT id, board_x AS x, board_y AS y FROM carousel`).all()).toEqual([{ id: 'c1', x: null, y: null }])
    db.exec(`UPDATE carousel SET board_x = -120.5, board_y = 40 WHERE id = 'c1'`)
    expect(db.prepare(`SELECT board_x AS x, board_y AS y FROM carousel`).get()).toEqual({ x: -120.5, y: 40 })
  })
})

describe('migration 0037', () => {
  it('keeps every revision with no task, and an agent revision names its task until the task goes', () => {
    const { db, pending } = migratedDb({ before: '0037' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('c1', 1, 'draft-1', 'system', 'u1', '[]', '[]');
      INSERT INTO chat_message (id, board_id, seq, role, content, turn_id) VALUES ('m0', 'bd1', 0, 'user', '[]', 't1');
      INSERT INTO glendy_turn (id, board_id, trigger_message_id, status) VALUES ('t1', 'bd1', 'm0', 'done');
      INSERT INTO glendy_task (id, turn_id, board_id, kind, key, carousel_id, input, status) VALUES ('k1', 't1', 'bd1', 'edit', 'toolu_1', 'c1', '{}', 'running');
    `)
    const revision = (n: number, task: string) =>
      `INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse, task_id) VALUES ('c1', ${n}, 'b${n}', 'agent', 'u1', '[]', '[]', '${task}')`
    applyMigrations(db, pending.slice(0, 1))
    expect(db.prepare(`SELECT revision, task_id FROM carousel_revision`).all()).toEqual([{ revision: 1, task_id: null }])
    db.exec(revision(2, 'k1'))
    expect(() => db.exec(revision(3, 'k9'))).toThrow(/FOREIGN KEY/)
    // Deleting the turn takes its tasks; their revisions stay, in the log and the undo stack.
    db.exec(`DELETE FROM glendy_turn`)
    expect(db.prepare(`SELECT revision, actor_via AS via, task_id FROM carousel_revision ORDER BY revision`).all()).toEqual([
      { revision: 1, via: 'system', task_id: null },
      { revision: 2, via: 'agent', task_id: null },
    ])
  })
})

describe('migration 0041', () => {
  it('wipes every board and carousel, keeps styles and their images, and brings back the conversion tables', () => {
    const { db, pending } = migratedDb({ before: '0041' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO board (id, brand_id, created_by_user_id) VALUES ('bd1', 'b1', 'u1');
      INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES ('c1', 'bd1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES ('s1', 'b1', 'u1', 'Cozy', '');
      INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height, source_carousel_id)
        VALUES ('si1', 's1', 0, 'k1', 'a.png', 'image/png', 1, 1080, 1350, 'c1');
    `)
    applyMigrations(db, pending)
    const rows = (sql: string) => db.prepare(sql).all()
    expect(rows(`SELECT id FROM carousel`)).toEqual([])
    expect(rows(`SELECT id FROM carousel_style`)).toEqual([{ id: 's1' }])
    expect(rows(`SELECT id, r2_key FROM carousel_style_image`)).toEqual([{ id: 'si1', r2_key: 'k1' }])
    expect(rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('board', 'video_conversion', 'carousel_photo') ORDER BY name`)).toEqual([
      { name: 'carousel_photo' },
      { name: 'video_conversion' },
    ])
  })
})

describe('migration 0042', () => {
  it('keeps every carousel and cascades a brand asset with its brand', () => {
    const { db, pending } = migratedDb({ before: '0042' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, r2_key, width, height) VALUES ('ph1', 'vc1', 'b1', 'frame', 3000, 'k', 1080, 1920);
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft');
    `)
    applyMigrations(db, pending)
    const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    expect([count('carousel'), count('video_conversion'), count('carousel_photo')]).toEqual([1, 1, 1])
    db.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key)
        VALUES ('as_1', 'b1', 'u1', 'photo', 'upload', 'ready', 'a.png', 'image/png', 1, 'brands/b1/library/as_1');
      DELETE FROM brand WHERE id = 'b1';
    `)
    expect(count('brand_asset')).toBe(0)
  })
})

describe('migration 0043', () => {
  it('names existing assets by their file name, and cascades an analysis with its asset', () => {
    const { db, pending } = migratedDb({ before: '0043' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key)
        VALUES ('as_1', 'b1', 'u1', 'photo', 'upload', 'ready', 'a.png', 'image/png', 1, 'brands/b1/library/as_1');
    `)
    applyMigrations(db, pending)
    expect(db.prepare(`SELECT name, name_source FROM brand_asset`).all()).toEqual([{ name: null, name_source: null }])
    db.exec(`INSERT INTO brand_asset_analysis (asset_id, status) VALUES ('as_1', 'queued')`)
    expect(() => db.exec(`UPDATE brand_asset SET name_source = 'glendy'`)).toThrow(/FOREIGN KEY/)
    db.exec(`DELETE FROM brand_asset`)
    expect(db.prepare(`SELECT count(*) AS n FROM brand_asset_analysis`).get()).toEqual({ n: 0 })
  })
})

describe('migration 0047', () => {
  it('deletes every person placeholder from docs, drafts, takes and revisions, and undo still walks back to the draft', () => {
    const { db, pending } = migratedDb({ before: '0047' })
    const html = (id: string, name: string, role?: 'person') => ({ id, type: 'html', x: 0, y: 0, w: 1, rotation: 0, opacity: 1, h: 1.25, name, html: '<div></div>', ...(role && { role }) })
    const [bg, head, text] = [html('ly_bg000001', 'Background'), html('ly_head0001', 'Headline'), html('ly_text0001', 'Text')]
    const [person1, person2, person3] = ['ly_person01', 'ly_person02', 'ly_person03'].map((id) => html(id, 'Person', 'person'))
    const slide = (...layers: object[]) => ({ id: 'sl_slide0001', layers })
    const doc = (...layers: object[]) => ({ v: 1, title: 'T', aspect: '4:5', slides: [slide(...layers)] })
    const revisions: [object[], object[]][] = [
      [[{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_person01', patch: { x: 0.1 } }], [{ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_person01', patch: { x: 0 } }]],
      [[{ op: 'layer.add', slideId: 'sl_slide0001', layer: text }], [{ op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_text0001' }]],
      [
        [{ op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(bg, person2, head) }],
        [{ op: 'slide.replace', slideId: 'sl_slide0001', slide: slide(bg, { ...person1, x: 0.1 }, head, text) }],
      ],
      [[{ op: 'layer.add', slideId: 'sl_slide0001', layer: person3 }], [{ op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_person03' }]],
    ]
    const json = (v: unknown) => `'${JSON.stringify(v)}'`
    const progress = { aspect: '4:5', plan: null, slides: [null, slide(bg, person2)], slideStatus: ['queued', 'designing'], building: [{ index: 1, slide: slide(person1, head) }] }
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, doc, progress)
        VALUES ('c1', 'vc1', 'b1', 'u1', 'draft', 5, ${json(doc(bg, person2, head, person3))}, ${json(progress)});
      INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('c1', 1, 'draft-1', 'system', 'u1', '[]', '[]');
      ${revisions.map(([ops, inverse], i) => `INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('c1', ${i + 2}, 'b${i + 2}', 'web', 'u1', ${json(ops)}, ${json(inverse)});`).join('\n')}
      INSERT INTO slide_take (id, carousel_id, slide_id, ordinal, origin, name, status, slide, preview, content_hash)
        VALUES ('tk_1', 'c1', 'sl_slide0001', 0, 'original', 'Original', 'ready', ${json(slide(bg, person2, head))}, ${json(slide(person1))}, 'h');
    `)
    applyMigrations(db, pending.slice(0, 1))
    const read = () => {
      const row = db.prepare(`SELECT doc, progress FROM carousel`).get() as { doc: string; progress: string }
      const take = db.prepare(`SELECT slide, preview FROM slide_take`).get() as { slide: string; preview: string }
      const log = db.prepare(`SELECT ops, inverse FROM carousel_revision ORDER BY revision`).all() as { ops: string; inverse: string }[]
      return { row, take, log }
    }
    const after = read()
    expect(JSON.stringify(after)).not.toContain('person')
    const migrated = CarouselDoc.parse(JSON.parse(after.row.doc))
    expect(migrated).toEqual(doc(bg, head))
    expect(JSON.parse(after.row.progress)).toEqual({ ...progress, slides: [null, slide(bg)], building: [{ index: 1, slide: slide(head) }] })
    expect([JSON.parse(after.take.slide), JSON.parse(after.take.preview)]).toEqual([slide(bg, head), slide()])
    expect(after.log.map((r) => [JSON.parse(r.ops).length, JSON.parse(r.inverse).length])).toEqual([[0, 0], [0, 0], [1, 1], [1, 1], [0, 0]])
    const undone = [...after.log].reverse().reduce<CarouselDoc>((d, r) => {
      const applied = applyAll(d, JSON.parse(r.inverse))
      if ('error' in applied) throw new Error(applied.error)
      return applied.doc
    }, migrated)
    expect(undone).toEqual(doc(bg, head))
    applyMigrations(db, pending.slice(0, 1))
    expect(read()).toEqual(after)
  })
})

describe('migration 0049', () => {
  it('takes the photo off every slide and the moment off every photo layer, in docs, drafts, takes and revisions', () => {
    const { db, pending } = migratedDb({ before: '0049' })
    const crop = { zoom: 1, cx: 0.5, cy: 0.5 }
    const layer = { id: 'ly_photo001', type: 'photo', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, photoId: 'ph_frame0001', crop }
    const old = { id: 'sl_slide0001', photo: { photoId: 'ph_frame0001', timeMs: 1000, crop }, layers: [{ ...layer, timeMs: 1000 }] }
    const now = { id: 'sl_slide0001', layers: [layer] }
    const json = (v: unknown) => `'${JSON.stringify(v)}'`
    const setPhoto = { op: 'slide.setPhoto', slideId: 'sl_slide0001', photoId: 'ph_frame0001', timeMs: 1000 }
    const update = (timeMs: number) => ({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_photo001', patch: { photoId: 'ph_frame0001', timeMs } })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'tiktok', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, revision, doc, progress)
        VALUES ('c1', 'vc1', 'b1', 'u1', 'draft', 2, ${json({ v: 1, title: 'T', aspect: '4:5', slides: [old] })}, ${json({ slides: [old, null], building: [{ index: 1, slide: old }] })});
      INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse)
        VALUES ('c1', 1, 'draft-1', 'system', 'u1', ${json([{ op: 'slide.add', after: null, slide: old }])}, '[]'),
               ('c1', 2, 'b2', 'web', 'u1', ${json([setPhoto, update(2000)])}, ${json([update(1000), setPhoto])});
      INSERT INTO slide_take (id, carousel_id, slide_id, ordinal, origin, name, status, slide, preview, content_hash)
        VALUES ('tk_1', 'c1', 'sl_slide0001', 0, 'original', 'Original', 'ready', ${json(old)}, ${json(old)}, 'h');
    `)
    applyMigrations(db, pending)
    const row = db.prepare(`SELECT doc, progress FROM carousel`).get() as { doc: string; progress: string }
    const take = db.prepare(`SELECT slide, preview FROM slide_take`).get() as { slide: string; preview: string }
    const log = db.prepare(`SELECT ops, inverse FROM carousel_revision ORDER BY revision`).all() as { ops: string; inverse: string }[]
    // A crop saved before turning existed reads back unturned.
    expect(CarouselDoc.parse(JSON.parse(row.doc)).slides).toEqual([{ ...now, layers: [{ ...layer, crop: { ...crop, rotation: 0 } }] }])
    expect(JSON.parse(row.progress)).toEqual({ slides: [now, null], building: [{ index: 1, slide: now }] })
    expect([JSON.parse(take.slide), JSON.parse(take.preview)]).toEqual([now, now])
    const unmoved = { op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_photo001', patch: { photoId: 'ph_frame0001' } }
    expect(log.map((r) => [JSON.parse(r.ops), JSON.parse(r.inverse)])).toEqual([[[{ op: 'slide.add', after: null, slide: now }], []], [[unmoved], [unmoved]]])
  })
})

describe('migration 0051', () => {
  it('moves each job\'s file to publish_job_media as ordinal 0 and keeps the job', () => {
    const { db, pending } = migratedDb({ before: '0051' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '17841400000000001', 'dana');
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes)
        VALUES ('m1', 'b1', 'u1', 'image', 'ready', 'a.jpg', 'image/jpeg', 10), ('m2', 'b1', 'u1', 'image', 'ready', 'b.jpg', 'image/jpeg', 10);
      INSERT INTO publish_job (id, brand_id, social_account_id, platform, media_id, created_by_user_id, caption, settings, status, platform_post_id)
        VALUES ('j1', 'b1', 'a1', 'instagram', 'm1', 'u1', 'one', '{}', 'published', 'p1'), ('j2', 'b1', 'a1', 'instagram', 'm2', 'u1', 'two', '{}', 'failed', NULL);
    `)
    applyMigrations(db, pending)
    expect(db.prepare(`SELECT job_id, ordinal, media_id FROM publish_job_media ORDER BY job_id`).all()).toEqual([
      { job_id: 'j1', ordinal: 0, media_id: 'm1' },
      { job_id: 'j2', ordinal: 0, media_id: 'm2' },
    ])
    expect(db.prepare(`SELECT id, caption, status, platform_post_id FROM publish_job ORDER BY id`).all()).toEqual([
      { id: 'j1', caption: 'one', status: 'published', platform_post_id: 'p1' },
      { id: 'j2', caption: 'two', status: 'failed', platform_post_id: null },
    ])
    expect(db.prepare(`SELECT name FROM pragma_table_info('publish_job') WHERE name = 'media_id'`).all()).toEqual([])
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'publish_job_media_seed'`).all()).toEqual([])
    db.exec(`DELETE FROM publish_job WHERE id = 'j1'`)
    expect(db.prepare(`SELECT count(*) AS n FROM publish_job_media`).get()).toEqual({ n: 1 })
  })
})

describe('migration 0052', () => {
  it("links each job to the export its first file was copied from, and leaves uploaded files' jobs unlinked", () => {
    const { db, pending } = migratedDb({ before: '0052' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '17841400000000001', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'instagram', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('ex-1', 'c1', 1, '4:5', 'ready');
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes) VALUES
        ('ex-1-1', 'b1', 'u1', 'image', 'ready', 'a.jpg', 'image/jpeg', 10), ('ex-1-0', 'b1', 'u1', 'image', 'ready', 'b.jpg', 'image/jpeg', 10),
        ('ex-1-cover', 'b1', 'u1', 'image', 'ready', 'c.jpg', 'image/jpeg', 10), ('m1', 'b1', 'u1', 'image', 'ready', 'd.jpg', 'image/jpeg', 10);
      INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status) VALUES
        ('j1', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'published'), ('j2', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'failed'),
        ('j3', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'failed');
      INSERT INTO publish_job_media (job_id, ordinal, media_id) VALUES
        ('j1', 0, 'ex-1-1'), ('j1', 1, 'ex-1-0'), ('j2', 0, 'm1'), ('j2', 1, 'ex-1-0'), ('j3', 0, 'ex-1-cover');
    `)
    applyMigrations(db, pending)
    expect(db.prepare(`SELECT id, carousel_export_id FROM publish_job ORDER BY id`).all()).toEqual([
      { id: 'j1', carousel_export_id: 'ex-1' },
      { id: 'j2', carousel_export_id: null },
      { id: 'j3', carousel_export_id: null },
    ])
    db.exec(`DELETE FROM carousel_export`)
    expect(db.prepare(`SELECT count(*) AS n FROM publish_job WHERE carousel_export_id IS NULL`).get()).toEqual({ n: 3 })
  })
})

describe('0096, comments on the board as a whole', () => {
  it('keeps every comment and message as it was, and their order', () => {
    const { db, pending } = migratedDb({ before: '0096' })
    db.exec(`
      INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '17841400000000001', 'dana');
      INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, posted_at) VALUES ('p1', 'instagram', 'a1', 'v1', 'https://x.co/v1', 'video', 1);
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES ('c1', 'vc1', 'b1', 'u1', 'draft');
      INSERT INTO carousel_comment (id, carousel_id, slide_id, x, y, layer_id, resolved_at, created_at, updated_at) VALUES
        ('k2', 'c1', 's1', 0, 1, 'l1', NULL, 5, 6), ('k1', 'c1', 's2', 0.25, 0.5, NULL, 9, 5, 9);
      INSERT INTO carousel_comment_message (id, comment_id, body, actor_via, actor_user_id, client_name, created_at, updated_at) VALUES
        ('k2', 'k2', 'Bigger', 'web', 'u1', NULL, 5, 5), ('m9', 'k2', 'Done', 'mcp', 'u1', 'claude-code', 5, 7), ('k1', 'k1', 'Shorter', 'web', 'u1', NULL, 5, 5);
    `)
    const rows = () => ['carousel_comment', 'carousel_comment_message'].map((table) => db.prepare(`SELECT rowid AS n, * FROM ${table} ORDER BY rowid`).all())
    const before = rows()
    applyMigrations(db, pending)
    expect(rows()).toEqual(before)
    expect(db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE '\\_\\_%' ESCAPE '\\'`).all()).toEqual([])
    db.exec(`INSERT INTO carousel_comment (id, carousel_id) VALUES ('board', 'c1')`)
    db.exec(`DELETE FROM carousel_comment WHERE id = 'k2'`)
    expect(db.prepare('SELECT id FROM carousel_comment_message').all()).toEqual([{ id: 'k1' }])
  })
})
