// Invites to a brand, which the app calls a team. The emailed link holds a secret, saved here only as a hash. It shows the
// invite; joining takes an account with the invited email.
import { env, waitUntil } from 'cloudflare:workers'
import { and, asc, desc, eq, gt, inArray, notExists, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { INVITE_TTL_MS, invitePath, MAX_INVITE_EMAILS, mayManage, grantable, canManage, ROLES, type Role } from '#/lib/team'
import { syncSeats } from '#/server/billing/seats'
import { ownedBrand, requireBrand, type BrandActor } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, brandInvite, brandMember, profile, user, video, videoAccessRequest } from '#/server/db/schema'
import { sendInviteEmail } from '#/server/email'
import { randomSecret, sha256Hex } from '#/server/mcp/oauth'
import { personName, stillHas, teamInput } from './members'

type Actor = { userId: string }

/** What an email needs to know about who sends it. */
export const actorRow = (userId: string) =>
  db
    .select({ email: user.email, emailVerified: user.emailVerified, name: user.name, displayName: profile.displayName })
    .from(user)
    .leftJoin(profile, eq(profile.userId, user.id))
    .where(eq(user.id, userId))
    .get()

const newLink = async () => {
  const token = randomSecret()
  return { token, tokenHash: await sha256Hex(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS) }
}

type SendError = 'rate_limited' | 'send_failed'

async function mayEmail(actor: Actor) {
  return (await env.AUTH_LIMITER.limit({ key: `${actor.userId}:invite` })).success
}

async function send(actor: Actor, to: string, input: { brandName: string; role: Role; token: string; expiresAt: Date }): Promise<{ ok: true } | { ok: false; error: SendError }> {
  const inviter = await actorRow(actor.userId)
  if (!inviter) throw new Error('No such user')
  const { token, ...rest } = input
  try {
    await sendInviteEmail(to, { ...rest, inviterName: personName(inviter), url: new URL(invitePath(token), env.BETTER_AUTH_URL).toString() })
    return { ok: true }
  } catch (error) {
    console.error('Invite email failed', { error: String(error) })
    return { ok: false, error: 'send_failed' }
  }
}

export const email = z.string().trim().toLowerCase().pipe(z.email().max(254))

export const inviteMembersInput = teamInput.extend({
  emails: z.array(email).min(1).max(MAX_INVITE_EMAILS),
  role: z.enum(ROLES).default('member'),
})

export type InviteResult = { email: string } & ({ ok: true; inviteId: string } | { ok: false; error: 'already_member' | 'forbidden' | SendError; inviteId?: string })

/** Which of `emails`, in lower case, are of people in the brand. */
export const membersWith = (brandId: string, emails: string[]) =>
  db
    .select({ email: sql<string>`lower(${user.email})`.as('member_email') })
    .from(brandMember)
    .innerJoin(user, eq(user.id, brandMember.userId))
    .where(and(eq(brandMember.brandId, brandId), inArray(sql`lower(${user.email})`, emails)))

/** Emails an invite to each address. An address with a pending invite gets a new link, with the role given now. */
export async function inviteMembers(
  actor: BrandActor,
  input: z.input<typeof inviteMembersInput>,
): Promise<{ ok: true; brandId: string; role: Role; results: InviteResult[] } | { ok: false; error: 'not_found' | 'forbidden' }> {
  const { brandId, emails, role } = inviteMembersInput.parse(input)
  const team = await ownedBrand(actor, brandId)
  if (!team) return { ok: false, error: 'not_found' }
  if (!mayManage(team.role, role)) return { ok: false, error: 'forbidden' }
  const unique = [...new Set(emails)]
  const joined = new Set((await membersWith(team.id, unique)).map((row) => row.email))

  const results: InviteResult[] = []
  for (const to of unique) {
    if (joined.has(to)) results.push({ email: to, ok: false, error: 'already_member' })
    else if (!(await mayEmail(actor))) results.push({ email: to, ok: false, error: 'rate_limited' })
    else {
      const { token, tokenHash, expiresAt } = await newLink()
      const fresh = { role, tokenHash, expiresAt, invitedByUserId: actor.userId, updatedAt: new Date() }
      const now = sql<Date>`${fresh.updatedAt.getTime()}`
      const [saved] = await db
        .insert(brandInvite)
        // Nothing to insert or replace when they have joined, or the actor has lost the role, since it was read.
        .select(
          db
            .select({
              id: sql<string>`${crypto.randomUUID()}`.as('id'),
              brandId: brand.id,
              email: sql<string>`${to}`.as('email'),
              role: sql<Role>`${role}`.as('role'),
              tokenHash: sql<string>`${tokenHash}`.as('token_hash'),
              status: sql<'pending'>`'pending'`.as('status'),
              invitedByUserId: sql<string>`${actor.userId}`.as('invited_by_user_id'),
              expiresAt: sql<Date>`${expiresAt.getTime()}`.as('expires_at'),
              createdAt: now.as('created_at'),
              updatedAt: now.as('updated_at'),
            })
            .from(brand)
            .where(and(eq(brand.id, team.id), notExists(membersWith(team.id, [to])), stillHas(team.id, actor.userId, team.role))),
        )
        .onConflictDoUpdate({
          target: [brandInvite.brandId, brandInvite.email],
          targetWhere: sql`${brandInvite.status} = 'pending'`,
          set: fresh,
          // An admin can't turn an owner's invite into another one.
          setWhere: inArray(brandInvite.role, [...grantable(team.role)]),
        })
        .returning({ id: brandInvite.id })
      if (!saved) {
        results.push({ email: to, ok: false, error: (await membersWith(team.id, [to])).length > 0 ? 'already_member' : 'forbidden' })
        continue
      }
      // An invite whose email failed stays, to be sent again.
      results.push({ email: to, inviteId: saved.id, ...(await send(actor, to, { brandName: team.name, role, token, expiresAt })) })
    }
  }
  return { ok: true, brandId: team.id, role, results }
}

