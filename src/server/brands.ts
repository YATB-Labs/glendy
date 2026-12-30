import { and, asc, eq, exists, getTableColumns, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { BRAND_NAME_MAX, canManage, MANAGERS, type Role } from '#/lib/team'
import { db } from './db/client'
import { brand, brandMember } from './db/schema'
import { captureUserEvent } from './posthog'
import { addStarterStyles } from './styles/starters'

/** Someone who may be in a brand. An API key acts for its owner, but only in the key's brand: their others are not its. */
export type Member = string | { userId: string; via?: string; onlyBrandId?: string }
const userOf = (who: Member) => (typeof who === 'string' ? who : who.userId)
const keyBrand = (who: Member) => (typeof who !== 'string' && who.via === 'api' ? (who.onlyBrandId ?? '') : undefined)

/** The condition that `who` is in the brand a query reads or joins, with one of `roles` if given. Every query for a brand's rows needs it. */
export const memberOf = (who: Member, roles?: readonly Role[]) => {
  const only = keyBrand(who)
  const isMember = exists(
    db
      .select({ one: sql`1` })
      .from(brandMember)
      .where(and(eq(brandMember.brandId, brand.id), eq(brandMember.userId, userOf(who)), roles && inArray(brandMember.role, [...roles]))),
  )
  return only === undefined ? isMember : and(eq(brand.id, only), isMember)
}

const brandsOf = (userId: string, brandId?: string) =>
  db
    .select({ ...getTableColumns(brand), role: brandMember.role })
    .from(brandMember)
    .innerJoin(brand, eq(brand.id, brandMember.brandId))
    .where(and(eq(brandMember.userId, userId), brandId === undefined ? undefined : eq(brand.id, brandId)))
    // By when they joined, so joining an older brand doesn't change which one is their first.
    .orderBy(asc(brandMember.createdAt), asc(brand.id))

/** The brand and the user's role in it, if they are in it. Every route or server function that takes a brand id goes through this. */
export async function requireBrand(who: Member, brandId: string) {
  const only = keyBrand(who)
  return only === undefined || only === brandId ? brandsOf(userOf(who), brandId).get() : undefined
}

/** The brand, for what only its owners and admins may do. */
export async function requireManager(who: Member, brandId: string) {
  const row = await requireBrand(who, brandId)
  if (!row) return { ok: false as const, error: 'not_found' as const }
  return canManage(row.role) ? { ok: true as const, brand: row } : { ok: false as const, error: 'forbidden' as const }
}

/** `activeBrandId` is the brand the actor's client works in when an input names none. `onlyBrandId` is the one a call already picked: no other takes its place. */
export type BrandActor = { userId: string; activeBrandId?: string | null; onlyBrandId?: string }

/** The brand `brandId` names if the actor is in it. With no id, the one they work in, or else their first. */
export async function ownedBrand(actor: BrandActor, brandId?: string) {
  if (brandId && actor.onlyBrandId && brandId !== actor.onlyBrandId) return undefined
  const picked = brandId ?? actor.onlyBrandId
  if (picked) return requireBrand(actor, picked)
  const active = actor.activeBrandId ? await requireBrand(actor, actor.activeBrandId) : undefined
  return active ?? brandsOf(actor.userId).limit(1).get()
}

/** Every brand the actor is in, or only the one they are held to, first joined first. `active` is the one used when a call names none. */
export async function listBrands(actor: BrandActor) {
  const rows = await brandsOf(actor.userId, actor.onlyBrandId)
  const activeId = (rows.find((row) => row.id === actor.activeBrandId) ?? rows[0])?.id
  const brands = rows.map(({ id, name, role, createdAt, updatedAt }) => ({ id, name, role, active: id === activeId, createdAt, updatedAt }))
  return { ok: true as const, brands }
}

function isUniqueViolation(error: unknown) {
  return /UNIQUE constraint failed/.test(String((error as Error)?.cause ?? error))
}

const brandName = z.string().trim().min(1).max(BRAND_NAME_MAX)

export const saveBrandInput = z.object({ name: brandName })

export const createBrandInput = z.object({ name: brandName })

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
  await addStarterStyles(brandId, actor.userId).catch((error) => console.error('Starter styles failed', { brandId, error: String(error) }))
  return { ok: true, brandId }
}

export const renameBrandInput = z.object({ brandId: z.string().min(1).optional(), name: brandName })

/** Renames a brand, for its owners and admins. */
export async function renameBrand(
  actor: BrandActor,
  input: z.input<typeof renameBrandInput>,
): Promise<{ ok: true; brandId: string; name: string } | { ok: false; error: 'not_found' | 'forbidden' | 'name_taken' }> {
  const { brandId, name } = renameBrandInput.parse(input)
  const row = await ownedBrand(actor, brandId)
  if (!row) return { ok: false, error: 'not_found' }
  if (!canManage(row.role)) return { ok: false, error: 'forbidden' }
  try {
    // The write checks the role again, since it can change after the check above.
    const renamed = await db
      .update(brand)
      .set({ name, updatedAt: new Date() })
      .where(and(eq(brand.id, row.id), memberOf(actor, MANAGERS)))
      .returning({ id: brand.id })
    if (!renamed.length) return { ok: false, error: 'forbidden' }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: 'name_taken' }
    throw error
  }
  return { ok: true, brandId: row.id, name }
}

/** The brand someone made for themselves in onboarding, if they are still in it. Not one they were invited to. */
export const createdBrand = (userId: string) =>
  db.select().from(brand).where(and(eq(brand.ownerUserId, userId), memberOf(userId))).orderBy(asc(brand.createdAt), asc(brand.id)).limit(1).get()

/**
 * Creates the actor's brand on first save, with Glendy's starter styles, and renames it after that. Onboarding never
 * makes a second one. A double submit of the same name hits the unique index and is a no-op.
 */
export async function saveBrand(actor: { userId: string }, input: z.infer<typeof saveBrandInput>): Promise<{ ok: true } | { ok: false; error: 'not_found' | 'forbidden' | 'name_taken' }> {
  const existing = await createdBrand(actor.userId)
  if (existing) {
    const renamed = await renameBrand(actor, { brandId: existing.id, name: input.name })
    return renamed.ok ? { ok: true } : renamed
  }
  try {
    const brandId = crypto.randomUUID()
    const inserted = await db.insert(brand).values({ id: brandId, ownerUserId: actor.userId, name: input.name }).onConflictDoNothing().returning({ id: brand.id })
    if (inserted.length > 0) {
      // Not worth failing onboarding over: Carousel Styles offers every missing starter.
      await addStarterStyles(brandId, actor.userId).catch((error) => console.error('Starter styles failed', { brandId, error: String(error) }))
      captureUserEvent(actor.userId, { event: 'onboarding_step_completed', properties: { step: 'brand' } })
    } else if (!(await createdBrand(actor.userId))) {
      // The name is of a brand they made and have left.
      return { ok: false, error: 'name_taken' }
    }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: 'name_taken' }
    throw error
  }
  return { ok: true }
}
