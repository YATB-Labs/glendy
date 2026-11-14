import { and, asc, eq } from 'drizzle-orm'
import { db } from './db/client'
import { brand } from './db/schema'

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
