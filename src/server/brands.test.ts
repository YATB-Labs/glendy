import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { listBrands, ownedBrand } = await import('./brands')

const dana = { userId: 'u1' }
const kim = { userId: 'u2' }

describe('brand lookups', () => {
  beforeEach(() => {
    harness.current = migratedDrizzle()
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
      INSERT INTO user (id, name, email, email_verified) VALUES ('u2', 'Kim', 'kim@example.com', 1);
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Kim Studio');
    `)
  })

  it('finds a brand only for someone in it, and falls back to their first', async () => {
    expect(await ownedBrand(dana)).toMatchObject({ id: 'b1', name: 'Dana Studio' })
    expect(await ownedBrand(dana, 'b2')).toBeUndefined()
    expect(await ownedBrand({ ...dana, activeBrandId: 'b2' })).toMatchObject({ id: 'b1' })
    expect(await ownedBrand(kim, 'b2')).toMatchObject({ id: 'b2', name: 'Kim Studio' })
  })

  it('lists who and what a brand is, and nothing else its row holds', async () => {
    expect(await listBrands(dana)).toEqual({
      ok: true,
      brands: [{ id: 'b1', name: 'Dana Studio', role: 'owner', active: true, createdAt: expect.any(Date), updatedAt: expect.any(Date) }],
    })
  })
})
