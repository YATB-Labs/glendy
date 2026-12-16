import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from './db/client'
import { brand } from './db/schema'
import { addStarterStyles } from './styles/starters'

/** The brand, if `userId` owns it. Every route or server function that takes a brand id goes through this. */
export function requireBrand(userId: string, brandId: string) {
  return db
    .select()
    .from(brand)
    .where(and(eq(brand.id, brandId), eq(brand.ownerUserId, userId)))
    .get()
}

/** The brand `brandId` names if `userId` owns it, or with no id the user's first brand. */
export function ownedBrand(userId: string, brandId?: string) {
  return brandId
    ? requireBrand(userId, brandId)
    : db.select().from(brand).where(eq(brand.ownerUserId, userId)).orderBy(asc(brand.createdAt)).get()
}

/** Every brand the actor owns, oldest first. */
export async function listBrands(actor: { userId: string }) {
  const brands = await db
    .select({ id: brand.id, name: brand.name, createdAt: brand.createdAt, updatedAt: brand.updatedAt })
    .from(brand)
    .where(eq(brand.ownerUserId, actor.userId))
    .orderBy(asc(brand.createdAt))
  return { ok: true as const, brands }
}

function isUniqueViolation(error: unknown) {
  return /UNIQUE constraint failed/.test(String((error as Error)?.cause ?? error))
}

export const saveBrandInput = z.object({ name: z.string().trim().min(1).max(80) })

/**
 * Creates the actor's brand on first save, with Glendy's starter styles, and renames it after that. Onboarding never
 * makes a second one. A double submit of the same name hits the unique index and is a no-op.
 */
export async function saveBrand(actor: { userId: string }, input: z.infer<typeof saveBrandInput>): Promise<{ ok: true } | { ok: false; error: 'name_taken' }> {
  const existing = await ownedBrand(actor.userId)
  try {
    if (existing) {
      await db.update(brand).set({ name: input.name, updatedAt: new Date() }).where(eq(brand.id, existing.id))
      return { ok: true }
    }
    const brandId = crypto.randomUUID()
    const inserted = await db.insert(brand).values({ id: brandId, ownerUserId: actor.userId, name: input.name }).onConflictDoNothing().returning({ id: brand.id })
    // Not worth failing onboarding over: Carousel Styles offers every missing starter.
    if (inserted.length > 0) await addStarterStyles(brandId, actor.userId).catch((error) => console.error('Starter styles failed', { brandId, error: String(error) }))
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: 'name_taken' }
    throw error
  }
  return { ok: true }
}