export type InviteView = { inviteId: string; email: string; role: Role; invitedBy: string | null; sentAt: Date; expiresAt: Date; expired: boolean }

/** The invites nobody has answered, also the expired ones, which can be sent again. */
export async function listInvites(
  actor: BrandActor,
  input: z.infer<typeof teamInput>,
): Promise<{ ok: true; brandId: string; invites: InviteView[] } | { ok: false; error: 'not_found' | 'forbidden' }> {
  const team = await ownedBrand(actor, teamInput.parse(input).brandId)
  if (!team) return { ok: false, error: 'not_found' }
  if (!canManage(team.role)) return { ok: false, error: 'forbidden' }
  const rows = await db
    .select({ invite: brandInvite, email: user.email, name: user.name, displayName: profile.displayName })
    .from(brandInvite)
    .leftJoin(user, eq(user.id, brandInvite.invitedByUserId))
    .leftJoin(profile, eq(profile.userId, user.id))
    .where(and(eq(brandInvite.brandId, team.id), eq(brandInvite.status, 'pending')))
    .orderBy(desc(brandInvite.updatedAt), asc(brandInvite.email))
  const now = Date.now()
  const invites = rows.map(({ invite, email, name, displayName }): InviteView => ({
    inviteId: invite.id,
    email: invite.email,
    role: invite.role,
    invitedBy: email === null ? null : personName({ email, name, displayName }),
    sentAt: invite.updatedAt,
    expiresAt: invite.expiresAt,
    expired: invite.expiresAt.getTime() <= now,
  }))
  return { ok: true, brandId: team.id, invites }
}

export const inviteIdInput = z.object({ inviteId: z.string().min(1) })

/** A pending invite of a brand the actor is in, if their role may change it. */
async function managedInvite(actor: Actor, inviteId: string) {
  const invite = await db.select().from(brandInvite).where(eq(brandInvite.id, inviteId)).get()
  const team = invite && (await requireBrand(actor.userId, invite.brandId))
  if (!team) return { ok: false as const, error: 'not_found' as const }
  if (!mayManage(team.role, invite.role)) return { ok: false as const, error: 'forbidden' as const }
  return { ok: true as const, invite, team }
}

/** Emails a new link, good for another 7 days. The old one stops working. */
export async function resendInvite(
  actor: Actor,
  input: z.infer<typeof inviteIdInput>,
): Promise<{ ok: true; inviteId: string; expiresAt: Date } | { ok: false; error: 'not_found' | 'forbidden' | 'not_pending' | SendError }> {
  const { inviteId } = inviteIdInput.parse(input)
  const found = await managedInvite(actor, inviteId)
  if (!found.ok) return found
  if (found.invite.status !== 'pending') return { ok: false, error: 'not_pending' }
  if (!(await mayEmail(actor))) return { ok: false, error: 'rate_limited' }
  const { token, tokenHash, expiresAt } = await newLink()
  const saved = await db
    .update(brandInvite)
    .set({ tokenHash, expiresAt, updatedAt: new Date() })
    .where(and(pendingAs(found.invite), stillHas(found.team.id, actor.userId, found.team.role)))
    .returning({ id: brandInvite.id })
  if (saved.length === 0) return { ok: false, error: 'not_pending' }
  const sent = await send(actor, found.invite.email, { brandName: found.team.name, role: found.invite.role, token, expiresAt })
  return sent.ok ? { ok: true, inviteId, expiresAt } : sent
}

