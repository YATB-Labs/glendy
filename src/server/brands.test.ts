import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { getBrandKit, listBrands, updateBrandKit } = await import('./brands')

const dana = { userId: 'u1' }
const kim = { userId: 'u2' }

describe('brand kit operations', () => {
  beforeEach(() => {
    harness.current = migratedDrizzle()
    harness.current.sqlite.exec(`
      INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
      INSERT INTO user (id, name, email, email_verified) VALUES ('u2', 'Kim', 'kim@example.com', 1);
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Kim Studio');
    `)
  })

  it('defaults colors and fonts to empty arrays', async () => {
    expect(await getBrandKit(dana)).toEqual({ ok: true, brandId: 'b1', name: 'Dana Studio', colors: [], fonts: [] })
  })

  it('saves, normalizes, deduplicates, and supports partial updates idempotently', async () => {
    const saved = await updateBrandKit(dana, { colors: [' #FF5500 ', '#112233', '#ff5500'], fonts: ['Playfair Display', 'Oswald', 'Playfair Display'] })
    expect(saved).toEqual({
      ok: true,
      brandId: 'b1',
      name: 'Dana Studio',
      colors: ['#ff5500', '#112233'],
      fonts: ['Playfair Display', 'Oswald'],
    })

    // Partial update of colors leaves fonts untouched.
    const colorsOnly = await updateBrandKit(dana, { brandId: 'b1', colors: ['#abcdef'] })
    expect(colorsOnly).toEqual({
      ok: true,
      brandId: 'b1',
      name: 'Dana Studio',
      colors: ['#abcdef'],
      fonts: ['Playfair Display', 'Oswald'],
    })

    // Repeating the same update produces the same state.
    expect(await updateBrandKit(dana, { brandId: 'b1', colors: ['#abcdef'] })).toEqual(colorsOnly)
    expect(await getBrandKit(dana, { brandId: 'b1' })).toEqual(colorsOnly)

    // listBrands exposes the saved kit.
    const listed = await listBrands(dana)
    expect(listed.brands[0]).toEqual(expect.objectContaining({ id: 'b1', colors: ['#abcdef'], fonts: ['Playfair Display', 'Oswald'] }))
  })

  it('enforces brand ownership', async () => {
    expect(await getBrandKit(dana, { brandId: 'b2' })).toEqual({ ok: false, error: 'not_found' })
    expect(await updateBrandKit(dana, { brandId: 'b2', colors: ['#112233'] })).toEqual({ ok: false, error: 'not_found' })
    expect(await getBrandKit(kim, { brandId: 'b2' })).toEqual({ ok: true, brandId: 'b2', name: 'Kim Studio', colors: [], fonts: [] })
  })

  it('rejects invalid colors and unknown fonts', async () => {
    await expect(updateBrandKit(dana, { colors: ['not-a-color'] })).rejects.toThrow()
    // @ts-expect-error testing runtime zod validation
    await expect(updateBrandKit(dana, { fonts: ['Comic Sans MS'] })).rejects.toThrow()
  })
})
