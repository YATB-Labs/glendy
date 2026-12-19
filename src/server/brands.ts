import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { BrandKitSchema, dedupe, type FontName } from '#/lib/brand-kit'
import { ensureStarterGrant } from './billing/agent-calls'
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
    : db.select().from(brand).where(eq(brand.ownerUserId, userId)).orderBy(asc(brand.createdAt), asc(brand.id)).get()
}

/** Every brand the actor owns, oldest first. */
export async function listBrands(actor: { userId: string }) {
  const brands = await db
    .select({ id: brand.id, name: brand.name, colors: brand.colors, fonts: brand.fonts, createdAt: brand.createdAt, updatedAt: brand.updatedAt })
    .from(brand)
    .where(eq(brand.ownerUserId, actor.userId))
    .orderBy(asc(brand.createdAt), asc(brand.id))
  return { ok: true as const, brands }
}

function isUniqueViolation(error: unknown) {
  return /UNIQUE constraint failed/.test(String((error as Error)?.cause ?? error))
}

export const saveBrandInput = z.object({ name: z.string().trim().min(1).max(80) })

export const createBrandInput = z.object({ name: z.string().trim().min(1).max(80) })

/**
 * Creates a new brand for the actor, seeds Glendy's starter styles, and applies the one-time 1,000 external
 * agent calls starter grant if this is the user's first brand (subsequent brands start at 0).
 */
export async function createBrand(
  actor: { userId: string },
  input: z.infer<typeof createBrandInput>,
): Promise<{ ok: true; brandId: string } | { ok: false; error: 'name_taken' }> {
  const { name } = createBrandInput.parse(input)
  const brandId = crypto.randomUUID()
  const now = new Date()
  try {
    await db.insert(brand).values({ id: brandId, ownerUserId: actor.userId, name, createdAt: now, updatedAt: now })
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: 'name_taken' }
    throw error
  }
  await ensureStarterGrant(actor.userId).catch((error) => console.error('Starter grant failed', { brandId, error: String(error) }))
  await addStarterStyles(brandId, actor.userId).catch((error) => console.error('Starter styles failed', { brandId, error: String(error) }))
  return { ok: true, brandId }
}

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
    if (inserted.length > 0) {
      await ensureStarterGrant(actor.userId).catch((error) => console.error('Starter grant failed', { brandId, error: String(error) }))
      // Not worth failing onboarding over: Carousel Styles offers every missing starter.
      await addStarterStyles(brandId, actor.userId).catch((error) => console.error('Starter styles failed', { brandId, error: String(error) }))
    }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: 'name_taken' }
    throw error
  }
  return { ok: true }
}

export const getBrandKitInput = z.object({ brandId: z.string().min(1).optional() })

export type BrandKitView = {
  brandId: string
  name: string
  colors: string[]
  fonts: FontName[]
}

/** Reads the brand kit (colors and fonts) for the actor's brand. */
export async function getBrandKit(
  actor: { userId: string },
  input: z.input<typeof getBrandKitInput> = {},
): Promise<({ ok: true } & BrandKitView) | { ok: false; error: 'not_found' }> {
  const { brandId } = getBrandKitInput.parse(input)
  const row = await ownedBrand(actor.userId, brandId)
  if (!row) return { ok: false, error: 'not_found' }
  return { ok: true, brandId: row.id, name: row.name, colors: row.colors, fonts: row.fonts }
}

export const updateBrandKitInput = BrandKitSchema.partial().extend({ brandId: z.string().min(1).optional() })

/** Replaces the provided brand kit fields (deduped in order). Idempotent for repeated saves. */
export async function updateBrandKit(
  actor: { userId: string },
  input: z.input<typeof updateBrandKitInput>,
): Promise<({ ok: true } & BrandKitView) | { ok: false; error: 'not_found' }> {
  const parsed = updateBrandKitInput.parse(input)
  const row = await ownedBrand(actor.userId, parsed.brandId)
  if (!row) return { ok: false, error: 'not_found' }
  const colors = parsed.colors !== undefined ? dedupe(parsed.colors) : row.colors
  const fonts = parsed.fonts !== undefined ? dedupe(parsed.fonts) : row.fonts
  await db
    .update(brand)
    .set({ colors, fonts, updatedAt: new Date() })
    .where(and(eq(brand.id, row.id), eq(brand.ownerUserId, actor.userId)))
  return { ok: true, brandId: row.id, name: row.name, colors, fonts }
}