/** Withdraws an invite, so that its link stops working. Safe to repeat. */
export async function revokeInvite(
  actor: Actor,
  input: z.infer<typeof inviteIdInput>,
): Promise<{ ok: true; inviteId: string } | { ok: false; error: 'not_found' | 'forbidden' | 'not_pending' }> {
  const { inviteId } = inviteIdInput.parse(input)
  const found = await managedInvite(actor, inviteId)
  if (!found.ok) return found
  if (found.invite.status !== 'revoked' && !(await close(found.invite, 'revoked', stillHas(found.team.id, actor.userId, found.team.role)))) return { ok: false, error: 'not_pending' }
  return { ok: true, inviteId }
}

type Invite = typeof brandInvite.$inferSelect

/** An open invite with the role that was checked. Another person can invite the same address with a new role in the meantime. */
const pendingAs = ({ id, role }: Invite) => and(eq(brandInvite.id, id), eq(brandInvite.status, 'pending'), eq(brandInvite.role, role))

const close = async (invite: Invite, status: 'revoked' | 'declined', allowed?: SQL) =>
  (await db.update(brandInvite).set({ status, updatedAt: new Date() }).where(and(pendingAs(invite), allowed)).returning({ id: brandInvite.id })).length > 0

/** An invite with its brand and who sent it, as the invited person sees it. */
const inviteRows = () =>
  db
    .select({ invite: brandInvite, brandName: brand.name, email: user.email, name: user.name, displayName: profile.displayName })
    .from(brandInvite)
    .innerJoin(brand, eq(brand.id, brandInvite.brandId))
    .leftJoin(user, eq(user.id, brandInvite.invitedByUserId))
    .leftJoin(profile, eq(profile.userId, user.id))

type InviteRow = Awaited<ReturnType<typeof inviteRows>>[number]

const inviterOf = ({ email, name, displayName }: InviteRow) => (email === null ? null : personName({ email, name, displayName }))

export type InviteState = 'pending' | 'expired' | 'accepted' | 'declined' | 'revoked'

const stateOf = ({ status, expiresAt }: InviteRow['invite']): InviteState => (status === 'pending' && expiresAt.getTime() <= Date.now() ? 'expired' : status)

export const inviteTokenInput = z.object({ token: z.string().max(200) })

export type InvitePreview = { inviteId: string; state: InviteState; brandName: string; role: Role; email: string; invitedBy: string | null }

/** Who opened the link, when signed in. `hasName` is false for a new account that nobody has named yet. */
export type InviteViewer = { email: string; invited: boolean; hasName: boolean }

/** What an emailed link is for. The link is the only proof it takes, because whoever opens it may not have an account yet (`actor` null). */
export async function previewInvite(
  actor: Actor | null,
  input: z.infer<typeof inviteTokenInput>,
): Promise<{ ok: true; invite: InvitePreview; viewer: InviteViewer | null } | { ok: false; error: 'not_found' }> {
  const { token } = inviteTokenInput.parse(input)
  const [row, me] = await Promise.all([inviteRows().where(eq(brandInvite.tokenHash, await sha256Hex(token))).get(), actor && actorRow(actor.userId)])
  if (!row) return { ok: false, error: 'not_found' }
  const { id, role, email } = row.invite
  const viewer = me ? { email: me.email, invited: me.email.toLowerCase() === email, hasName: Boolean(me.displayName || me.name) } : null
  // Someone else's account learns only enough of the address to know which of their own it is.
  const shown = viewer && !viewer.invited ? email.replace(/^(.).*@/, '$1•••@') : email
  return { ok: true, invite: { inviteId: id, state: stateOf(row.invite), brandName: row.brandName, role, email: shown, invitedBy: inviterOf(row) }, viewer }
}

export type MyInvite = { inviteId: string; brandId: string; brandName: string; role: Role; invitedBy: string | null; expiresAt: Date }

/** The invites waiting for the actor's own email. */
export async function listMyInvites(actor: Actor): Promise<{ ok: true; invites: MyInvite[] }> {
  const me = await actorRow(actor.userId)
  if (!me?.emailVerified) return { ok: true, invites: [] }
  const rows = await inviteRows()
    .where(and(eq(brandInvite.email, me.email.toLowerCase()), eq(brandInvite.status, 'pending'), gt(brandInvite.expiresAt, new Date())))
    .orderBy(asc(brandInvite.createdAt))
  return { ok: true, invites: rows.map((row) => ({ inviteId: row.invite.id, brandId: row.invite.brandId, brandName: row.brandName, role: row.invite.role, invitedBy: inviterOf(row), expiresAt: row.invite.expiresAt })) }
}

