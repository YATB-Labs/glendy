// Who is in a brand, which the app calls a team, and their roles. Everyone in it sees the list; owners and admins change it.
import { waitUntil } from 'cloudflare:workers'
import { and, asc, eq, exists } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { mayManage, ROLES, type Role } from '#/lib/team'
import { syncSeats } from '#/server/billing/seats'
import { ownedBrand, type BrandActor } from '#/server/brands'
import { db } from '#/server/db/client'
import { brandMember, profile, user } from '#/server/db/schema'

export const teamInput = z.object({ brandId: z.string().min(1).optional() })

/** What people call someone: the name they gave us, their Google name, or their email. */
export const personName = (row: { displayName: string | null; name: string | null; email: string }) => row.displayName || row.name || row.email

export type MemberView = { userId: string; name: string; email: string; role: Role; joinedAt: Date; you: boolean }

export async function listMembers(
  actor: BrandActor,
  input: z.infer<typeof teamInput>,
): Promise<{ ok: true; brandId: string; brandName: string; role: Role; members: MemberView[] } | { ok: false; error: 'not_found' }> {
  const team = await ownedBrand(actor, teamInput.parse(input).brandId)
  if (!team) return { ok: false, error: 'not_found' }
  const rows = await db
    .select({ userId: user.id, email: user.email, name: user.name, displayName: profile.displayName, role: brandMember.role, joinedAt: brandMember.createdAt })
    .from(brandMember)
    .innerJoin(user, eq(user.id, brandMember.userId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .where(eq(brandMember.brandId, team.id))
    .orderBy(asc(brandMember.createdAt), asc(user.id))
  const members = rows.map((row): MemberView => ({ userId: row.userId, name: personName(row), email: row.email, role: row.role, joinedAt: row.joinedAt, you: row.userId === actor.userId }))
  return { ok: true, brandId: team.id, brandName: team.name, role: team.role, members }
}

/** `changed`: someone else changed this person's role first, so read the list again. */
type ChangeError = 'not_found' | 'member_not_found' | 'forbidden' | 'last_owner' | 'changed'

async function target(actor: BrandActor, brandId: string | undefined, userId: string) {
  const team = await ownedBrand(actor, brandId)
  if (!team) return { ok: false as const, error: 'not_found' as const }
  const member = await db.select({ role: brandMember.role }).from(brandMember).where(and(eq(brandMember.brandId, team.id), eq(brandMember.userId, userId))).get()
  if (!member) return { ok: false as const, error: 'member_not_found' as const }
  return { ok: true as const, team, role: member.role }
}

const holder = alias(brandMember, 'holder')

/** The condition that someone still has the role a check read. A write needs it, because their role can change in between. */
export const stillHas = (brandId: string, userId: string, role: Role) =>
  exists(db.select({ role: holder.role }).from(holder).where(and(eq(holder.brandId, brandId), eq(holder.userId, userId), eq(holder.role, role))))

/** A trigger refuses the write that would leave a brand without an owner, also when two owners leave at once. */
async function keepingAnOwner<T>(write: Promise<T[]>): Promise<{ ok: true } | { ok: false; error: 'last_owner' | 'changed' }> {
  try {
    return (await write).length > 0 ? { ok: true } : { ok: false, error: 'changed' }
  } catch (error) {
    if (/last_owner/.test(`${error} ${(error as Error).cause}`)) return { ok: false, error: 'last_owner' }
    throw error
  }
}

export const changeMemberRoleInput = teamInput.extend({ userId: z.string().min(1), role: z.enum(ROLES) })

/** Gives someone a role. */
export async function changeMemberRole(
  actor: BrandActor,
  input: z.infer<typeof changeMemberRoleInput>,
): Promise<{ ok: true; userId: string; role: Role } | { ok: false; error: ChangeError }> {
  const { brandId, userId, role } = changeMemberRoleInput.parse(input)
  const found = await target(actor, brandId, userId)
  if (!found.ok) return found
  if (!mayManage(found.team.role, found.role) || !mayManage(found.team.role, role)) return { ok: false, error: 'forbidden' }
  if (found.role !== role) {
    const saved = await keepingAnOwner(
      db
        .update(brandMember)
        .set({ role, updatedAt: new Date() })
        .where(and(eq(brandMember.brandId, found.team.id), eq(brandMember.userId, userId), eq(brandMember.role, found.role), stillHas(found.team.id, actor.userId, found.team.role)))
        .returning({ userId: brandMember.userId }),
    )
    if (!saved.ok) return saved
  }
  return { ok: true, userId, role }
}

export const transferBrandInput = teamInput.extend({ userId: z.string().min(1), yourRole: z.enum(ROLES).exclude(['owner']) })

/** Makes someone an owner in the actor's place, who stays with `yourRole`. Both or neither. */
export async function transferBrand(
  actor: BrandActor,
  input: z.infer<typeof transferBrandInput>,
): Promise<{ ok: true; userId: string; yourRole: Role } | { ok: false; error: ChangeError | 'same_user' }> {
  const { brandId, userId, yourRole } = transferBrandInput.parse(input)
  if (userId === actor.userId) return { ok: false, error: 'same_user' }
  const found = await target(actor, brandId, userId)
  if (!found.ok) return found
  if (found.team.role !== 'owner') return { ok: false, error: 'forbidden' }
  const give = (id: string, role: Role, ...owners: string[]) =>
    db
      .update(brandMember)
      .set({ role, updatedAt: new Date() })
      .where(and(eq(brandMember.brandId, found.team.id), eq(brandMember.userId, id), ...owners.map((owner) => stillHas(found.team.id, owner, 'owner'))))
      .returning({ userId: brandMember.userId })
  // One transaction. Neither finds anything if the actor is no longer an owner.
  const saved = await keepingAnOwner(db.batch([give(userId, 'owner', actor.userId), give(actor.userId, yourRole, actor.userId, userId)]).then(([, left]) => left))
  return saved.ok ? { ok: true, userId, yourRole } : saved
}

export const removeMemberInput = teamInput.extend({ userId: z.string().min(1) })

/**
 * Takes someone out of the brand, and off its paid plan. Everyone may remove themselves. What they made stays, and access ends with their next request.
 * shortcut: a board they have open keeps hearing that it changed, never what changed. Close its sockets here if they ever carry content.
 */
export async function removeMember(
  actor: BrandActor,
  input: z.infer<typeof removeMemberInput>,
): Promise<{ ok: true; userId: string } | { ok: false; error: ChangeError }> {
  const { brandId, userId } = removeMemberInput.parse(input)
  const found = await target(actor, brandId, userId)
  if (!found.ok) return found
  if (userId !== actor.userId && !mayManage(found.team.role, found.role)) return { ok: false, error: 'forbidden' }
  const saved = await keepingAnOwner(
    db
      .delete(brandMember)
      .where(and(eq(brandMember.brandId, found.team.id), eq(brandMember.userId, userId), eq(brandMember.role, found.role), stillHas(found.team.id, actor.userId, found.team.role)))
      .returning({ userId: brandMember.userId }),
  )
  if (!saved.ok) return saved
  waitUntil(syncSeats(found.team.id))
  return { ok: true, userId }
}
