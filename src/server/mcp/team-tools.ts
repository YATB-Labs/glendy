// The MCP tools for a brand's name, its people and its billing. They use no MCP calls, so a brand at its limit can still fix that.
import { z } from 'zod'
import { BRAND_NAME_MAX } from '#/lib/team'
import { getFreeWeeklyUsage } from '#/server/billing/agent-calls'
import { billingUrl, getCallPlan, openCallPlanPortal, upgradeUrl } from '#/server/billing/call-plan'
import { SEAT_PRICE } from '#/lib/billing'
import { walletBalanceMicros } from '#/server/billing/wallet'
import { ownedBrand, renameBrand, renameBrandInput } from '#/server/brands'
import { acceptInvite, declineInvite, inviteIdInput, inviteMembers, inviteMembersInput, listInvites, listMyInvites, resendInvite, revokeInvite } from '#/server/team/invites'
import { changeMemberRole, changeMemberRoleInput, listMembers, removeMember, removeMemberInput, teamInput, transferBrand, transferBrandInput } from '#/server/team/members'
import { setActiveBrand, setActiveBrandInput, type McpActor } from './oauth'
import { makeTool, type McpTool } from './tool'

const REFUSALS: Record<string, string> = {
  not_found: 'No such brand or invite for this user. list_brands shows their brands, list_invites the invites of a brand, and list_my_invites the invites to them.',
  forbidden: "The user's role in this brand does not allow it. Owners and admins manage members, invites, billing and the brand's name, and only owners manage owners. list_members shows who to ask.",
  name_taken: 'The person who made this brand already has another brand with that name. Ask the user for a different one.',
  member_not_found: 'Nobody with that userId is in this brand. list_members shows who is.',
  same_user: "That userId is the user's own. Pass the new owner's, from list_members.",
  last_owner: 'A brand always has an owner. Make someone else an owner first.',
  changed: 'Someone else changed this person first. Call list_members and try again.',
  not_pending: 'That invite was already answered or withdrawn. list_invites shows the open ones. To invite them again, call invite_member.',
  rate_limited: 'Too many invites in a minute. Wait a minute and try again.',
  send_failed: 'The email could not be sent. The invite is saved: call resend_invite to try again.',
  expired: 'That invite has expired. The person who sent it can send it again.',
  revoked: 'That invite was withdrawn. Ask the person who sent it.',
  declined: 'That invite was turned down. Ask for a new one.',
  used: 'That invite was already used, and the user is no longer in the brand. Ask for a new one.',
  no_plan: 'This brand has no paid plan yet, so there is no portal. upgradeUrl starts one.',
  payer_only: "This brand's plan is on a Stripe customer that one person set up before teams existed, so only they can open its portal. Ask them.",
  portal_failed: 'Stripe did not answer. Try again in a minute, or send the user to billingUrl.',
}

const explained = async <R extends { ok: boolean; error?: string }>(answer: Promise<R>) => {
  const result = await answer
  const message = result.error && REFUSALS[result.error]
  return message ? { ...result, message } : result
}

const READ = { readOnlyHint: true, openWorldHint: false }
const teamToolInput = z.object({ brandId: teamInput.shape.brandId.describe('Brand id. Omit to use the active brand.') })
const inviteToolInput = z.object({ inviteId: inviteIdInput.shape.inviteId.describe('From list_invites.') })
const myInviteToolInput = z.object({ inviteId: inviteIdInput.shape.inviteId.describe('From list_my_invites.') })

