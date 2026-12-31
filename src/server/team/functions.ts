// The web app's adapter for teams: server functions that resolve the signed-in user and call the operations.
import { createServerFn } from '@tanstack/react-start'
import { getCookie, setCookie } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getSeatPlan } from '#/server/billing/seats'
import { renameBrand, renameBrandInput, requireBrand } from '#/server/brands'
import { ACTIVE_BRAND_COOKIE, requireVerifiedUser, verifiedUser, webActor } from '#/server/session'
import { getPublicConfig } from '#/server/viewer'
import { deleteBrand, deleteBrandInput } from './delete'
import { acceptInvite, acceptInviteInput, declineInvite, inviteIdInput, inviteMembers, inviteMembersInput, inviteTokenInput, listInvites, previewInvite, resendInvite, revokeInvite } from './invites'
import { changeMemberRole, changeMemberRoleInput, listMembers, removeMember, removeMemberInput, transferBrand, transferBrandInput } from './members'
import { canManage } from '#/lib/team'

/** Keeps the choice for a year. The server sets the cookie, because Safari drops a script's after a week. */
const setActive = (brandId: string) =>
  setCookie(ACTIVE_BRAND_COOKIE, brandId, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true, secure: import.meta.env.PROD })

/** Makes a team the one the app shows. `ok`: the user is in it. `switched`: it was another one until now, as this browser's cookie has it. */
export const switchTeam = createServerFn({ method: 'POST' })
  .validator(z.object({ brandId: z.string().min(1) }))
  .handler(async ({ data }) => {
    if (!(await requireBrand((await requireVerifiedUser()).id, data.brandId))) return { ok: false, switched: false }
    const switched = getCookie(ACTIVE_BRAND_COOKIE) !== data.brandId
    if (switched) setActive(data.brandId)
    return { ok: true, switched }
  })

export const fetchTeamPage = createServerFn({ method: 'GET' }).handler(async () => {
  const who = await webActor()
  const team = await listMembers(who, {})
  if (!team.ok) return team
  const [invites, seatPlan] = canManage(team.role) ? await Promise.all([listInvites(who, { brandId: team.brandId }), getSeatPlan(who, { brandId: team.brandId })]) : [null, null]
  return { ...team, seatPlan, invites: invites?.ok ? invites.invites : [], now: Date.now() }
})

export const renameTeam = createServerFn({ method: 'POST' })
  .validator(renameBrandInput)
  .handler(async ({ data }) => renameBrand(await webActor(), data))

export const deleteTeam = createServerFn({ method: 'POST' })
  .validator(deleteBrandInput)
  .handler(async ({ data }) => deleteBrand(await webActor(), data))

export const sendInvites = createServerFn({ method: 'POST' })
  .validator(inviteMembersInput)
  .handler(async ({ data }) => inviteMembers(await webActor(), data))

export const sendInviteAgain = createServerFn({ method: 'POST' })
  .validator(inviteIdInput)
  .handler(async ({ data }) => resendInvite(await webActor(), data))

export const withdrawInvite = createServerFn({ method: 'POST' })
  .validator(inviteIdInput)
  .handler(async ({ data }) => revokeInvite(await webActor(), data))

export const setMemberRole = createServerFn({ method: 'POST' })
  .validator(changeMemberRoleInput)
  .handler(async ({ data }) => changeMemberRole(await webActor(), data))

export const transferTeam = createServerFn({ method: 'POST' })
  .validator(transferBrandInput)
  .handler(async ({ data }) => transferBrand(await webActor(), data))

export const takeOutMember = createServerFn({ method: 'POST' })
  .validator(removeMemberInput)
  .handler(async ({ data }) => removeMember(await webActor(), data))

/** An invite link's page, for a visitor who may not be signed in. */
export const fetchInvitePage = createServerFn({ method: 'GET' })
  .validator(inviteTokenInput)
  .handler(async ({ data }) => {
    const user = await verifiedUser({ fresh: true })
    const [found, publicConfig] = await Promise.all([previewInvite(user && { userId: user.id }, data), getPublicConfig()])
    return { ...publicConfig, ...(found.ok ? { invite: found.invite, viewer: found.viewer } : { invite: null, viewer: null }) }
  })

export const joinTeam = createServerFn({ method: 'POST' })
  .validator(acceptInviteInput)
  .handler(async ({ data }) => {
    const result = await acceptInvite(await webActor(), data)
    if (result.ok) setActive(result.brandId)
    return result
  })

export const turnDownInvite = createServerFn({ method: 'POST' })
  .validator(inviteIdInput)
  .handler(async ({ data }) => declineInvite(await webActor(), data))