/** The invite, if it was sent to the actor's own verified email. Anyone else gets the answer for an id that doesn't exist. */
async function myInvite(actor: Actor, inviteId: string) {
  const [me, invite] = await Promise.all([actorRow(actor.userId), db.select().from(brandInvite).where(eq(brandInvite.id, inviteId)).get()])
  return me?.emailVerified && invite?.email === me.email.toLowerCase() ? { me, invite } : null
}

export const acceptInviteInput = inviteIdInput.extend({
  /** What the team sees, for someone who never gave a name. */
  displayName: z.string().trim().min(1).max(80).optional(),
})

/** Joins the brand, and its paid plan if it has one. Safe to repeat. Someone new to the app skips onboarding, because their team is set up already. */
export async function acceptInvite(
  actor: Actor,
  input: z.infer<typeof acceptInviteInput>,
): Promise<{ ok: true; brandId: string; brandName: string; role: Role } | { ok: false; error: 'not_found' | 'expired' | 'revoked' | 'declined' | 'used' }> {
  const { inviteId, displayName } = acceptInviteInput.parse(input)
  const mine = await myInvite(actor, inviteId)
  if (!mine) return { ok: false, error: 'not_found' }
  const { me, invite } = mine
  const now = new Date()
  // One transaction, whose inserts find nothing to insert when the invite was withdrawn or used in the meantime.
  const open = and(eq(brandInvite.id, inviteId), eq(brandInvite.status, 'pending'), gt(brandInvite.expiresAt, now))
  const at = sql<Date>`${now.getTime()}`
  await db.batch([
    db
      .insert(brandMember)
      .select(db.select({ brandId: brandInvite.brandId, userId: sql<string>`${actor.userId}`.as('user_id'), role: brandInvite.role, createdAt: at.as('created_at'), updatedAt: at.as('updated_at') }).from(brandInvite).where(open))
      .onConflictDoNothing(),
    // A query, not db.run(): D1's batch takes no raw statement with parameters.
    db
      .insert(profile)
      .select(
        db
          .select({
            userId: sql<string>`${actor.userId}`.as('user_id'),
            displayName: sql<string>`${displayName || personName(me)}`.as('display_name'),
            useCase: sql<'invited'>`'invited'`.as('use_case'),
            referralSource: sql<null>`null`.as('referral_source'),
            referralDetail: sql<null>`null`.as('referral_detail'),
            // Only onboarding asks them.
            productUpdates: sql<boolean>`0`.as('product_updates'),
            onboardingCompletedAt: at.as('onboarding_completed_at'),
            whatsNewSeenAt: sql<null>`null`.as('whats_new_seen_at'),
            createdAt: at.as('created_at'),
            updatedAt: at.as('updated_at'),
          })
          .from(brandInvite)
          .where(open),
      )
      .onConflictDoUpdate({ target: profile.userId, set: { onboardingCompletedAt: sql`coalesce(${profile.onboardingCompletedAt}, excluded.onboarding_completed_at)` } }),
    // They can open every video of the team now. If they leave it, they can ask again.
    db
      .delete(videoAccessRequest)
      .where(and(eq(videoAccessRequest.userId, actor.userId), inArray(videoAccessRequest.videoId, db.select({ id: video.id }).from(video).innerJoin(brandInvite, eq(brandInvite.brandId, video.brandId)).where(open)))),
    db.update(brandInvite).set({ status: 'accepted', updatedAt: now }).where(open),
  ])
  const [team, after] = await Promise.all([
    requireBrand(actor.userId, invite.brandId),
    db.select({ status: brandInvite.status }).from(brandInvite).where(eq(brandInvite.id, inviteId)).get(),
  ])
  if (after?.status === 'accepted') waitUntil(syncSeats(invite.brandId))
  if (after?.status === 'accepted') return team ? { ok: true, brandId: team.id, brandName: team.name, role: team.role } : { ok: false, error: 'used' }
  if (after?.status === 'revoked' || after?.status === 'declined') return { ok: false, error: after.status }
  return after ? { ok: false, error: 'expired' } : { ok: false, error: 'not_found' }
}

/** Turns an invite down. Safe to repeat. */
export async function declineInvite(
  actor: Actor,
  input: z.infer<typeof inviteIdInput>,
): Promise<{ ok: true; inviteId: string } | { ok: false; error: 'not_found' | 'not_pending' }> {
  const { inviteId } = inviteIdInput.parse(input)
  const mine = await myInvite(actor, inviteId)
  if (!mine) return { ok: false, error: 'not_found' }
  if (mine.invite.status !== 'declined' && !(await close(mine.invite, 'declined'))) return { ok: false, error: 'not_pending' }
  return { ok: true, inviteId }
}
