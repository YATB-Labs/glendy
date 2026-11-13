import { and, eq } from 'drizzle-orm'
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
