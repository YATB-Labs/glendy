import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { LOOKUP_TABLES } from './schema'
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
    applyMigrations(db, pending)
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
    applyMigrations(db, pending)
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
      db.exec(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a2', 'youtube', 'x')`),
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

describe('script writer', () => {
  function withWorkspace() {
    const db = fresh()
    db.exec(`
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
      INSERT INTO post (id, platform, platform_post_id, permalink) VALUES ('p1', 'tiktok', '1', 'https://t.co/1'), ('p2', 'tiktok', '2', 'https://t.co/2');
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes) VALUES ('m1', 'b1', 'u1', 'video', 'ready', 'a.mp4', 'video/mp4', 1);
      INSERT INTO script_workspace (id, brand_id, created_by_user_id) VALUES ('w1', 'b1', 'u1');
    `)
    return db
  }
  const source = (db: ReturnType<typeof fresh>, id: string, origin: string, postId: string | null, mediaId: string | null) =>
    db.prepare(`INSERT INTO script_source (id, origin, post_id, media_id) VALUES (?, ?, ?, ?)`).run(id, origin, postId, mediaId)
  const piece = (db: ReturnType<typeof fresh>, id: string, sourceId: string) =>
    db.prepare(`INSERT INTO script_piece (id, workspace_id, source_id, added_by_user_id, position) VALUES (?, 'w1', ?, 'u1', 0)`).run(id, sourceId)
  const count = (db: ReturnType<typeof fresh>, table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n

  it('starts a workspace unnamed with a default name source, and rejects a blank or 81-character name', () => {
    const db = withWorkspace()
    expect(db.prepare(`SELECT name, name_source FROM script_workspace`).get()).toEqual({ name: null, name_source: 'default' })
    const rename = (name: string, nameSource = 'user') => db.prepare(`UPDATE script_workspace SET name = ?, name_source = ?`).run(name, nameSource)
    expect(() => rename('x'.repeat(80))).not.toThrow()
    expect(() => rename('  ')).toThrow(/CHECK/)
    expect(() => rename('x'.repeat(81))).toThrow(/CHECK/)
    expect(() => rename('Hooks', 'robot')).toThrow(/FOREIGN KEY/)
  })

  it('gives a source exactly one subject, and one source per post or media', () => {
    const db = withWorkspace()
    expect(() => source(db, 's1', 'link', 'p1', null)).not.toThrow()
    expect(() => source(db, 's2', 'upload', null, 'm1')).not.toThrow()
    expect(() => source(db, 's3', 'link', 'p2', 'm1')).toThrow(/CHECK/)
    expect(() => source(db, 's4', 'link', null, null)).toThrow(/CHECK/)
    expect(() => source(db, 's5', 'link', 'p1', null)).toThrow(/UNIQUE/)
    expect(() => source(db, 's6', 'viral', 'p2', null)).toThrow(/FOREIGN KEY/)
  })

  it('adds a source to a workspace once', () => {
    const db = withWorkspace()
    source(db, 's1', 'link', 'p1', null)
    piece(db, 'k1', 's1')
    expect(() => piece(db, 'k2', 's1')).toThrow(/UNIQUE/)
  })

  it('stores a breakdown’s content together with when it completed', () => {
    const db = withWorkspace()
    source(db, 's1', 'link', 'p1', null)
    source(db, 's2', 'link', 'p2', null)
    source(db, 's3', 'upload', null, 'm1')
    const breakdown = (sourceId: string, content: string | null, completedAt: number | null) =>
      db
        .prepare(`INSERT INTO script_breakdown (source_id, prompt_version, status, content, completed_at) VALUES (?, 'video_overlays@1', 'complete', ?, ?)`)
        .run(sourceId, content, completedAt)
    expect(() => breakdown('s1', '{"overlays":[]}', 5)).not.toThrow()
    expect(() => breakdown('s2', '{"overlays":[]}', null)).toThrow(/CHECK/)
    expect(() => breakdown('s3', null, 5)).toThrow(/CHECK/)
  })

  it('numbers messages once per chat', () => {
    const db = withWorkspace()
    db.exec(`INSERT INTO script_chat (id, workspace_id, created_by_user_id) VALUES ('c1', 'w1', 'u1'), ('c2', 'w1', 'u1')`)
    const message = (id: string, chatId: string, sequence: number, role = 'user') =>
      db.prepare(`INSERT INTO script_message (id, chat_id, role, parts, sequence) VALUES (?, ?, ?, '[]', ?)`).run(id, chatId, role, sequence)
    expect(() => message('m1', 'c1', 0)).not.toThrow()
    expect(() => message('m2', 'c2', 0)).not.toThrow()
    expect(() => message('m3', 'c1', 0)).toThrow(/UNIQUE/)
    expect(() => message('m4', 'c1', 1, 'system')).toThrow(/FOREIGN KEY/)
  })

  it('deletes its pieces, chats and messages with the workspace, and keeps the shared source and its breakdown', () => {
    const db = withWorkspace()
    source(db, 's1', 'link', 'p1', null)
    piece(db, 'k1', 's1')
    db.exec(`
      INSERT INTO script_breakdown (source_id, prompt_version, status) VALUES ('s1', 'video_overlays@1', 'running');
      INSERT INTO script_chat (id, workspace_id, created_by_user_id) VALUES ('c1', 'w1', 'u1');
      INSERT INTO script_message (id, chat_id, role, parts, sequence) VALUES ('m1', 'c1', 'user', '[]', 0);
      DELETE FROM script_workspace WHERE id = 'w1';
    `)
    for (const table of ['script_piece', 'script_chat', 'script_message']) expect(count(db, table)).toBe(0)
    expect(count(db, 'script_source')).toBe(1)
    expect(count(db, 'script_breakdown')).toBe(1)
  })

  it('goes with the post or media behind a source, and the whole workspace with its brand', () => {
    const db = withWorkspace()
    source(db, 's1', 'link', 'p1', null)
    source(db, 's2', 'upload', null, 'm1')
    piece(db, 'k1', 's1')
    db.exec(`DELETE FROM post WHERE id = 'p1'; DELETE FROM media WHERE id = 'm1'`)
    expect(count(db, 'script_source')).toBe(0)
    expect(count(db, 'script_piece')).toBe(0)
    db.exec(`DELETE FROM brand WHERE id = 'b1'`)
    expect(count(db, 'script_workspace')).toBe(0)
  })
})