export const TEAM_TOOLS: readonly McpTool[] = [
  makeTool(
    'set_active_brand',
    'Picks the brand your calls use when they omit brandId. It lasts for this connection until you change it, and changes nothing in the web app or for other agents.',
    setActiveBrandInput,
    { annotations: { idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(setActiveBrand(actor, input)),
  ),
  makeTool(
    'rename_brand',
    `Changes a brand's name. For owners and admins. Its id, links, members, posts and connected accounts stay the same. The name is 1 to ${BRAND_NAME_MAX} characters.`,
    renameBrandInput.extend({ brandId: teamToolInput.shape.brandId, name: renameBrandInput.shape.name.describe('The new name.') }),
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(renameBrand(actor, input)),
  ),
  makeTool(
    'list_members',
    "Lists the people in a brand's team with their userId, name, email and role (owner, admin or member). you marks the user.",
    teamToolInput,
    { annotations: READ, brand: 'none' },
    (actor, input) => explained(listMembers(actor, input)),
  ),
  makeTool(
    'invite_member',
    `Emails people an invite to join a brand. For owners and admins, and only an owner can invite an owner. Confirm the addresses and the role with the user first. When get_billing shows a plan with billedPerMember true, also tell them that each person who accepts adds ${SEAT_PRICE}/month and gets unlimited MCP calls. The saved card is charged when they accept, only for the days left in the billing period. An invite that is declined or expires costs nothing. An invite works for 7 days and only for that email; someone new makes an account from it. Inviting an address again sends a new link with the role given now. results has one answer per address: inviteId, or an error (already_member, forbidden, rate_limited, send_failed).`,
    inviteMembersInput.extend({
      brandId: teamToolInput.shape.brandId,
      emails: inviteMembersInput.shape.emails.describe('Email addresses to invite.'),
      role: inviteMembersInput.shape.role.describe('member uses everything except member management and billing. admin manages members and billing too. owner also manages owners.'),
    }),
    { annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true }, brand: 'none' },
    (actor, input) => explained(inviteMembers(actor, input)),
  ),
  makeTool(
    'list_invites',
    "Lists a brand's invites that nobody has answered yet, with inviteId, email, role and expiry. For owners and admins.",
    teamToolInput,
    { annotations: READ, brand: 'none' },
    (actor, input) => explained(listInvites(actor, input)),
  ),
  makeTool(
    'resend_invite',
    'Emails an invite again with a new link that works for 7 days. The old link stops working. For owners and admins.',
    inviteToolInput,
    { annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true }, brand: 'none' },
    (actor, input) => explained(resendInvite(actor, input)),
  ),
  makeTool(
    'revoke_invite',
    'Withdraws an invite, so that its link stops working. For owners and admins.',
    inviteToolInput,
    { annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(revokeInvite(actor, input)),
  ),
  makeTool(
    'change_member_role',
    "Changes someone's role in a brand. For owners and admins, and only an owner can make or change an owner. The last owner can't step down: use transfer_brand. Confirm with the user first.",
    changeMemberRoleInput.extend({ brandId: teamToolInput.shape.brandId, userId: changeMemberRoleInput.shape.userId.describe('From list_members.') }),
    { annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(changeMemberRole(actor, input)),
  ),
  makeTool(
    'transfer_brand',
    "Makes someone in a brand an owner and changes the user's own role from owner to yourRole, in one step. Only for owners. The brand's plan and saved card stay as they are. Confirm with the user first.",
    transferBrandInput.extend({
      brandId: teamToolInput.shape.brandId,
      userId: transferBrandInput.shape.userId.describe('The new owner, from list_members.'),
      yourRole: transferBrandInput.shape.yourRole.describe("The user's own role afterwards."),
    }),
    { annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(transferBrand(actor, input)),
  ),
  makeTool(
    'remove_member',
    "Takes someone out of a brand at once. What they made stays. When get_billing shows a plan with billedPerMember true, their seat goes too, and the unused days become credit on the next bill. For owners and admins, and only an owner can remove an owner. With the user's own userId, they leave the brand, which any role can do except the last owner. Confirm with the user first.",
    removeMemberInput.extend({ brandId: teamToolInput.shape.brandId, userId: removeMemberInput.shape.userId.describe('From list_members.') }),
    { annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(removeMember(actor, input)),
  ),
  makeTool(
    'list_my_invites',
    "Lists the invites sent to the user's own email that they can still accept.",
    z.object({}),
    { annotations: READ, brand: 'none' },
    (actor) => listMyInvites(actor),
  ),
  makeTool(
    'accept_invite',
    'Joins the brand an invite is for. Ask the user first. The brand does not become the active one: call set_active_brand to work in it.',
    myInviteToolInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(acceptInvite(actor, input)),
  ),
  makeTool(
    'decline_invite',
    'Turns down an invite sent to the user. Ask the user first.',
    myInviteToolInput,
    { annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(declineInvite(actor, input)),
  ),
]

async function getBilling(actor: McpActor, input: z.infer<typeof teamInput>) {
  const target = await ownedBrand(actor, input.brandId)
  if (!target) return { ok: false as const, error: 'not_found' as const }
  const result = await getCallPlan(actor, { brandId: target.id })
  if (!result.ok) return result
  const [freeCalls, balance] = await Promise.all([getFreeWeeklyUsage(actor), walletBalanceMicros(target.id)])
  const { plan, members } = result
  return { ok: true as const, brandId: target.id, brandName: target.name, plan, members, freeCalls, walletBalanceUsd: balance / 1_000_000, billingUrl: billingUrl(target.id), ...(!plan && { upgradeUrl: upgradeUrl(target.id) }) }
}

async function createPortalLink(actor: McpActor, input: z.infer<typeof teamInput>) {
  const target = await ownedBrand(actor, input.brandId)
  if (!target) return { ok: false as const, error: 'not_found' as const }
  const result = await openCallPlanPortal(actor, { brandId: target.id })
  if (result.ok) return { ...result, brandId: target.id }
  // The user is in the brand, so what it lacks is a plan.
  if (result.error === 'not_found') return { ok: false as const, error: 'no_plan' as const, upgradeUrl: upgradeUrl(target.id) }
  return { ...result, ...(result.error !== 'forbidden' && { billingUrl: billingUrl(target.id) }) }
}

/** They exist only while billing is on. */
export const BILLING_TOOLS: readonly McpTool[] = [
  makeTool(
    'get_billing',
    `Reads a brand's billing: its paid plan (null without one), how many members it has, the user's free weekly calls, the image wallet's balance, and billingUrl, the page where they manage it all. The plan is ${SEAT_PRICE}/month per member, with unlimited MCP calls for each. With billedPerMember false it was sold earlier: the calls are unlimited, but people who join or leave do not change the bill yet. For owners and admins.`,
    teamToolInput,
    { annotations: READ, brand: 'none' },
    (actor, input) => explained(getBilling(actor, input)),
  ),
  makeTool(
    'create_billing_portal_link',
    'Makes a link to the Stripe billing portal of a brand with a paid plan, where the user cancels the plan, updates the card and downloads invoices. The number of seats is not changed there: it follows the members when get_billing says billedPerMember. For owners and admins. Give the link only to the user, and make it when they are ready: it stops working after a few minutes. Errors: forbidden, no_plan (with upgradeUrl), payer_only, portal_failed.',
    teamToolInput,
    { annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true }, brand: 'none' },
    (actor, input) => explained(createPortalLink(actor, input)),
  ),
]
