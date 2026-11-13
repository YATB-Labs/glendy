import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { LOOKUP_TABLES } from './schema'
import { applyMigrations, migratedDb } from './test-db'

// Kept in use_case until the next migration so code from before the rename keeps working while it deploys.
const RETIRING: Record<string, string[]> = { use_case: ['personal', 'work'] }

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
      expect(rows).toEqual([...values, ...(RETIRING[name] ?? [])].sort())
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
